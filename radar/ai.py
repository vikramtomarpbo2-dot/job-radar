"""AI for the scanner: scores each job 0-100 against your profile/CV, and writes applications and replies. Free services only,
tried in order until one answers (what each one gives a day, as read on 28 December 2026):

  bedrock     gpt-oss-120b (open source) on your own AWS account, paid from its credit. While AWS hasn't opened Bedrock for
              the account (or the scanner's role may not call it), its first refusal skips it for the rest of the run.
              BEDROCK_MODEL and BEDROCK_REGION pick another model or region.
  gemini      Google's free tier (GEMINI_API_KEY): 500 answers on each Flash-Lite, 20 on each full Flash model.
  gemma       Google's open models with the same key: 14,400 answers on each of two models, 16,000 tokens a minute each.
  groq        gpt-oss-120b, gpt-oss-20b and Qwen (GROQ_API_KEY): 100 answers and 200,000 tokens on each.
  cloudflare  Gemma 4 and gpt-oss-120b (CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN): 10,000 "neurons", about 85 batches of
              scores. It doesn't train on what it reads.
  openrouter  open models marked ":free" (OPENROUTER_API_KEY): 50 answers. Only hosts that don't keep or train on what they read.

A service without its key is skipped. Scoring takes many answers, so Gemini and Gemma share it and Groq comes last; writing takes few
that matter, so it starts at Groq and Gemini's full Flash. AI_OFF="gemma,openrouter" leaves services out.
Your email address, phone number and links are taken out of the CV before any of them reads it.
"""
import json
import logging
import os
import re
import threading
import time
from collections import Counter, deque
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from typing import NamedTuple

import requests

from . import fields, privacy, usage

log = logging.getLogger("radar")
BASE = "https://generativelanguage.googleapis.com/v1beta"
API = BASE + "/models/{model}:generateContent"
_SKIP = re.compile(r"tts|image|live|audio|embedding|thinking|robotics|native|computer")
_GEMMA = re.compile(r"^gemma-\d+-\d\db")  # the big ones, 26B and 31B
BATCH = 10   # jobs per scoring call
# Where each scoring call at a time starts asking, the first ones for a few jobs. Two on Flash-Lite take about two thirds of the jobs and
# three on Gemma, which needs half a minute for an answer, the rest: so Flash-Lite's daily quota lasts for 12,000 jobs instead of 8,500.
LANES = ("gemini", "gemma", "gemini", "gemma", "gemma")
FALLBACK = ["gemini-flash-lite-latest", "gemini-flash-latest", "gemini-3.6-flash", "gemini-3.8-flash"]
GEMMA_USUAL = ["gemma-4-26b-a4b-it", "gemma-4-31b-it"]
ORDER = {"score": ("bedrock", "gemini", "gemma", "cloudflare", "openrouter", "groq"),
         "write": ("bedrock", "groq", "gemini", "gemma", "cloudflare", "openrouter")}
PATIENCE = {"gemma": 75}  # seconds a slower one gets at least; the others 25
_ALL: list | None = None      # Google models this key can call (listed once per run)
_free_at: dict = {}           # model -> when it may be asked again
_hung: dict = {}              # model -> how many times in a row it gave no answer at all
_gate = threading.Lock()
GEMMA_MINUTE = 15_000         # tokens to send one Gemma model in a minute; the free plan takes 16,000
EXHAUSTED: set = set()        # models whose free daily quota is used up (this run)
DOWN: set = set()             # services that refused us in a way that won't change this run
WORKING: dict = {}            # which service and model answered (this run)
ONLY = threading.local()      # .ask: the one model that this thread asks (ai_check.py)
LAST: dict = {}               # finish reason of the last answer (for logs when a batch comes back empty)


class TryNext(RuntimeError):
    """This service has no answer right now: ask the next one."""


class Busy(TryNext):
    """Only this minute's share is used up: worth asking again when nobody else answers."""


def enabled() -> bool:
    return any(_on(name) for name in ORDER["score"])


