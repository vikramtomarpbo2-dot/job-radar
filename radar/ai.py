"""AI for the scanner: scores each job 0-100 against your profile/CV, and writes applications and replies.

Three services, tried in order until one answers. Each gets its own share of the time, so a slow one can't use it all:
  bedrock  gpt-oss-120b (open source) on your own AWS account, paid from its credit. While AWS hasn't opened Bedrock for
           the account (or the scanner's role may not call it), its first refusal skips it for the rest of the run.
           BEDROCK_MODEL and BEDROCK_REGION pick another model or region.
  groq     the same open-source model on Groq's free plan (GROQ_API_KEY): about 100 answers a day for each model.
  gemini   Google's free tier (GEMINI_API_KEY): about 500 answers a day on Flash-Lite, 20 on each full Flash model.
After AWS, scoring goes to Gemini (many small jobs) and writing to Groq (few, but they matter).
"""
import json
import logging
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import requests

from . import fields, usage

log = logging.getLogger("radar")
BASE = "https://generativelanguage.googleapis.com/v1beta"
API = BASE + "/models/{model}:generateContent"
_SKIP = re.compile(r"tts|image|live|audio|embedding|thinking|robotics|native|computer")
BATCH = 10  # jobs per scoring call: 20 made answers so long that they were cut off and lost
SCORERS = 3  # scoring calls at a time; with the pause after each that is about 14 a minute, inside the free plan's 15
FALLBACK = ["gemini-flash-lite-latest", "gemini-flash-latest", "gemini-3.6-flash", "gemini-3.8-flash"]
ORDER = {"score": ("bedrock", "gemini", "groq"), "write": ("bedrock", "groq", "gemini")}
_ALL: list | None = None      # Gemini models this key can call (listed once per run)
EXHAUSTED: set = set()        # models whose free daily quota is used up (this run)
DOWN: set = set()             # services that refused us in a way that won't change this run
WORKING: dict = {}            # kind or service -> model that answered last
LAST: dict = {}               # finish reason of the last answer (for logs when a batch comes back empty)


class TryNext(RuntimeError):
    """This service has no answer right now: ask the next one."""


def enabled() -> bool:
    return any(_on(name) for name in ORDER["score"])


def _on(name: str) -> bool:
    if name in DOWN:
        return False
    return {"bedrock": bedrock_enabled, "groq": groq_enabled, "gemini": gemini_enabled}[name]()


def _generate(prompt: str, deadline_s: float = 170, kind: str = "score", schema: dict | None = None) -> str:
    """The answer as JSON text, from the first service that gives one. RuntimeError when none does in time."""
    t0, why = time.monotonic(), []
    names = [n for n in ORDER.get(kind, ORDER["score"]) if _on(n)]
    ask = {"bedrock": _bedrock, "groq": _groq, "gemini": _gemini}
    for i, name in enumerate(names):
        left = deadline_s - (time.monotonic() - t0)
        if left < 8:
            why.append("out of time")
            break
        share = left if i == len(names) - 1 else max(25.0, left / (len(names) - i))
        try:
            text = ask[name](prompt, min(share, left), kind, schema)
        except TryNext as ex:
            why.append(f"{name}: {ex}")
            continue
        if text.strip():
            if WORKING.get(kind) != name:
                WORKING[kind] = name
                log.info("AI for %s: %s (%s)", kind, name, LAST.get("model") or "?")
            return text
        why.append(f"{name}: empty answer ({LAST.get('finish') or '?'})")
    raise RuntimeError("AI failed: " + ("; ".join(why) or "no AI service is set up"))


# ------------------------------------------------------------------ gpt-oss on your AWS account (Amazon Bedrock)
_bedrock_client = None
_REFUSED = ("AccessDeniedException", "ValidationException", "ResourceNotFoundException", "UnrecognizedClientException")


def bedrock_enabled() -> bool:
    """On where the scanner runs with an AWS role (ECS). AWS_AI=off turns it off."""
    on_aws = os.getenv("AWS_CONTAINER_CREDENTIALS_RELATIVE_URI") or os.getenv("AWS_AI", "").lower() == "on"
    return bool(on_aws) and os.getenv("AWS_AI", "").lower() != "off"


