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
MODELS = [m for m in (os.getenv("GEMINI_MODEL"), "gemini-3.8-flash", "gemini-3.6-flash", "gemini-flash-latest") if m]
_SKIP = re.compile(r"lite|tts|image|live|audio|embedding|thinking|robotics|native|computer")
BATCH = 12  # jobs per Gemini call: fewer calls, stays inside free daily limits


def enabled() -> bool:
    return bool(os.getenv("GEMINI_API_KEY"))


def _discover():
    """Newest stable Flash model this key can call (used when the preferred names are retired)."""
    try:
        r = requests.get(BASE + "/models", params={"pageSize": 200}, timeout=30,
                         headers={"x-goog-api-key": os.getenv("GEMINI_API_KEY", "")})
        names = [m["name"].split("/", 1)[-1] for m in r.json().get("models", [])
                 if "generateContent" in (m.get("supportedGenerationMethods") or [])]
    except (requests.RequestException, ValueError):
        return None
    names = [n for n in names if "flash" in n and not _SKIP.search(n)]

    def rank(n):
        m = re.search(r"(\d+(?:\.\d+)?)", n)
        return (float(m.group(1)) if m else 0) - (0.05 if re.search(r"preview|exp", n) else 0)
    return max(names, key=rank) if names else None


# Scoring needs little reasoning, so ask for minimal "thinking": much faster on newer Flash models.
# Older and newer models spell the setting differently; the first one a model accepts is remembered.
_THINKING = [{"thinkingLevel": "minimal"}, {"thinkingBudget": 0}, None]
_think_choice: dict = {}


def _generate(prompt: str, deadline_s: float = 170) -> str:
    base = {"responseMimeType": "application/json", "temperature": 0.2}
    last, tried, queue = "", set(), list(MODELS)
    t0 = time.monotonic()
    for _ in range(2):
        for model in queue:
            if model in tried:
                continue
            tried.add(model)
            options = [_think_choice[model]] if model in _think_choice else list(_THINKING)
            attempt = 0
            while options and attempt < 3:
                if time.monotonic() - t0 > deadline_s:
                    raise RuntimeError(f"Gemini failed: too slow right now ({last or 'no answer'})")
                think = options[0]
                cfg = dict(base, **({"thinkingConfig": think} if think else {}))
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
                        log.info("Gemini model %s (thinking: %s)", model, think or "default")
                    MODELS[:] = [model]  # remember the working model for this run
                    parts = (((r.json().get("candidates") or [{}])[0].get("content") or {}).get("parts")) or []
                    return "".join(p.get("text", "") for p in parts if not p.get("thought"))
                last = f"HTTP {r.status_code}: {r.text[:200]}"
                if r.status_code == 400 and think and re.search(r"think", r.text, re.I) and model not in _think_choice:
                    options.pop(0)  # this model doesn't take that setting: try the next spelling
                    continue
                if r.status_code in (429, 500, 503):
                    attempt += 1
                    time.sleep(15 * attempt)
                    continue
                break  # 404 retired model, other 400s: try the next model
        found = _discover()
        if not found or found in tried:
            break
        queue = [found]
    raise RuntimeError(f"Gemini failed: {last}")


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
        listing = "\n\n".join(
            f"[{i}] {j.title} | {j.company} | {j.location}\n{(j.description or '(no description; judge from title)')[:1300]}"
            for i, j in enumerate(batch))
        try:
            raw = _generate(PROMPT.format(profile=ptext, jobs=listing))
            data = json.loads(re.sub(r"^```(?:json)?|```$", "", raw.strip()))
        except (RuntimeError, ValueError) as ex:
            log.error("AI scoring batch failed: %s", ex)
            if ("HTTP 4" in str(ex) and "429" not in str(ex)) or "network error" in str(ex) or "too slow" in str(ex):
                log.info("AI scoring stopped for this run; unscored jobs are retried by the next scan")
                break  # bad key, or Gemini not answering: don't burn the run's time
            continue
        for item in data if isinstance(data, list) else []:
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