def _on(name: str) -> bool:
    if name in DOWN or name in re.split(r"[,\s]+", os.getenv("AI_OFF", "").lower()):
        return False
    if name in HOSTS:
        return all(os.getenv(k) for k in HOSTS[name].keys)
    return bedrock_enabled() if name == "bedrock" else gemini_enabled()


def _generate(prompt: str, deadline_s: float = 170, kind: str = "score", first: str = "", only: bool = False) -> str:
    """The answer as JSON text, from the first service that gives one (first: the one to begin with, after AWS; only: ask no other).
    RuntimeError when none does in time."""
    if getattr(ONLY, "ask", None):
        return ONLY.ask(prompt, deadline_s, kind)
    t0 = time.monotonic()
    ask = {"bedrock": _bedrock, "gemini": _gemini, "gemma": _gemma, **{n: partial(_host, n) for n in HOSTS}, "groq": _groq}
    order = sorted(ORDER.get(kind, ORDER["score"]), key=lambda n: (n != "bedrock", n != first))
    while True:
        why, busy = [], False
        names = [n for n in order if _on(n) and (not only or n in ("bedrock", first))]
        for i, name in enumerate(names):
            left = deadline_s - (time.monotonic() - t0)
            if left < 8:
                why.append("out of time")
                break
            if name == "groq" and kind == "score" and busy:
                continue  # its few answers are for writing, and the others only need a moment
            share = left if i == len(names) - 1 else max(PATIENCE.get(name, 25), left / (len(names) - i))
            try:
                text = ask[name](prompt, min(share, left), kind)
            except TryNext as ex:
                busy = busy or isinstance(ex, Busy)
                why.append(f"{name}: {ex}")
                continue
            if text.strip():
                if (kind, name) not in WORKING:
                    WORKING[kind, name] = LAST.get("model")
                    log.info("AI for %s: %s (%s)", kind, name, LAST.get("model") or "?")
                return text
            why.append(f"{name}: empty answer ({LAST.get('finish') or '?'})")
        if not busy or only or deadline_s - (time.monotonic() - t0) < 40:
            raise (Busy if busy else RuntimeError)("AI failed: " + ("; ".join(why) or "no AI service is set up"))
        time.sleep(20)  # all that is missing is the next minute


# ------------------------------------------------------------------ gpt-oss on your AWS account (Amazon Bedrock)
_bedrock_client = None
_REFUSED = ("AccessDeniedException", "ValidationException", "ResourceNotFoundException", "UnrecognizedClientException")


def bedrock_enabled() -> bool:
    """On where the scanner runs with an AWS role (ECS). AWS_AI=off turns it off."""
    on_aws = os.getenv("AWS_CONTAINER_CREDENTIALS_RELATIVE_URI") or os.getenv("AWS_AI", "").lower() == "on"
    return bool(on_aws) and os.getenv("AWS_AI", "").lower() != "off"


def _bedrock(prompt: str, deadline_s: float, kind: str) -> str:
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


# ------------------------------------------------------------------ Gemini and Gemma (one key from Google)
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
    """Gemini models to try in order. Each has its own free daily quota, so when one runs out we move on. Scoring is simple:
    Flash-Lite, the largest quota. Writing: full Flash. What is left of either stays for its own work while Gemma can step in."""
    names = _models()
    alone = not any(_GEMMA.search(n) for n in names)
    flash = [n for n in names if "flash" in n and not _SKIP.search(n)]
    lite = sorted((n for n in flash if "lite" in n), key=_rank, reverse=True)[:3]
    full = sorted((n for n in flash if "lite" not in n), key=_rank, reverse=True)[:3]
    order = [os.getenv("GEMINI_MODEL") or "", WORKING.get(f"gemini-{kind}", "")]
    mine, other = (lite, full) if kind == "score" else (full, lite)
    order += mine + (other if alone or not mine else []) if flash else FALLBACK
    return [m for m in dict.fromkeys(order) if m and m not in EXHAUSTED]


