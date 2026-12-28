"""Asks every AI service and model once, one after another, and prints what came back (python main.py --mode test-ai): whether its
key works, how fast it is, and how its scores compare with the first one's. The candidate is invented, so no detail of yours goes to a
service that you only want to try. Saves and sends nothing."""
import datetime as dt
import logging
import os
import time

from . import ai, cv, db
from .models import Job

log = logging.getLogger("radar")
BATCHES = 3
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
    rows = [r for r in rows if len(r.get("description") or "") > 300][:BATCHES * ai.BATCH]
    return [Job(title=r["title"], company=r.get("company") or "", location=r.get("location") or "", description=r["description"]) for r in rows]


def _models(name: str) -> list:
    if name == "bedrock":
        return [os.getenv("BEDROCK_MODEL") or "openai.gpt-oss-120b-1:0"]
    if name == "gemini":
        return ai._pool("score")
    if name == "gemma":
        return sorted(ai._gemma_pool(), reverse=True)
    host = ai.HOSTS[name]
    return list(dict.fromkeys(host.score + host.write)) or ai._groq_models()


def _only(name: str, model: str):
    """Makes this the only model that is asked."""
    ai.ORDER = {"score": (name,), "write": (name,)}
    ai._pool = ai._gemma_pool = ai._groq_models = lambda kind="score": [model]
    if name in ai.HOSTS:
        ai.HOSTS = {**HOSTS, name: HOSTS[name]._replace(score=(model,), write=(model,))}


HOSTS, ORDER = ai.HOSTS, ai.ORDER


def run(now):
    jobs = _jobs(now)
    batches = [jobs[i:i + ai.BATCH] for i in range(0, len(jobs), ai.BATCH)]
    profile, first = ai._profile_text(CANDIDATE), {}
    log.info("Asking about %d postings; one question is %d characters", len(jobs), len(ai.PROMPT) + len(profile) + sum(min(900, len(j.description)) + 80 for j in jobs[:ai.BATCH]))
    todo = []
    for name in ORDER["score"]:
        if ai._on(name):
            todo += [(name, m) for m in _models(name)]
        else:
            missing = [k for k in (HOSTS[name].keys if name in HOSTS else ()) if not os.getenv(k)]
            log.info("AI-CHECK %s: off%s", name, f" (needs {' and '.join(missing)})" if missing else "")
    for name, model in todo:
        _only(name, model)
        took, scores, why = [], {}, ""
        for b, batch in enumerate(batches):
            t0 = time.monotonic()
            try:
                for x in ai._score_batch(batch, profile):
                    if str(x.get("i")).isdigit() and int(x["i"]) < len(batch):
                        scores[b * ai.BATCH + int(x["i"])] = int(x["score"])
                took.append(time.monotonic() - t0)
            except (RuntimeError, ValueError, TypeError) as ex:
                why = str(ex)[:220]
                if name in ai.DOWN:
                    break
        if scores and not first:
            first = scores
        same = [abs(scores[k] - first[k]) for k in scores if k in first]
        agree = [(scores[k] >= 50) == (first[k] >= 50) for k in scores if k in first]
        log.info("AI-CHECK %s %s: %d of %d postings scored, %s s a question, %s points from the first one's scores, same side of 50 for %s%s", name, model,
                 len(scores), len(jobs), "/".join(f"{t:.0f}" for t in took) or "-", f"{sum(same) / len(same):.0f}" if same else "-",
                 f"{sum(agree)} of {len(agree)}" if agree else "-", f" | {why}" if why else "")
        log.info("AI-CHECK   scores %s", " ".join(str(scores.get(k, "-")) for k in range(len(jobs))))
        if name in ai.DOWN or not jobs:
            continue
        t0 = time.monotonic()
        try:
            made = cv.write(jobs[0], CANDIDATE)
            log.info("AI-CHECK   an application in %.0f s, CV %s: %s\n%s", time.monotonic() - t0, "made" if made["cv"] else "not made", made["subject"], made["body"])
        except (RuntimeError, ValueError) as ex:
            log.info("AI-CHECK   no application (%.0f s): %s", time.monotonic() - t0, str(ex)[:220])
    week = (now - dt.timedelta(days=3)).date().isoformat()
    for r in db.rows(f"api_usage?select=day,source,calls,errors&day=gte.{week}&source=in.({','.join(ORDER['score'])},gmail_send)&order=day,source"):
        log.info("AI-CHECK used on %s: %s %s calls, %s failed", r["day"], r["source"], r["calls"], r["errors"])