def _bedrock(prompt: str, deadline_s: float, kind: str, schema: dict | None = None) -> str:
    global _bedrock_client
    import boto3
    from botocore.config import Config
    from botocore.exceptions import BotoCoreError, ClientError
    model = os.getenv("BEDROCK_MODEL") or "openai.gpt-oss-120b-1:0"
    if _bedrock_client is None:
        _bedrock_client = boto3.client("bedrock-runtime", region_name=os.getenv("BEDROCK_REGION") or os.getenv("AWS_REGION") or "ap-south-1",
                                       config=Config(read_timeout=60, connect_timeout=8, retries={"max_attempts": 3, "mode": "standard"}))
    try:
        r = _bedrock_client.converse(modelId=model, inferenceConfig={"maxTokens": 8000, "temperature": 0.2},
                                     system=[{"text": "Answer with JSON only: no other text before or after it."}],
                                     messages=[{"role": "user", "content": [{"text": prompt}]}])
    except ClientError as ex:
        err = ex.response.get("Error", {})
        why = f"{err.get('Code', '')}: {str(err.get('Message', ''))[:140]}"
        if err.get("Code") in _REFUSED:  # not opened for this account, or not allowed: the same for every call this run
            DOWN.add("bedrock")
            log.info("AI on AWS isn't available yet (%s)", why)
        else:
            usage.hit("bedrock", error=True)
        raise TryNext(why) from None
    except BotoCoreError as ex:
        usage.hit("bedrock", error=True)
        raise TryNext(type(ex).__name__) from None
    usage.hit("bedrock")
    LAST.update(model=model, finish=r.get("stopReason", ""), blocked="")
    parts = ((r.get("output") or {}).get("message") or {}).get("content") or []
    return "".join(p.get("text", "") for p in parts)


# ------------------------------------------------------------------ Gemini
def gemini_enabled() -> bool:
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
    order = [os.getenv("GEMINI_MODEL") or "", WORKING.get(f"gemini-{kind}", "")]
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


def _gemini(prompt: str, deadline_s: float, kind: str, schema: dict | None = None) -> str:
    last, t0 = "", time.monotonic()
    for model in _pool(kind):
        options = [_think_choice[model]] if model in _think_choice else list(_THINKING)
        attempt = 0
        while options and attempt < 3:
            left = deadline_s - (time.monotonic() - t0)
            if left < 5:
                raise TryNext(f"too slow right now ({last or 'no answer'})")
            think = options[0]
            cfg = {"responseMimeType": "application/json", "temperature": 0.2, "maxOutputTokens": 7000 if kind == "score" else 9000}  # an answer that runs away stops early
            if think:
                cfg["thinkingConfig"] = think
            if schema and model not in _no_schema:
                cfg["responseSchema"] = schema
            body = {"contents": [{"role": "user", "parts": [{"text": prompt}]}], "generationConfig": cfg}
            try:
                r = requests.post(API.format(model=model), json=body, timeout=min(50, max(10, left)),
                                  headers={"x-goog-api-key": os.getenv("GEMINI_API_KEY", "")})
            except requests.RequestException as ex:
                usage.hit("gemini", error=True)
                last = f"network error ({type(ex).__name__})"
                break  # it hung once: another model is more likely to answer than the same one again
            usage.hit("gemini", error=r.status_code != 200)
            if r.status_code == 200:
                if model not in _think_choice:
                    _think_choice[model] = think
                    log.info("Gemini model %s for %s (thinking: %s)", model, kind, think or "default")
                WORKING[f"gemini-{kind}"] = model
                cand = (r.json().get("candidates") or [{}])[0]
                parts = (cand.get("content") or {}).get("parts") or []
                LAST.update(model=model, finish=cand.get("finishReason", ""),
                            blocked=(r.json().get("promptFeedback") or {}).get("blockReason", ""))
                text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
                if cand.get("finishReason") == "MAX_TOKENS" and kind == "score" and not parse_json_array(text, loose=False):
                    last = f"{model}: the answer ran on without end"  # seen with a response schema: ask again without one
                    log.info("Gemini %s", last)
                    if schema and model not in _no_schema:
                        _no_schema.add(model)
                        attempt += 1
                        continue
                    break
                return text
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
                time.sleep(min(max(wait, 5), 40, max(0.0, left - 5)))
                continue
            if r.status_code in (500, 503):
                attempt += 1
                time.sleep(min(8 * attempt, max(0.0, left - 5)))
                continue
            if r.status_code in (401, 403) or (r.status_code == 400 and "api key" in r.text.lower()):
                DOWN.add("gemini")
                raise TryNext(last)
            break  # 404 retired model, other 400s: try the next model
    if not _pool(kind):
        DOWN.add("gemini")
        raise TryNext("free daily quota used up on every model (resets at midnight Pacific)")
    raise TryNext(last or "no model available")