def _gemma_pool() -> list:
    """The big Gemma model to ask: 26B, a mixture of experts that scores ten jobs in half a minute. 31B only steps in when that one's day
    is used up: on 28 December 2026 it had no answer in two minutes for any of a dozen questions."""
    found = sorted((n for n in _models() if _GEMMA.search(n)), key=lambda n: (-int(n.split("-")[1]), int(n.split("-")[2][:2])))[:2]
    return [m for m in found or GEMMA_USUAL if m not in EXHAUSTED][:1]


def _models() -> list:
    global _ALL
    if _ALL is None:
        _ALL = _list_models()
    return _ALL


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


def _gemini(prompt: str, deadline_s: float, kind: str) -> str:
    return _google("gemini", _pool(kind), prompt, deadline_s, kind)


def _gemma(prompt: str, deadline_s: float, kind: str) -> str:
    return _google("gemma", _gemma_pool(), prompt, deadline_s, kind)


def _turn(model: str, prompt: str) -> float | None:
    """Seconds until this question fits into what a Gemma model takes in a minute, with its place kept; None when that is too long."""
    with _gate:
        now = time.monotonic()
        start = max(now, _free_at.get(model, 0))
        if start - now > 25:
            return None
        _free_at[model] = start + _share(prompt)
        return start - now


def _share(prompt: str) -> float:
    """The seconds of a Gemma model's minute that a question takes."""
    return 60 * len(prompt) / 4.4 / GEMMA_MINUTE


def _google(name: str, models: list, prompt: str, deadline_s: float, kind: str) -> str:
    last, busy, t0 = "", False, time.monotonic()
    tries = 6 if name == "gemma" else 3  # Gemma is often overloaded, but says so within a second
    for model in models:
        if name != "gemma" and time.monotonic() < _free_at.get(model, 0):
            last, busy = last or f"{model} is resting", True
            continue
        options = [_think_choice[model]] if model in _think_choice else list(_THINKING)
        attempt = 0
        while options and attempt < tries:
            left = deadline_s - (time.monotonic() - t0)
            if left < 5:
                raise TryNext(f"too slow right now ({last or 'no answer'})")
            wait = _turn(model, prompt) if name == "gemma" else 0
            if wait is None or wait > max(0, left - 30):
                last, busy = last or f"{model}: this minute is full", True
                break
            time.sleep(wait)
            think = options[0]
            # no response schema: with one, Flash-Lite's answer ran on without end about twice in every scan
            cfg = {"responseMimeType": "application/json", "temperature": 0.2, "maxOutputTokens": 7000 if kind == "score" else 9000}
            if think:
                cfg["thinkingConfig"] = think
            body, sent = {"contents": [{"role": "user", "parts": [{"text": prompt}]}], "generationConfig": cfg}, time.monotonic()
            try:
                r = requests.post(API.format(model=model), json=body, timeout=min(PATIENCE.get(name, 50), max(10, left)),
                                  headers={"x-goog-api-key": os.getenv("GEMINI_API_KEY", "")})
            except requests.RequestException as ex:
                usage.hit(name, error=True)
                last = f"{model}: network error ({type(ex).__name__})"
                _hung[model] = _hung.get(model, 0) + 1
                if _hung[model] > 1:
                    _free_at[model] = time.monotonic() + 120
                break  # it hung: another model is more likely to answer than the same one again
            usage.hit(name, error=r.status_code != 200)
            _hung.pop(model, None)
            if r.status_code == 200:
                if model not in _think_choice:
                    _think_choice[model] = think
                    log.info("Google model %s for %s (thinking: %s)", model, kind, think or "default")
                WORKING[f"{name}-{kind}"] = model
                n = r.json().get("usageMetadata") or {}
                log.debug("%s: %s tokens read, %s written, %s of thinking, %.0f s", model, n.get("promptTokenCount"), n.get("candidatesTokenCount"),
                          n.get("thoughtsTokenCount") or 0, time.monotonic() - sent)
                cand = (r.json().get("candidates") or [{}])[0]
                parts = (cand.get("content") or {}).get("parts") or []
                LAST.update(model=model, finish=cand.get("finishReason", ""),
                            blocked=(r.json().get("promptFeedback") or {}).get("blockReason", ""))
                text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
                if cand.get("finishReason") == "MAX_TOKENS" and kind == "score" and not parse_json_array(text, loose=False):
                    last = f"{model}: the answer ran on without end"
                    log.info("Google %s", last)
                    break
                return text
            last = f"{model} HTTP {r.status_code}: {r.text[:160]}"
            log.debug("%s HTTP %s after %.0f s", model, r.status_code, time.monotonic() - sent)
            if r.status_code == 400 and think and re.search(r"think", r.text, re.I) and model not in _think_choice:
                options.pop(0)  # this model doesn't take that setting: try the next spelling
                continue
            if r.status_code == 429:
                daily, wait = _quota_info(r)
                if daily:
                    EXHAUSTED.add(model)
                    log.info("Google %s: free daily quota used up, switching model", model)
                    break
                if name == "gemma":  # this minute's tokens are used up
                    _free_at[model], busy = time.monotonic() + min(wait, 60), True
                    break
                attempt += 1
                time.sleep(min(max(wait, 5), 40, max(0.0, left - 5)))
                continue
            if r.status_code in (500, 503):
                attempt += 1  # "high demand": a moment later it often answers
                busy = busy or attempt == tries
                if name == "gemma":
                    with _gate:
                        _free_at[model] -= _share(prompt)  # it read nothing
                if attempt < tries:
                    time.sleep(min(6 if name == "gemma" else 8 * attempt, max(0.0, left - 5)))
                continue
            if r.status_code in (401, 403) or (r.status_code == 400 and "api key" in r.text.lower()):
                DOWN.update(("gemini", "gemma"))
                raise TryNext(last)
            if r.status_code == 404:  # listed, but retired
                EXHAUSTED.add(model)
            break
    if busy:
        raise Busy(last)
    raise TryNext(last or "free daily quota used up on every model (resets at midnight Pacific)")


