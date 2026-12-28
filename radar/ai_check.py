"""Asks every AI service and model the same questions and prints what came back (python main.py --mode test-ai): whether its
key works, how fast it is, and how its scores compare with the first one's. The candidate is invented, so no detail of yours goes to a
service that you only want to try. Saves and sends nothing."""
import datetime as dt
import logging
import os
import time
from concurrent.futures import ThreadPoolExecutor

from . import ai, cv, db
from .models import Job

log = logging.getLogger("radar")
BATCHES = 3      # questions for each model
TOGETHER = 120   # postings scored the way a scan does it, by all of them side by side
CANDIDATE = {
    "full_name": "Asha Example", "headline": "Business Consultant | Mechanical Engineer", "location": "Bhopal, India", "experience_years": 2.5,
    "summary": "Mechanical engineer working as a business consultant for manufacturing plants.",
    "skills": ["Excel", "Power BI", "PowerPoint", "Lean Six Sigma", "Kaizen", "Production planning", "Data analysis", "MIS reporting"],
    "autofill": {"degree": "B.Tech", "branch": "Mechanical Engineering", "grad_year": "2024"},
    "cv_text": """EXPERIENCE
Business Consultant - Northwind Consulting | Jun 2024 - Present
- Built Excel and Power BI dashboards for 3 plants and cut reporting time by 40%.
- Ran Lean Six Sigma and Kaizen workshops for 25 shop-floor staff.
- Prepared PowerPoint reviews for plant management every month.
Production Intern - Contoso Motors | Jan 2024 - May 2024
- Tracked daily production and scrap in Excel.
- Wrote work instructions for 2 assembly lines.
EDUCATION
B.Tech Mechanical Engineering, Example Institute of Technology, 2024
CERTIFICATIONS
Lean Six Sigma Green Belt""",
}


def _jobs(now) -> list:
    rows = db.rows(f"jobs?select=id,title,company,location,description&ai_score=not.is.null&found_at=gte.{db.iso(now - dt.timedelta(days=2))}"
                   f"&order=found_at.desc&limit=200")
    rows = [r for r in rows if len(r.get("description") or "") > 300][:TOGETHER]
    return [Job(title=r["title"], company=r.get("company") or "", location=r.get("location") or "", description=r["description"]) for r in rows]


def _models() -> list:
    """(service, model) for everything that can be asked now."""
    out = []
    for name in ai.ORDER["score"]:
        if not ai._on(name):
            missing = [k for k in (ai.HOSTS[name].keys if name in ai.HOSTS else ()) if not os.getenv(k)]
            log.info("AI-CHECK %s: off%s", name, f" (needs {' and '.join(missing)})" if missing else "")
        elif name == "bedrock":
            out.append((name, ""))
        elif name in ("gemini", "gemma"):
            out += [(name, m) for m in (ai._pool("score") if name == "gemini" else ai._gemma_pool())]
        else:
            out += [(name, m) for m in dict.fromkeys(ai.HOSTS[name].score + ai.HOSTS[name].write or ai._groq_models())]
    return out


def _try(name: str, model: str, batches: list, profile: str) -> dict:
    """What one model makes of the postings, and of one application."""
    def ask(prompt, deadline_s, kind):
        end = time.monotonic() + deadline_s
        while True:
            try:
                left = end - time.monotonic()
                return ai._bedrock(prompt, left, kind) if name == "bedrock" else ai._google(name, [model], prompt, left, kind) if name in ("gemini", "gemma") \
                    else ai._host(name, prompt, left, kind, [model])
            except ai.Busy:
                if end - time.monotonic() < 25:
                    raise
                time.sleep(15)
    ai.ONLY.ask = ask
    got = {"scores": {}, "took": [], "why": "", "mail": ""}
    for b, batch in enumerate(batches):
        t0 = time.monotonic()
        try:
            for x in ai._score_batch(batch, profile):
                if str(x.get("i")).isdigit() and int(x["i"]) < len(batch):
                    got["scores"][b * ai.BATCH + int(x["i"])] = int(x["score"])
        except (RuntimeError, ValueError, TypeError) as ex:
            got["why"] = str(ex)[:300]
        got["took"].append(round(time.monotonic() - t0))
        if got["why"]:
            log.info("AI-CHECK %s %s has no answer after %s s", name, model, "/".join(map(str, got["took"])))
            return got
    t0 = time.monotonic()
    try:
        made = cv.write(batches[0][0], CANDIDATE)
        got["mail"] = f"in {time.monotonic() - t0:.0f} s, CV {'made' if made['cv'] else 'not made'}: {made['subject']}\n{made['body']}"
    except (RuntimeError, ValueError) as ex:
        got["mail"] = f"not written ({time.monotonic() - t0:.0f} s): {str(ex)[:300]}"
    log.info("AI-CHECK %s %s is done: %d postings scored in %s s, application %s", name, model, len(got["scores"]), "/".join(map(str, got["took"])), got["mail"][:60])
    return got


def run(now):
    every = _jobs(now)
    jobs = every[:BATCHES * ai.BATCH]
    if not jobs:
        log.info("AI-CHECK: no scored postings of the last two days to ask about")
        return
    log.setLevel(logging.DEBUG)  # tokens and seconds of every answer
    batches = [jobs[i:i + ai.BATCH] for i in range(0, len(jobs), ai.BATCH)]
    profile, todo = ai._profile_text(CANDIDATE), _models()
    with ThreadPoolExecutor(len(todo)) as pool:  # every model has limits of its own
        found = list(pool.map(lambda x: _try(*x, batches, profile), todo))
    first = next((g["scores"] for g in found if len(g["scores"]) == len(jobs)), {})
    for (name, model), g in zip(todo, found):
        both = [(g["scores"][k], first[k]) for k in g["scores"] if k in first]
        log.info("AI-CHECK %s %s: %d of %d postings scored, %s s a question%s%s", name, model, len(g["scores"]), len(jobs), "/".join(map(str, g["took"])),
                 f"; {sum(abs(a - b) for a, b in both) / len(both):.0f} points from the first one's scores, the same side of 50 for "
                 f"{sum((a >= 50) == (b >= 50) for a, b in both)} of {len(both)}" if both else "", f" | {g['why']}" if g["why"] else "")
        log.info("AI-CHECK   scores %s", " ".join(str(g["scores"].get(k, "-")) for k in range(len(jobs))))
        if g["mail"]:
            log.info("AI-CHECK   application %s", g["mail"])
    t0 = time.monotonic()
    done = ai.score(every, CANDIDATE, limit=TOGETHER, budget_s=240)
    log.info("AI-CHECK all together: %d of %d postings scored in %.0f s", done, len(every), time.monotonic() - t0)
    since = (now - dt.timedelta(days=3)).date().isoformat()
    for r in db.rows(f"api_usage?select=day,source,calls,errors&day=gte.{since}&source=in.({','.join(ai.ORDER['score'])},gmail_send)&order=day,source"):
        log.info("AI-CHECK used on %s: %s %s calls, %s failed", r["day"], r["source"], r["calls"], r["errors"])