# ------------------------------------------------------------------ Groq (free plan, open-source models)
GROQ = "https://api.groq.com/openai/v1"
_groq_model: dict = {}
_GROQ_SKIP = re.compile(r"whisper|tts|guard|vision|speech|audio|playai|compound|embed|orpheus", re.I)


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
            or ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"]
    return [m for m in _groq_model["list"] if m not in EXHAUSTED]


def _groq(prompt: str, deadline_s: float, kind: str, schema: dict | None = None) -> str:
    t0, last = time.monotonic(), ""
    text = prompt + "\n\nAnswer with JSON only. If the answer is a list, return it as {\"items\": [...]}."
    for model in _groq_models():
        for attempt in range(2):
            left = deadline_s - (time.monotonic() - t0)
            if left < 5:
                raise TryNext(f"too slow right now ({last or 'no answer'})")
            # the free plan allows 8,000 tokens a minute, question and answer together
            body = {"model": model, "messages": [{"role": "user", "content": text}], "temperature": 0.2, "max_tokens": 3800,
                    "response_format": {"type": "json_object"}}
            if "gpt-oss" in model:
                body["reasoning_effort"] = "low"
            try:
                r = requests.post(GROQ + "/chat/completions", timeout=min(50, max(10, left)), json=body,
                                  headers={"Authorization": f"Bearer {os.getenv('GROQ_API_KEY', '')}"})
            except requests.RequestException as ex:
                usage.hit("groq", error=True)
                last = f"network error ({type(ex).__name__})"
                break
            usage.hit("groq", error=r.status_code != 200)
            if r.status_code == 200:
                choice = (r.json().get("choices") or [{}])[0]
                LAST.update(model=model, finish=choice.get("finish_reason", ""), blocked="")
                return (choice.get("message") or {}).get("content") or ""
            last = f"{model} HTTP {r.status_code}: {r.text[:140]}"
            if r.status_code == 401:
                DOWN.add("groq")
                raise TryNext(last)
            if r.status_code == 429:
                try:
                    wait = float(r.headers.get("retry-after") or 0)
                except ValueError:
                    wait = 0
                if re.search(r"per day|\((?:TPD|RPD)\)", r.text, re.I) or wait > 90:
                    EXHAUSTED.add(model)
                    log.info("Groq %s: free daily quota used up, switching model", model)
                elif 0 < wait <= 45 and wait < left - 10 and attempt == 0:
                    time.sleep(wait + 0.5)
                    continue
            break  # too big for the free plan (413), a retired model, a per-minute limit: try the next model
    if not _groq_models():
        DOWN.add("groq")
    raise TryNext(last or "free daily quota used up on every model")