# ------------------------------------------------------------------ hosts of open-source models that speak OpenAI's language
class Host(NamedTuple):
    url: str
    keys: tuple                # environment variables it needs; the first one is the key itself
    score: tuple = ()          # models, best first; () asks the host what it has
    write: tuple = ()
    tokens: int = 6000         # longest answer
    shared: bool = False       # one daily quota for all its models
    extra: dict = {}
    quiet: dict = {}           # how to ask Gemma for the answer alone, without its thinking


HOSTS = {
    # the free plan allows 8,000 tokens a minute, question and answer together
    "groq": Host("https://api.groq.com/openai/v1", ("GROQ_API_KEY",), tokens=3800),
    "cloudflare": Host("https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1", ("CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"),
                       ("@cf/google/gemma-4-26b-a4b-it",), ("@cf/openai/gpt-oss-120b",), shared=True,
                       quiet={"chat_template_kwargs": {"enable_thinking": False}}),
    "openrouter": Host("https://openrouter.ai/api/v1", ("OPENROUTER_API_KEY",), ("google/gemma-4-31b-it:free", "google/gemma-4-26b-a4b-it:free"),
                       ("google/gemma-4-31b-it:free", "google/gemma-4-26b-a4b-it:free"), shared=True, extra={"provider": {"data_collection": "deny"}},
                       quiet={"reasoning": {"enabled": False}}),
}
_GROQ_SKIP = re.compile(r"whisper|tts|guard|vision|speech|audio|playai|compound|embed|orpheus|allam", re.I)
_groq_model: dict = {}
_no_json: set = set()          # models that don't take response_format


def _headers(name: str) -> dict:
    return {"Authorization": f"Bearer {os.getenv(HOSTS[name].keys[0], '')}"}


