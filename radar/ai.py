"""Gemini match scoring: rates each job 0-100 against your profile/CV."""
import json
import logging
import os
import re
import time

import requests

from . import usage

log = logging.getLogger("radar")
BASE = "https://generativelanguage.googleapis.com/v1beta"
API = BASE + "/models/{model}:generateContent"
_SKIP = re.compile(r"tts|image|live|audio|embedding|thinking|robotics|native|computer")
BATCH = 20  # jobs per Gemini call: fewer calls, stays inside free daily limits
FALLBACK = ["gemini-flash-lite-latest", "gemini-flash-latest", "gemini-3.6-flash", "gemini-3.8-flash"]
_ALL: list | None = None      # models this key can call (listed once per run)
EXHAUSTED: set = set()        # models whose free daily quota is used up (this run)
WORKING: dict = {}            # kind -> model that answered last
LAST: dict = {}               # finish reason of the last answer (for logs when a batch comes back empty)


def enabled() -> bool:
    return bool(os.getenv("GEMINI_API_KEY"))


def _rank(n: str) -> tuple:
    """Stable before preview/experimental (those have tiny quotas and vanish), then newest version first."""
    m = re.search(r"(\d+(?:\.\d+)?)", n)
    return (not re.search(r"preview|exp", n), float(m.group(1)) if m else 0.5)


def _list_models() -> list:
    try:
        r = requests.get(BASE + "/models", params={"pageSize": 200}, timeout=30,
                         headers={"x-goog-api-key": os.getenv("GEMINI_API_KEY", "")})
        return [m["name"].split("/", 1)[-1] for m in r.json().get("models", [])
                if "generateContent" in (m.get("supportedGenerationMethods") or [])]
    except (requests.RequestException, ValueError, AttributeError):
        return []


def _pool(kind: str = "score") -> list:
    """Models to try in order. Each model has its own free daily quota, so when one runs out we move on.
    Scoring is simple: Flash-Lite first (largest free quota). Writing (applications): full Flash first."""
    global _ALL
    if _ALL is None:
        _ALL = _list_models()
    flash = [n for n in _ALL if "flash" in n and not _SKIP.search(n)]
    lite = sorted((n for n in flash if "lite" in n), key=_rank, reverse=True)[:3]
    full = sorted((n for n in flash if "lite" not in n), key=_rank, reverse=True)[:3]
    order = [os.getenv("GEMINI_MODEL") or "", WORKING.get(kind, "")]
    order += (lite + full if kind == "score" else full + lite) if flash else FALLBACK
    return [m for m in dict.fromkeys(order) if m and m not in EXHAUSTED]


def _quota_info(r) -> tuple[bool, float]:
    """(daily quota used up?, seconds Google asks us to wait)."""
    try:
        err = r.json().get("error") or {}
    except ValueError:
        return False, 15
    daily, wait = False, 15.0
    for d in err.get("details") or []:
        for v in d.get("violations") or []:
            if re.search(r"per_?day|PerDay", str(v.get("quotaId", "")) + str(v.get("quotaMetric", ""))):
                daily = True
        if d.get("retryDelay"):
            try:
                wait = float(str(d["retryDelay"]).rstrip("s"))
            except ValueError:
                pass
    if not err.get("details") and "quota" in str(err.get("message", "")).lower():
        daily = True  # "You exceeded your current quota" without details: treat as used up for this run
    return daily, wait


# Scoring needs little reasoning, so ask for minimal "thinking": much faster on newer Flash models.
# Older and newer models spell the setting differently; the first one a model accepts is remembered.
_THINKING = [{"thinkingLevel": "minimal"}, {"thinkingBudget": 0}, None]
_think_choice: dict = {}
_no_schema: set = set()