_PLAIN = str.maketrans({"\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2212": "-", "\u00a0": " ", "\u2009": " ", "\u202f": " ", "\u200b": "",
                         "\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"', "\u2026": "..."})


def tidy(s) -> str:
    """AI text as a person types it: plain hyphens, quotes and spaces, no long dashes, no markdown stars."""
    s = str(s or "").translate(_PLAIN).replace("**", "")
    return re.sub(r"\s*\u2014\s*", ", ", s)


def parse_json_array(raw: str, loose: bool = True) -> list:
    """The model's JSON array; if it came back cut off or slightly broken, keep every complete object. loose: and what can be read of
    the broken ones."""
    raw = re.sub(r"^```(?:json)?|```$", "", (raw or "").strip()).strip()
    try:
        data = json.loads(raw, strict=False)  # a line break inside a text is no reason to ask again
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
                    out.append(json.loads(raw[start:k + 1], strict=False))
                except ValueError:
                    pass
    return max(out, _item_by_item(raw), key=len) if loose else out


def _item_by_item(raw: str) -> list:
    """The scores from an answer with a stray quote in one text, which makes the rest of it unreadable as a whole."""
    out = []
    for part in re.split(r'(?=\{\s*"i"\s*:)', raw)[1:]:
        try:
            out.append(json.loads(part[:part.rindex("}") + 1], strict=False))
        except ValueError:
            i, score = re.search(r'"i"\s*:\s*(\d+)', part), re.search(r'"score"\s*:\s*(\d+)\s*[,}]', part)
            if i and score:
                item = {"i": int(i.group(1)), "score": int(score.group(1))}
                for key in ("reason", "summary", "salary"):
                    m = re.search(rf'"{key}"\s*:\s*"(.*?)"\s*(?:,\s*"\w+"\s*:|\}})', part, re.S)
                    if m:
                        item[key] = m.group(1).replace('\\"', '"')
                for key in ("nationality_restricted", "eligible", "any_graduate"):
                    m = re.search(rf'"{key}"\s*:\s*(true|false)', part)
                    if m:
                        item[key] = m.group(1) == "true"
                m = re.search(r'"min_experience"\s*:\s*(\d+)', part)
                if m:
                    item["min_experience"] = int(m.group(1))
                out.append(item)
    return out


def _profile_text(p: dict, cv_chars: int = 3500) -> str:
    parts = []
    a = p.get("autofill") or {}
    degree = ", ".join(str(a[k]) for k in ("degree", "branch", "college", "grad_year") if a.get(k))
    if degree:
        parts.append(f"Degree (completed): {degree}")
    if a.get("gender"):
        parts.append(f"Gender: {a['gender']}")
    for k, label in (("headline", "Headline"), ("location", "Based in"), ("experience_years", "Years of experience, all jobs together"),
                     ("summary", "Summary")):
        if p.get(k):
            parts.append(f"{label}: {p[k]}")
    if p.get("skills"):
        parts.append("Skills: " + ", ".join(p["skills"]))
    if p.get("cv_text"):
        parts.append("CV:\n" + p["cv_text"][:cv_chars])
    return "\n".join(parts) or "No profile yet. Score on general fit for an early-career operations/lean engineer."


PROMPT = """You screen job postings for one candidate who wants to start a new job as soon as possible.

CANDIDATE
{profile}

WHAT THE CANDIDATE WANTS
First choice, at any level including trainee and fresher roles, mainly in India: business analyst, business or management
consultant, business operations, operations analyst or manager, process improvement, operational excellence, management
analyst, project coordinator, strategy; data, MIS, Excel or PowerPoint work.
Also first choice when it fits the CV: mechanical / production / planning / quality work.
Second choice: entry-level office jobs in any other field that take a graduate of any discipline.
Not wanted, score below 30: sales, telecalling, voice support, freight, logistics, warehouse and store work, medical work.

For each job below, return a JSON array with one object per job, same order:
{{"i": <job number>, "score": <0-100, see the guide>, "reason": "<max 25 words: why it fits or not>",
 "summary": "<max 20 words: what the role actually is>", "matched": [<up to 5 candidate skills the job wants>],
 "missing": [<up to 5 requirements the candidate lacks>], "nationality_restricted": <true if only nationals of a
 specific country may apply, e.g. Omani/Emirati/Saudi nationals only>, "min_experience": <minimum years required or null>,
 "eligible": <false when the posting demands a degree, licence, trade certificate or gender the candidate does not have
 (dentist, nurse, teacher, CA, lawyer, civil or software engineer, women only...); otherwise true>,
 "any_graduate": <true when freshers or graduates of any discipline may apply and no field-specific training is needed>,
 "salary": "<pay in the posting if stated; otherwise a realistic estimate for this role, seniority and city in local
 currency, prefixed with ~, e.g. '~OMR 700-1,000/month' or '~INR 6-9 LPA'>"}}

Scoring guide: how likely the candidate is to be shortlisted, and able to do the job.
85+ excellent; 70-84 good; 50-69 first-choice work the candidate could do with some gaps; 30-49 second-choice work open to
any graduate; below 30 for jobs the candidate is not eligible for or could not do.
A junior title, a trainee role or being overqualified never lowers the score. Asking for far more experience than the
candidate has lowers it heavily.

JOBS
{jobs}"""


_STR, _INT = {"type": "STRING"}, {"type": "INTEGER"}
SCHEMA = {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["i", "score"], "properties": {
    "i": _INT, "score": _INT, "reason": _STR, "summary": _STR,
    "matched": {"type": "ARRAY", "items": _STR}, "missing": {"type": "ARRAY", "items": _STR},
    "nationality_restricted": {"type": "BOOLEAN"}, "min_experience": {"type": "INTEGER", "nullable": True}, "salary": _STR,
    "eligible": {"type": "BOOLEAN"}, "any_graduate": {"type": "BOOLEAN"}}}}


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
    start, stop, failed = time.monotonic(), threading.Event(), []
    batches = [todo[b:b + BATCH] for b in range(0, len(todo), BATCH)]

    def one(batch):
        """The AI's answers for one batch, or None when it wasn't asked."""
        if stop.is_set() or (budget_s is not None and time.monotonic() - start > budget_s):
            return None
        try:
            data = _score_batch(batch, ptext)
            if not data and len(batch) > 5:  # empty or unreadable answer: try again in two halves
                half = len(batch) // 2
                data = _score_batch(batch[:half], ptext) + [dict(x, i=int(x["i"]) + half) for x in _score_batch(batch[half:], ptext)
                                                            if str(x.get("i", "")).lstrip("-").isdigit()]
            failed.clear()
        except RuntimeError as ex:
            log.error("AI scoring batch failed: %s", ex)
            failed.append(1)
            if len(failed) >= 2 or not enabled():
                stop.set()  # no service is answering: don't burn the run's time
            return None
        if batch is not batches[-1]:
            time.sleep(4)  # stay inside free-tier rate limits
        return data

    done = left = 0
    with ThreadPoolExecutor(SCORERS) as pool:
        answers = list(pool.map(one, batches))
    for batch, data in zip(batches, answers):
        if data is None:
            left += len(batch)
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
            j.flags = [f for f in (j.flags or []) if f not in (fields.NOT_YOURS, fields.OPEN)]
            if item.get("eligible") is False:
                j.flags.append(fields.NOT_YOURS)
            elif item.get("any_graduate") is True:
                j.flags.append(fields.OPEN)
            done += 1
    if left:
        log.info("AI scoring stopped after %.0fs; %d jobs left for the next scans", time.monotonic() - start, left)
    log.info("AI scored %d/%d jobs in %.0fs", done, len(todo), time.monotonic() - start)
    return done


def score_backlog(profile: dict, db, budget_s: float = 240, limit: int = 48) -> int:
    """Scores jobs saved earlier without a score (e.g. a big scan that ran out of time). Returns number scored."""
    from .models import Job
    try:
        rows = db.rows(f"jobs?select=id,title,company,location,description,flags&ai_score=is.null&status=neq.hidden"
                       f"&order=found_at.desc&limit={limit}")
    except RuntimeError as ex:
        log.warning("Backlog unavailable: %s", ex)
        return 0
    if not rows:
        return 0
    jobs = []
    for r in rows:
        j = Job(title=r["title"], company=r.get("company") or "", location=r.get("location") or "",
                description=r.get("description") or "", flags=r.get("flags") or [])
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
                "ai_salary": j.ai_salary or None, "flags": j.flags})
            n += 1
        except RuntimeError as ex:
            log.warning("Could not save score: %s", ex)
    log.info("Backlog: scored %d of %d earlier jobs", n, len(jobs))
    return n