def _groq_models(kind: str = "score") -> list:
    """Groq models to try, biggest useful first (GROQ_MODEL wins). The smallest one left every second application empty: it only
    scores, and answers you on the website."""
    if "list" not in _groq_model:
        names = []
        try:
            r = requests.get(HOSTS["groq"].url + "/models", timeout=20, headers=_headers("groq"))
            names = [m["id"] for m in (r.json().get("data") or []) if m.get("active", True) and not _GROQ_SKIP.search(m["id"])]
        except (requests.RequestException, ValueError, KeyError, AttributeError):
            pass

        def size(n):
            m = re.search(r"(\d+)b\b", n)
            return (bool(re.search(r"versatile|instruct|oss|llama|qwen|kimi|deepseek", n)), int(m.group(1)) if m else 0)
        _groq_model["list"] = [m for m in dict.fromkeys([os.getenv("GROQ_MODEL") or ""] + sorted(names, key=size, reverse=True)) if m][:4] \
            or ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"]
    return [m for m in _groq_model["list"] if kind == "score" or not re.search(r"\b(?:\d|1\d|2[0-4])b\b", m)]


def _groq(prompt: str, deadline_s: float, kind: str) -> str:
    return _host("groq", prompt, deadline_s, kind)


def _host(name: str, prompt: str, deadline_s: float, kind: str, models: list | None = None) -> str:
    host, t0, last, busy = HOSTS[name], time.monotonic(), "", False
    text = prompt + "\n\nAnswer with JSON only. If the answer is a list, return it as {\"items\": [...]}."
    url = re.sub(r"\{(\w+)\}", lambda m: re.sub(r"\W", "", os.getenv(m.group(1), "")), host.url)
    for model in [m for m in models or getattr(host, kind, ()) or _groq_models(kind) if m not in EXHAUSTED]:
        for attempt in range(2):
            left = deadline_s - (time.monotonic() - t0)
            if left < 5:
                raise TryNext(f"too slow right now ({last or 'no answer'})")
            body = {"model": model, "messages": [{"role": "user", "content": text}], "temperature": 0.2, "max_tokens": host.tokens, **host.extra}
            if model not in _no_json:
                body["response_format"] = {"type": "json_object"}
            if "gpt-oss" in model:
                body["reasoning_effort"] = "low"
            elif "gemma" in model:
                body.update(host.quiet)
            sent = time.monotonic()
            try:
                r = requests.post(url + "/chat/completions", timeout=min(PATIENCE.get(name, 50), max(10, left)), json=body, headers=_headers(name))
            except requests.RequestException as ex:
                usage.hit(name, error=True)
                last = f"network error ({type(ex).__name__})"
                break
            usage.hit(name, error=r.status_code != 200)
            if r.status_code == 200:
                choice, n = (r.json().get("choices") or [{}])[0], r.json().get("usage") or {}
                log.debug("%s %s: %s tokens read, %s written, %.0f s", name, model, n.get("prompt_tokens"), n.get("completion_tokens"), time.monotonic() - sent)
                LAST.update(model=model, finish=choice.get("finish_reason", ""), blocked="")
                return (choice.get("message") or {}).get("content") or ""
            last = f"{model} HTTP {r.status_code}: {r.text[:140]}"
            log.debug("%s HTTP %s (retry-after: %s): %s", model, r.status_code, r.headers.get("retry-after"), r.text[:500])
            if r.status_code in (401, 402) or (r.status_code == 403 and name != "groq"):  # a wrong key, or it wants money
                DOWN.add(name)
                log.warning("AI service %s refused: %s", name, last)
                raise TryNext(last)
            if r.status_code == 400 and model not in _no_json and re.search(r"response_format|json", r.text, re.I):
                _no_json.add(model)
                continue
            if r.status_code == 429:
                try:
                    wait = float(r.headers.get("retry-after") or 0)
                except ValueError:
                    wait = 0
                if re.search(r"per[ -]day|daily|\((?:TPD|RPD)\)", r.text, re.I) or wait > 90:
                    EXHAUSTED.add(model)
                    log.info("AI %s: free daily quota used up%s", name if host.shared else f"{name} {model}", "" if host.shared else ", switching model")
                    if host.shared:
                        DOWN.add(name)
                        raise TryNext("free daily quota used up")
                elif 0 < wait <= 45 and wait < left - 10 and attempt == 0:
                    time.sleep(wait + 0.5)
                    continue
                else:
                    busy = True
            if r.status_code == 404:  # retired, or no host for it that keeps your data to itself
                EXHAUSTED.add(model)
            break  # too big for the free plan (413), a per-minute limit: try the next model
    if busy:
        raise Busy(last)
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
    parts = [f"Name: {p['full_name']}"] if p.get("full_name") else []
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
        parts.append("CV:\n" + privacy.no_contacts(p["cv_text"])[:cv_chars])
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