def _generate(prompt: str, deadline_s: float = 170, kind: str = "score", schema: dict | None = None) -> str:
    last, t0 = "", time.monotonic()
    for model in _pool(kind):
        options = [_think_choice[model]] if model in _think_choice else list(_THINKING)
        attempt = 0
        while options and attempt < 3:
            if time.monotonic() - t0 > deadline_s:
                raise RuntimeError(f"Gemini failed: too slow right now ({last or 'no answer'})")
            think = options[0]
            cfg = {"responseMimeType": "application/json", "temperature": 0.2, "maxOutputTokens": 8192}
            if think:
                cfg["thinkingConfig"] = think
            if schema and model not in _no_schema:
                cfg["responseSchema"] = schema
            body = {"contents": [{"role": "user", "parts": [{"text": prompt}]}], "generationConfig": cfg}
            try:
                r = requests.post(API.format(model=model), json=body, timeout=75,
                                  headers={"x-goog-api-key": os.getenv("GEMINI_API_KEY", "")})
            except requests.RequestException as ex:
                usage.hit("gemini", error=True)
                last = f"network error ({type(ex).__name__})"
                attempt += 2  # one retry is enough for a timeout; then try another model
                time.sleep(3)
                continue
            usage.hit("gemini", error=r.status_code != 200)
            if r.status_code == 200:
                if model not in _think_choice:
                    _think_choice[model] = think
                    log.info("Gemini model %s for %s (thinking: %s)", model, kind, think or "default")
                WORKING[kind] = model
                cand = (r.json().get("candidates") or [{}])[0]
                parts = (cand.get("content") or {}).get("parts") or []
                LAST.update(model=model, finish=cand.get("finishReason", ""),
                            blocked=(r.json().get("promptFeedback") or {}).get("blockReason", ""))
                return "".join(p.get("text", "") for p in parts if not p.get("thought"))
            last = f"{model} HTTP {r.status_code}: {r.text[:160]}"
            if r.status_code == 400 and re.search(r"schema", r.text, re.I) and schema and model not in _no_schema:
                _no_schema.add(model)  # this model can't take a response schema: ask for plain JSON
                continue
            if r.status_code == 400 and think and re.search(r"think", r.text, re.I) and model not in _think_choice:
                options.pop(0)  # this model doesn't take that setting: try the next spelling
                continue
            if r.status_code == 429:
                daily, wait = _quota_info(r)
                if daily:
                    EXHAUSTED.add(model)
                    log.info("Gemini %s: free daily quota used up, switching model", model)
                    break
                attempt += 1
                time.sleep(min(max(wait, 5), 40))
                continue
            if r.status_code in (500, 503):
                attempt += 1
                time.sleep(8 * attempt)
                continue
            break  # 404 retired model, other 400s: try the next model
    if groq_enabled() and time.monotonic() - t0 < deadline_s:
        try:
            return _groq(prompt, deadline_s - (time.monotonic() - t0))
        except RuntimeError as ex:
            last = f"{last}; backup: {ex}"
    if not _pool(kind):
        raise RuntimeError("Gemini failed: free daily quota used up on every model (resets at midnight Pacific)")
    raise RuntimeError(f"Gemini failed: {last or 'no model available'}")


# ------------------------------------------------------------------ backup AI (Groq, free tier, OpenAI-compatible)
GROQ = "https://api.groq.com/openai/v1"
_groq_model: dict = {}
_GROQ_SKIP = re.compile(r"whisper|tts|guard|vision|speech|audio|playai|compound|embed", re.I)


def groq_enabled() -> bool:
    return bool(os.getenv("GROQ_API_KEY"))


def _groq_models() -> list:
    """Groq models to try, biggest useful first (GROQ_MODEL wins)."""
    if "list" not in _groq_model:
        names = []
        try:
            r = requests.get(GROQ + "/models", timeout=20, headers={"Authorization": f"Bearer {os.getenv('GROQ_API_KEY', '')}"})
            names = [m["id"] for m in (r.json().get("data") or []) if m.get("active", True) and not _GROQ_SKIP.search(m["id"])]
        except (requests.RequestException, ValueError, KeyError, AttributeError):
            pass

        def size(n):
            m = re.search(r"(\d+)b\b", n)
            return (bool(re.search(r"versatile|instruct|oss|llama|qwen|kimi|deepseek", n)), int(m.group(1)) if m else 0)
        _groq_model["list"] = [m for m in dict.fromkeys([os.getenv("GROQ_MODEL") or ""] + sorted(names, key=size, reverse=True)) if m][:4] \
            or ["llama-3.3-70b-versatile", "openai/gpt-oss-120b", "llama-3.1-8b-instant"]
    return [m for m in _groq_model["list"] if m not in EXHAUSTED]


def _groq(prompt: str, deadline_s: float) -> str:
    t0, last = time.monotonic(), ""
    text = prompt + "\n\nAnswer with JSON only. If the answer is a list, return it as {\"items\": [...]}."
    for model in _groq_models():
        for attempt in range(2):
            if time.monotonic() - t0 > deadline_s:
                raise RuntimeError("too slow")
            try:
                r = requests.post(GROQ + "/chat/completions", timeout=60, headers={"Authorization": f"Bearer {os.getenv('GROQ_API_KEY', '')}"},
                                  json={"model": model, "messages": [{"role": "user", "content": text}], "temperature": 0.2,
                                        "max_tokens": 8000, "response_format": {"type": "json_object"}})
            except requests.RequestException as ex:
                usage.hit("groq", error=True)
                last = f"network error ({type(ex).__name__})"
                break
            usage.hit("groq", error=r.status_code != 200)
            if r.status_code == 200:
                if WORKING.get("groq") != model:
                    WORKING["groq"] = model
                    log.info("Backup AI: Groq %s", model)
                return ((r.json().get("choices") or [{}])[0].get("message") or {}).get("content") or ""
            last = f"Groq {model} HTTP {r.status_code}: {r.text[:120]}"
            if r.status_code == 429:
                wait = float(r.headers.get("retry-after") or 0)
                if wait and wait <= 20 and attempt == 0:
                    time.sleep(wait)
                    continue
                if "per day" in r.text.lower() or "tokens per day" in r.text.lower() or not wait or wait > 20:
                    EXHAUSTED.add(model)
            break
    raise RuntimeError(last or "no Groq model available")


def parse_json_array(raw: str) -> list:
    """The model's JSON array; if it came back cut off or slightly broken, keep every complete object."""
    raw = re.sub(r"^```(?:json)?|```$", "", (raw or "").strip()).strip()
    try:
        data = json.loads(raw)
        if isinstance(data, dict):  # {"jobs": [...]} or similar wrapper
            data = next((v for v in data.values() if isinstance(v, list)), [])
        return data if isinstance(data, list) else []
    except ValueError:
        pass
    out, depth, start, in_str, esc = [], 0, None, False, False
    for k, ch in enumerate(raw):
        if in_str:
            esc = (ch == "\\") and not esc
            if ch == '"' and not esc:
                in_str = False
            continue
        if ch == '"':
            in_str, esc = True, False
        elif ch == "{":
            depth += 1
            if depth == 1:
                start = k
        elif ch == "}" and depth:
            depth -= 1
            if depth == 0 and start is not None:
                try:
                    out.append(json.loads(raw[start:k + 1]))
                except ValueError:
                    pass
    return out


def _profile_text(p: dict) -> str:
    parts = []
    for k, label in (("headline", "Headline"), ("location", "Based in"), ("experience_years", "Years of experience"),
                     ("summary", "Summary")):
        if p.get(k):
            parts.append(f"{label}: {p[k]}")
    if p.get("skills"):
        parts.append("Skills: " + ", ".join(p["skills"]))
    if p.get("cv_text"):
        parts.append("CV:\n" + p["cv_text"][:3500])
    return "\n".join(parts) or "No profile yet. Score on general fit for an early-career operations/lean engineer."


PROMPT = """You screen job postings for one candidate. Be strict and realistic, like a senior recruiter.

CANDIDATE
{profile}

For each job below, return a JSON array with one object per job, same order:
{{"i": <job number>, "score": <0-100 fit for this candidate>, "reason": "<max 25 words: why it fits or not>",
 "summary": "<max 20 words: what the role actually is>", "matched": [<up to 5 candidate skills the job wants>],
 "missing": [<up to 5 requirements the candidate lacks>], "nationality_restricted": <true if only nationals of a
 specific country may apply, e.g. Omani/Emirati/Saudi nationals only>, "min_experience": <minimum years required or null>,
 "salary": "<pay in the posting if stated; otherwise a realistic estimate for this role, seniority and city in local
 currency, prefixed with ~, e.g. '~OMR 700-1,000/month' or '~INR 6-9 LPA'>"}}

Scoring guide: 85+ excellent fit and likely shortlist; 70-84 good; 50-69 partial; below 50 weak.
Lower the score heavily when experience required is far above the candidate's, or the field is unrelated.

JOBS
{jobs}"""


_STR, _INT = {"type": "STRING"}, {"type": "INTEGER"}
SCHEMA = {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["i", "score"], "properties": {
    "i": _INT, "score": _INT, "reason": _STR, "summary": _STR,
    "matched": {"type": "ARRAY", "items": _STR}, "missing": {"type": "ARRAY", "items": _STR},
    "nationality_restricted": {"type": "BOOLEAN"}, "min_experience": {"type": "INTEGER", "nullable": True}, "salary": _STR}}}