def _named(x: dict) -> dict:
    """An answer under the names the prompt asked for: now and then a model writes "candidate_score", or wraps it all in another object."""
    if "score" in x:
        return x
    inner = next((v for v in x.values() if isinstance(v, dict) and "score" in v), None)
    if inner:
        return {**x, **inner}
    key = next((k for k, v in x.items() if isinstance(v, int) and not isinstance(v, bool) and re.search(r"score|^sc$", k)), None)
    return dict(x, score=x[key]) if key else x


def _score_batch(batch, ptext: str, first: str = "", only: bool = False) -> list:
    listing = "\n\n".join(
        f"[{i}] {j.title} | {j.company} | {j.location}\n{(j.description or '(no description; judge from title)')[:900]}"
        for i, j in enumerate(batch))
    raw = _generate(PROMPT.format(profile=ptext, jobs=listing), first=first, only=only)
    data = [x for x in (_named(x) for x in parse_json_array(raw) if isinstance(x, dict)) if "score" in x]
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
    # Gemini has few answers a day. Outside your fields it scores two batches in one: its scores then move by 8 points, against 4 when the
    # same question is asked twice, so the jobs that matter most are still asked about by ten
    mine = [any(fields.verdict(j)[0] == "own" for j in b) for b in batches]

    def one(batch, first):
        """The AI's answers for one batch, or None when none came."""
        try:
            data = _score_batch(batch, ptext, first)
            if not data and len(batch) > 5:  # empty or unreadable answer: try again in two halves
                half = len(batch) // 2
                data = _score_batch(batch[:half], ptext, first) + [dict(x, i=int(x["i"]) + half) for x in _score_batch(batch[half:], ptext, first)
                                                                   if str(x.get("i", "")).lstrip("-").isdigit()]
            failed.clear()
            return data
        except Busy as ex:  # nobody has a minute left: this batch gets another turn
            log.info("AI scoring: %s", str(ex)[:200])
            return "later"
        except RuntimeError as ex:
            log.error("AI scoring batch failed: %s", ex)
            failed.append(1)
            if len(failed) >= 2 or not enabled():
                stop.set()  # no service is answering: don't burn the run's time
            return None

    answers, turn, tries, lock = [None] * len(batches), deque(range(len(batches))), Counter(), threading.Lock()

    def together(ks, first) -> bool:
        """Several batches in one question. False when that gave no answer: then they are asked one by one."""
        try:
            data = _score_batch([j for k in ks for j in batches[k]], ptext, first, only=True)
        except RuntimeError:
            return False
        for x in data:
            if str(x.get("i", "")).isdigit() and int(x["i"]) < BATCH * len(ks):
                n, i = divmod(int(x["i"]), BATCH)
                answers[ks[n]] = (answers[ks[n]] or []) + [dict(x, i=i)]
        return bool(data)

    def lane(first):
        while not stop.is_set() and (budget_s is None or time.monotonic() - start <= budget_s):
            with lock:
                ks = [turn.popleft()] if turn else []
                if first == "gemini" and turn and not mine[ks[0]] and not mine[turn[0]]:
                    ks.append(turn.popleft())
            if not ks:
                return
            if len(ks) > 1 and together(ks, first):
                ks = []
            for k in ks:
                answer = one(batches[k], first)
                if answer != "later":
                    answers[k] = answer
                    continue
                with lock:
                    tries[k] += 1
                    if tries[k] < 3:
                        turn.append(k)
            if turn:
                time.sleep(4)  # stay inside free-tier rate limits

    done = left = 0
    lanes = LANES[:max(1, len(batches))]  # a few jobs go to the quick ones
    with ThreadPoolExecutor(len(lanes)) as pool:
        list(pool.map(lane, lanes))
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