def _score_batch(batch, ptext: str) -> list:
    listing = "\n\n".join(
        f"[{i}] {j.title} | {j.company} | {j.location}\n{(j.description or '(no description; judge from title)')[:900]}"
        for i, j in enumerate(batch))
    raw = _generate(PROMPT.format(profile=ptext, jobs=listing), schema=SCHEMA)
    data = [x for x in parse_json_array(raw) if isinstance(x, dict) and "score" in x]
    if not data and raw:
        log.info("Unreadable AI answer (%s): %s", LAST.get("finish") or "?", raw[:160].replace("\n", " "))
    return data


def score(jobs, profile: dict, limit: int = 160, budget_s: float | None = None) -> int:
    """Fills ai_* fields on up to `limit` jobs, stopping early once `budget_s` seconds have passed
    (so a big batch never pushes the run past its time limit; leftovers are scored by later runs). Returns number scored."""
    todo = jobs[:limit]
    ptext = _profile_text(profile)
    done, start = 0, time.monotonic()
    for b in range(0, len(todo), BATCH):
        if budget_s is not None and time.monotonic() - start > budget_s:
            log.info("AI scoring paused after %.0fs; %d left for the next run", time.monotonic() - start, len(todo) - b)
            break
        batch = todo[b:b + BATCH]
        try:
            data = _score_batch(batch, ptext)
            if not data and len(batch) > 5:  # empty or unreadable answer: try again in two halves
                half = len(batch) // 2
                data = _score_batch(batch[:half], ptext) + [dict(x, i=int(x["i"]) + half) for x in _score_batch(batch[half:], ptext)
                                                            if str(x.get("i", "")).lstrip("-").isdigit()]
        except RuntimeError as ex:
            log.error("AI scoring batch failed: %s", ex)
            if any(x in str(ex) for x in ("HTTP 400", "HTTP 401", "HTTP 403", "network error", "too slow", "every model")):
                log.info("AI scoring stopped for this run; unscored jobs are retried by the next scan")
                break  # bad key, or Gemini not answering: don't burn the run's time
            continue
        if not data:
            log.warning("AI scoring batch returned nothing usable (%s, finish: %s%s); retrying these jobs next run",
                        LAST.get("model"), LAST.get("finish") or "?", f", blocked: {LAST['blocked']}" if LAST.get("blocked") else "")
        for item in data:
            try:
                j = batch[int(item["i"])]
                j.ai_score = max(0, min(100, int(item.get("score", 0))))
            except (KeyError, ValueError, IndexError, TypeError):
                continue
            j.ai_reason = str(item.get("reason") or "")[:300]
            j.ai_summary = str(item.get("summary") or "")[:300]
            j.matched_skills = [str(x)[:60] for x in (item.get("matched") or [])][:5]
            j.missing_skills = [str(x)[:60] for x in (item.get("missing") or [])][:5]
            j.nationality_restricted = bool(item.get("nationality_restricted"))
            me = item.get("min_experience")
            j.min_experience = int(me) if isinstance(me, (int, float)) else None
            j.ai_salary = str(item.get("salary") or "")[:60]
            done += 1
        if b + BATCH < len(todo):
            time.sleep(4)  # stay inside free-tier rate limits
    log.info("AI scored %d/%d jobs", done, len(todo))
    return done


def score_backlog(profile: dict, db, budget_s: float = 240, limit: int = 48) -> int:
    """Scores jobs saved earlier without a score (e.g. a big scan that ran out of time). Returns number scored."""
    from .models import Job
    try:
        rows = db.rows(f"jobs?select=id,title,company,location,description&ai_score=is.null&status=neq.hidden"
                       f"&order=found_at.desc&limit={limit}")
    except RuntimeError as ex:
        log.warning("Backlog unavailable: %s", ex)
        return 0
    if not rows:
        return 0
    jobs = []
    for r in rows:
        j = Job(title=r["title"], company=r.get("company") or "", location=r.get("location") or "",
                description=r.get("description") or "")
        j.uid = r["id"]
        jobs.append(j)
    score(jobs, profile, limit=limit, budget_s=budget_s)
    n = 0
    for j in jobs:
        if j.ai_score is None:
            continue
        try:
            db.patch(f"jobs?id=eq.{j.uid}", {
                "ai_score": j.ai_score, "ai_reason": j.ai_reason, "ai_summary": j.ai_summary,
                "matched_skills": j.matched_skills, "missing_skills": j.missing_skills,
                "nationality_restricted": j.nationality_restricted, "min_experience": j.min_experience,
                "ai_salary": j.ai_salary or None})
            n += 1
        except RuntimeError as ex:
            log.warning("Could not save score: %s", ex)
    log.info("Backlog: scored %d of %d earlier jobs", n, len(jobs))
    return n
