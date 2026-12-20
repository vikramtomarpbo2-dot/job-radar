"""Sends job applications from your own Gmail (app password over SMTP) with your CV attached.

Settings → "How applications are sent":
  approve    you send each one from the app; this only delivers emails you queued there
  auto_score AI drafts emails for strong matches and Telegram asks you; one tap and the next scan sends it
  full_auto  AI drafts and sends to strong matches by itself, within a daily cap

Safety rails: only postings that list a real recruiter email (from the posting, or found by contacts.py), never
nationality-restricted roles, one email per company per 30 days, a daily cap, and every send is logged in the outbox
and reported on Telegram.

Candidates are this scan's new jobs plus earlier strong matches still waiting for review (status new or saved,
found in the last `max_age_days`, nothing in the outbox yet), so switching auto-apply on also covers jobs already
in the app.
"""
import datetime as dt
import json
import logging
import os
import re
import smtplib
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

from . import ai, bounces, db, notify, usage

log = logging.getLogger("radar")
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")
NO_REPLY = re.compile(r"no-?reply|do-?not-?reply|mailer-daemon|notifications?@|alerts?@|noreply|bounce|example\.|"
                      # inboxes that are not for applications (e.g. disability-accommodation or sales mailboxes)
                      r"acc?omm?odat|accessib|disabilit|hr.?help|help.?desk|privacy|legal|compliance|ethics|security|abuse|unsubscribe|fraud|"
                      # help desks for people already applying online, and staff-only HR service inboxes (leave, payroll)
                      r"assistance|candidate.?support|ta.?support|support.?cent|hrsc|leaves?\b|payroll|reception|grievance|"
                      r"^(?:sales\d*|marketing|support|helpdesk|billing|press|media|investors?|ir|webmaster|postmaster)@", re.I)
# a local part that starts or ends with _ . - is a scraping fragment (e.g. "_india@" from "careers_india@"), never real
MANGLED = re.compile(r"^[._-]|[._-]@|\.\.|^([^@]+)-\1@")  # also "name-name@", a doubled scrape
MAX_ATTEMPTS = 3
COMPANY_GAP_DAYS = 30


def creds():
    """(address, app password) from the GitHub secrets, tidied up; (None, None) if missing or malformed."""
    user = (os.getenv("GMAIL_USER") or "").strip().strip("'\"<>").strip()
    pw = re.sub(r"\s+", "", (os.getenv("GMAIL_APP_PASSWORD") or "").strip("'\""))
    if not user or not pw or not EMAIL_RE.match(user):
        return None, None
    return user, pw


def creds_problem():
    """Plain-English reason the Gmail secrets can't work, or '' if they look fine."""
    raw_user, raw_pw = os.getenv("GMAIL_USER") or "", os.getenv("GMAIL_APP_PASSWORD") or ""
    if not raw_user and not raw_pw:
        return ""  # not set up: Gmail features simply stay off
    user = raw_user.strip().strip("'\"<>").strip()
    pw = re.sub(r"\s+", "", raw_pw.strip("'\""))
    if not EMAIL_RE.match(user):
        return "GMAIL_USER must be your full Gmail address, like name@gmail.com (no quotes or spaces)."
    if len(pw) != 16 or not pw.isalpha():
        return "GMAIL_APP_PASSWORD should be the 16-letter app password from myaccount.google.com/apppasswords, not your normal password."
    return ""


def enabled() -> bool:
    return all(creds())


_BLOCKED: set | None = None


def blocked() -> set:
    """Addresses that bounced before (email_blocklist), loaded once per run."""
    global _BLOCKED
    if _BLOCKED is None:
        _BLOCKED = bounces.blocklist() if db.enabled() else set()
    return _BLOCKED


def usable(e) -> bool:
    e = str(e or "").strip().lower()
    return bool(EMAIL_RE.match(e)) and not NO_REPLY.search(e) and not MANGLED.search(e) and e not in blocked()


def recruiter_email(emails):
    for e in emails or []:
        e = str(e).strip().strip(".,;:<>()").lower()
        if usable(e):
            return e
    return None


def _norm(s):
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def _status(ok, error, now):
    try:
        db.patch("settings?id=eq.1", {"mail_ok": ok, "mail_error": error or None, "mail_checked_at": db.iso(now)})
    except RuntimeError as ex:
        log.warning("Could not save mail status: %s", ex)


def _login(now):
    user, pw = creds()
    try:
        s = smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=30)
        s.login(user, pw)
        _status(True, "", now)
        return s, ""
    except smtplib.SMTPAuthenticationError:
        err = "Gmail rejected the app password. Create a new one and update GMAIL_APP_PASSWORD in GitHub secrets."
    except (smtplib.SMTPException, OSError) as ex:
        err = f"Couldn't reach Gmail ({type(ex).__name__}). Will retry next scan."
    _status(False, err, now)
    return None, err


def check(now):
    """Morning health check so Settings can show whether sending works."""
    if not enabled():
        return
    s, _ = _login(now)
    if s:
        s.quit()


# ------------------------------------------------------------------ drafting
PROMPT = """You are an expert career coach. Write the application email this candidate sends to the recruiter.
Plain, confident English. Never invent experience, employers, degrees or numbers the profile doesn't support.

CANDIDATE
{profile}

JOB
Title: {title}
Company: {company}
Location: {location}
Why it fits: {reason}  Matched skills: {matched}
Description:
{description}

Return JSON: {{"subject": "<subject line, max 12 words, includes the job title>",
 "body": "<email body, 110-160 words: greeting, why this role, 2 concrete matching strengths, mentions the CV is attached,
 polite close, sign-off with the candidate's name{name_hint}>"}}"""


def draft(job, profile):
    raw = ai._generate(deadline_s=90, kind="write", prompt=PROMPT.format(
        profile=ai._profile_text(profile), title=job.title, company=job.company or "the company", location=job.location,
        reason=job.ai_reason, matched=", ".join(job.matched_skills), description=(job.description or "")[:5000] or "(none)",
        name_hint=f" ({profile['full_name']})" if profile.get("full_name") else ""))
    try:
        d = json.loads(re.sub(r"^```(?:json)?|```$", "", raw.strip()))
    except ValueError:
        raise ValueError("draft wasn't valid JSON") from None
    if isinstance(d, list):  # the model sometimes wraps the object in a list
        d = next((x for x in d if isinstance(x, dict)), {})
    if not isinstance(d, dict):
        raise ValueError("draft wasn't a JSON object")
    subject, body = str(d.get("subject") or "").strip(), str(d.get("body") or "").strip()
    if not subject or len(body) < 60:
        raise ValueError("empty draft")
    return subject[:200], body


JOB_COLS = ("id,title,company,location,description,ai_score,ai_reason,matched_skills,emails,nationality_restricted,"
            "salary,min_experience,flags,country")

# Rough rupee rates, only to compare posted pay with your minimum
FX_INR = {"INR": 1, "AED": 22.7, "OMR": 216, "SAR": 22.2, "QAR": 22.9, "KWD": 270, "BHD": 220, "USD": 84, "EUR": 90, "GBP": 105}


def monthly_inr(salary: str) -> float | None:
    """Top of the posted pay range, per month in rupees ("INR 30,000–45,000 / month", "INR 4.8L–7.2L / year",
    "AED 3,000 / month", "4 LPA"). None when no pay is shown or it can't be read."""
    s = (salary or "").strip()
    if not s:
        return None
    m = re.match(r"([A-Z]{3})\b", s)
    cur = m.group(1) if m else ("INR" if re.search(r"₹|\brs\.?|\binr\b|lpa|lakh|\blac\b", s, re.I) else None)
    rate = FX_INR.get(cur or "")
    if rate is None:
        return None
    values = []
    for num, unit in re.findall(r"(\d[\d,]*(?:\.\d+)?)\s*(lakhs?|lacs?|lpa|l|k)?\b", s, re.I):
        v = float(num.replace(",", ""))
        u = unit.lower()
        v *= 100000 if u.startswith(("l",)) else 1000 if u == "k" else 1
        values.append(v)
    if not values:
        return None
    top = max(values)
    period = ("year" if re.search(r"/\s*year|per annum|\bp\.?a\b|lpa|annual", s, re.I) else
              "month" if re.search(r"/\s*month|per month|monthly|\bpm\b", s, re.I) else
              "week" if re.search(r"/\s*week|per week", s, re.I) else
              "day" if re.search(r"/\s*day|per day|daily", s, re.I) else
              "hour" if re.search(r"/\s*h(ou)?r|per hour|hourly", s, re.I) else
              "year" if top >= 200000 else "month")
    per_month = {"year": top / 12, "month": top, "week": top * 52 / 12, "day": top * 26, "hour": top * 8 * 26}[period]
    return per_month * rate


def fits(j, cfg) -> bool:
    """Who auto-apply writes to. rule "fresher_pay": every fresher job (any field) that pays at least min_monthly_inr a
    month, or doesn't say when include_unlisted_salary is on. Otherwise strong matches only (min_score)."""
    if cfg.get("rule") != "fresher_pay":
        return (j.ai_score or 0) >= int(cfg.get("min_score", 80))
    exp = getattr(j, "min_experience", None)
    if exp is not None and exp > float(cfg.get("max_experience_years", 1)):
        return False
    pay = monthly_inr(getattr(j, "salary", "") or "")
    if pay is None:
        return bool(cfg.get("include_unlisted_salary", True))
    return pay >= float(cfg.get("min_monthly_inr", 35000))


def pending(cfg, now, limit=60):
    """Earlier jobs auto-apply would write to (fits) with a recruiter email that nobody has applied to or drafted for yet."""
    from .models import Job
    min_score, max_age = int(cfg.get("min_score", 80)), int(cfg.get("max_age_days", 21))
    order = "&order=found_at.desc" if cfg.get("rule") == "fresher_pay" else f"&ai_score=gte.{min_score}&order=ai_score.desc"
    rows = db.rows(f"jobs?select={JOB_COLS}&status=in.(new,saved)&nationality_restricted=eq.false&emails=neq.{{}}"
                   f"&found_at=gte.{db.iso(now - dt.timedelta(days=max_age))}{order}"
                   f"&limit={limit * 3 if cfg.get('rule') == 'fresher_pay' else limit}")
    if not rows:
        return []
    done = {r["job_id"] for r in db.rows(f"outbox?select=job_id&job_id=in.({','.join(r['id'] for r in rows)})")}
    jobs = []
    for r in rows:
        if r["id"] in done:
            continue
        j = Job(title=r["title"], company=r.get("company") or "", location=r.get("location") or "",
                description=r.get("description") or "", emails=r.get("emails") or [], ai_score=r.get("ai_score"),
                ai_reason=r.get("ai_reason") or "", matched_skills=r.get("matched_skills") or [],
                nationality_restricted=bool(r.get("nationality_restricted")), salary=r.get("salary") or "",
                min_experience=r.get("min_experience"), flags=r.get("flags") or [], country=r.get("country") or "")
        j.uid = r["id"]
        if fits(j, cfg):
            jobs.append(j)
    return jobs


EVENTS: dict = {"drafted": [], "sent": [], "failed": [], "followed": []}  # this run's activity, for the WhatsApp update


def prepare(new_jobs, mode, cfg, profile, now, app_url="", interactive=False):
    """Drafts applications for strong matches (this scan's and earlier ones). Returns Telegram messages for review mode."""
    if mode not in ("auto_score", "full_auto") or not ai.enabled():
        return []
    cap = int(cfg.get("daily_cap", 5))
    day_start = (now + dt.timedelta(hours=4)).replace(hour=0, minute=0, second=0) - dt.timedelta(hours=4)
    try:
        today = db.rows(f"outbox?select=job_id&mode=neq.manual&created_at=gte.{db.iso(day_start)}")
        recent = db.rows(f"outbox?select=job_id,to_email,jobs(company)&state=neq.skipped"
                         f"&created_at=gte.{db.iso(now - dt.timedelta(days=COMPANY_GAP_DAYS))}")
    except RuntimeError as ex:
        log.warning("Outbox unavailable: %s", ex)
        return []
    room = cap - len(today)
    if room <= 0:
        log.info("Auto-apply: daily cap of %d reached", cap)
        return []
    seen = {_norm((r.get("jobs") or {}).get("company")) for r in recent} - {""}
    mailed = {(r.get("to_email") or "").lower() for r in recent} - {""}  # one email per address, whatever the company name
    try:
        earlier = pending(cfg, now)
    except RuntimeError as ex:
        log.warning("Auto-apply: earlier matches unavailable: %s", ex)
        earlier = []
    candidates = {j.uid: j for j in new_jobs}
    candidates.update({j.uid: j for j in earlier})  # database copy wins: it has any email the finder just added
    picks = []
    order = list(candidates.values()) if cfg.get("rule") == "fresher_pay" else \
        sorted(candidates.values(), key=lambda j: j.ai_score or 0, reverse=True)  # newest first / best match first
    for j in order:
        to = recruiter_email(j.emails)
        if not fits(j, cfg) or not to or j.nationality_restricted or \
                any("scam" in f for f in (getattr(j, "flags", None) or [])):
            continue
        key = _norm(j.company)
        if (key and key in seen) or to in mailed:
            continue
        seen.add(key)
        mailed.add(to)
        picks.append((j, to))
        if len(picks) >= room:
            break

    auto, msgs = mode == "full_auto", []
    for j, to in picks:
        try:
            subject, body = draft(j, profile)
        except RuntimeError as ex:  # Gemini down or too slow: the rest waits for the next scan
            log.warning("Draft failed for %s: %s", j.title, ex)
            break
        except ValueError as ex:
            log.warning("Draft failed for %s: %s", j.title, ex)
            continue
        row = {"job_id": j.uid, "to_email": to, "subject": subject, "body": body,
               "state": "approved" if auto else "draft", "mode": "auto" if auto else "review"}
        if auto:
            row["approved_at"] = db.iso(now)
        try:
            db.post("outbox?on_conflict=job_id", row, "return=minimal,resolution=ignore-duplicates")
            db.post("apply_kits?on_conflict=job_id", {"job_id": j.uid, "email_subject": subject, "email_body": body},
                    "return=minimal,resolution=merge-duplicates")
        except RuntimeError as ex:
            log.warning("Could not save draft: %s", ex)
            continue
        log.info("Auto-apply: %s %s → %s", "queued" if auto else "drafted", j.title, to)
        if not auto:
            EVENTS["drafted"].append({"id": j.uid, "title": j.title, "company": j.company, "score": j.ai_score, "to": to})
            notify.add("applications", "draft_ready", f"Application ready for {j.company or j.title}",
                       f"{j.title}{f' ({j.ai_score}% match)' if j.ai_score is not None else ''}. Check the email and press Send.", f"/jobs/{j.uid}?tab=email")
        if not auto:
            from .telegram import _e
            text = (f"✉️ <b>Ready to send</b>{f' · {j.ai_score}% match' if j.ai_score is not None else ''}\n<b>{_e(j.title)}</b>"
                    f"{' at ' + _e(j.company) if j.company else ''}\nTo: {_e(to)}\nSubject: {_e(subject)}\n\n"
                    f"<i>{_e(body[:700])}{'…' if len(body) > 700 else ''}</i>")
            rows = [[{"text": "✅ Send", "callback_data": f"o:{j.uid}"}, {"text": "✖ Don't send", "callback_data": f"k:{j.uid}"}]] \
                if interactive else []
            if app_url:
                rows.append([{"text": "✏️ Edit first", "url": f"{app_url}/jobs/{j.uid}?tab=email"}])
            msgs.append((text, {"inline_keyboard": rows}) if rows else text)
    return msgs


def prepare_requested(profile, now) -> int:
    """Jobs you asked for from WhatsApp ("apply 2"): draft and queue them now, whatever their score or the daily cap."""
    from .models import Job
    if not ai.enabled():
        return 0
    try:
        reqs = db.rows("apply_requests?select=job_id&done_at=is.null&order=created_at.asc&limit=10")
        if not reqs:
            return 0
        rows = db.rows(f"jobs?select={JOB_COLS}&id=in.({','.join(r['job_id'] for r in reqs)})")
    except RuntimeError as ex:
        log.warning("Apply requests unavailable: %s", ex)
        return 0
    queued = 0
    for r in rows:
        j = Job(title=r["title"], company=r.get("company") or "", location=r.get("location") or "",
                description=r.get("description") or "", emails=r.get("emails") or [], ai_score=r.get("ai_score"),
                ai_reason=r.get("ai_reason") or "", matched_skills=r.get("matched_skills") or [])
        j.uid = r["id"]
        to = recruiter_email(j.emails)
        if not to:
            db.patch(f"apply_requests?job_id=eq.{j.uid}", {"done_at": db.iso(now), "note": "no usable HR email"})
            EVENTS["failed"].append({"id": j.uid, "title": j.title, "company": j.company,
                                     "why": "no usable HR email in the posting: apply on the job site"})
            continue
        try:
            subject, body = draft(j, profile)
        except (RuntimeError, ValueError) as ex:
            log.warning("Requested application: draft failed for %s (%s); retrying next scan", j.title, ex)
            break
        try:
            db.post("outbox?on_conflict=job_id", {"job_id": j.uid, "to_email": to, "subject": subject, "body": body,
                                                  "state": "approved", "mode": "manual", "approved_at": db.iso(now)},
                    "return=minimal,resolution=merge-duplicates")
            db.patch(f"apply_requests?job_id=eq.{j.uid}", {"done_at": db.iso(now), "note": "queued"})
            queued += 1
            log.info("Requested application queued: %s → %s", j.title, to)
        except RuntimeError as ex:
            log.warning("Could not queue requested application: %s", ex)
    return queued


FOLLOW_UP_AFTER = 6   # days after sending with no reply
FOLLOW_UP_MAX = 10    # per run


def send_followups(now, profile) -> int:
    """One polite follow-up per application, threaded under the original email, if nobody replied within a week.
    Only during Indian working hours (09:30–18:30)."""
    ist = now + dt.timedelta(hours=5, minutes=30)
    if not 9 <= ist.hour < 18 or ist.isoweekday() == 7 or not enabled():
        return 0
    try:
        rows = db.rows("outbox?select=job_id,to_email,subject,sent_at,message_id,jobs(title,company,status)"
                       "&state=eq.sent&replied_at=is.null&followup_at=is.null"
                       f"&sent_at=lte.{db.iso(now - dt.timedelta(days=FOLLOW_UP_AFTER))}"
                       f"&sent_at=gte.{db.iso(now - dt.timedelta(days=30))}&order=sent_at.asc&limit={FOLLOW_UP_MAX}")
    except RuntimeError as ex:
        log.warning("Follow-ups unavailable: %s", ex)
        return 0
    rows = [r for r in rows if (r.get("jobs") or {}).get("status") not in ("rejected", "interview", "offer", "hidden")]
    for r in [r for r in rows if not usable(r.get("to_email"))]:  # bounced or not an application inbox: never chase it
        rows.remove(r)
        try:
            db.patch(f"outbox?job_id=eq.{r['job_id']}", {"followup_at": db.iso(now)})
        except RuntimeError:
            pass
    if not rows:
        return 0
    smtp, err = _login(now)
    if not smtp:
        log.warning("Follow-ups: %s", err)
        return 0
    user, _ = creds()
    name = (profile or {}).get("full_name") or ""
    phone = (profile or {}).get("phone") or ""
    sent = 0
    try:
        for r in rows:
            job = r.get("jobs") or {}
            when = dt.datetime.fromisoformat(r["sent_at"].replace("Z", "+00:00")).strftime("%d %B")
            msg = EmailMessage()
            msg["From"] = formataddr((name, user))
            msg["To"] = r["to_email"]
            subj = r.get("subject") or f"Application for {job.get('title', 'the role')}"
            msg["Subject"] = subj if subj.lower().startswith("re:") else f"Re: {subj}"
            msg["Message-ID"] = make_msgid(domain=user.split("@")[-1])
            if r.get("message_id"):
                msg["In-Reply-To"] = r["message_id"]
                msg["References"] = r["message_id"]
            role = job.get("title") or "the role"
            msg.set_content(
                f"Dear Hiring Team,\n\nI hope you are doing well. I am following up on my application for the {role} position"
                f"{' at ' + job['company'] if job.get('company') else ''}, which I sent on {when}. I remain very interested "
                f"in the role and would be glad to share any further information or join a short call at your convenience.\n\n"
                f"Thank you for your time and consideration.\n\nBest regards,\n{name}{chr(10) + phone if phone else ''}")
            try:
                smtp.send_message(msg)
            except (smtplib.SMTPException, OSError) as ex:
                log.warning("Follow-up to %s failed: %s", r["to_email"], type(ex).__name__)
                db.patch(f"outbox?job_id=eq.{r['job_id']}", {"followup_at": db.iso(now)})  # don't retry a bad address
                continue
            usage.hit("gmail_send", 1)
            db.patch(f"outbox?job_id=eq.{r['job_id']}", {"followup_at": db.iso(now)})
            notify.add("applications", "follow_up", f"Followed up with {job.get('company') or r['to_email']}",
                       f"{role}: no reply since {when}, so a short follow-up went out in the same thread.", f"/jobs/{r['job_id']}")
            EVENTS["followed"].append({"id": r["job_id"], "title": role, "company": job.get("company", ""), "to": r["to_email"]})
            sent += 1
    finally:
        try:
            smtp.quit()
        except Exception:
            pass
    if sent:
        log.info("Sent %d follow-up email(s)", sent)
    return sent


# ------------------------------------------------------------------ delivery
def deliver(now, cfg=None):
    """Sends every approved email in the outbox. Returns (Telegram messages, warning or '')."""
    tailored = (cfg or {}).get("cv_mode") == "tailored"
    try:
        queue = db.rows("outbox?select=job_id,to_email,subject,body,mode,attempts,jobs(title,company,status"
                        f"{',description' if tailored else ''})"
                        "&state=eq.approved&order=approved_at.asc&limit=20")
    except RuntimeError as ex:
        log.warning("Outbox unavailable: %s", ex)
        return [], ""
    for r in [r for r in queue if not usable(r.get("to_email"))]:
        queue.remove(r)
        why = "This address bounced before or isn't for applications"
        db.patch(f"outbox?job_id=eq.{r['job_id']}", {"state": "failed", "error": why})
        log.info("Skipped application to %s: %s", r.get("to_email"), why)
    if not queue:
        return [], ""
    if not enabled():
        return [], (f"{len(queue)} application(s) are waiting to send, but Gmail isn't connected. "
                    "Add GMAIL_USER and GMAIL_APP_PASSWORD in GitHub secrets.")
    smtp, err = _login(now)
    if not smtp:
        return [], f"{len(queue)} application(s) are waiting: {err}"

    user, _ = creds()
    prof = (db.rows("profile?id=eq.1&select=" + ("*" if tailored else "full_name,cv_path,cv_file_name")) or [{}])[0]
    cv = db.download("cv", prof["cv_path"]) if prof.get("cv_path") else None
    sent, failed = [], []
    try:
        for r in queue:
            job = r.get("jobs") or {}
            msg = EmailMessage()
            msg["From"] = formataddr((prof.get("full_name") or "", user))
            msg["To"] = r["to_email"]
            msg["Subject"] = r["subject"]
            msg["Message-ID"] = make_msgid(domain=user.split("@")[-1])
            msg.set_content(r["body"])
            pdf = None
            if tailored:  # a one-page CV matched to this job; falls back to the uploaded one
                from .cv import tailored_pdf
                pdf = tailored_pdf(job, prof)
            if pdf:
                who = re.sub(r"[^A-Za-z0-9]+", "_", prof.get("full_name") or "CV").strip("_")
                co = re.sub(r"[^A-Za-z0-9]+", "_", job.get("company") or "").strip("_")[:30]
                msg.add_attachment(pdf, maintype="application", subtype="pdf", filename=f"{who}_CV{'_' + co if co else ''}.pdf")
            elif cv:
                msg.add_attachment(cv, maintype="application", subtype="pdf", filename=prof.get("cv_file_name") or "CV.pdf")
            try:
                smtp.send_message(msg)
            except (smtplib.SMTPException, OSError) as ex:
                tries = (r.get("attempts") or 0) + 1
                permanent = isinstance(ex, smtplib.SMTPRecipientsRefused)  # bad address: retrying won't help
                why = "Gmail says this address doesn't accept mail" if permanent else f"{type(ex).__name__}: {str(ex)[:160]}"
                final = permanent or tries >= MAX_ATTEMPTS
                db.patch(f"outbox?job_id=eq.{r['job_id']}", {"attempts": tries, "error": why, "state": "failed" if final else "approved"})
                failed.append((job, r["to_email"], why, final))
                if final:
                    EVENTS["failed"].append({"id": r["job_id"], "title": job.get("title", ""), "company": job.get("company", ""), "why": why})
                if final:
                    notify.add("system", "send_failed", f"Couldn't send your application to {job.get('company') or r['to_email']}",
                               why, f"/jobs/{r['job_id']}?tab=email", "high")
                usage.hit("gmail_send", error=True)
                continue
            usage.hit("gmail_send", 1)
            db.patch(f"outbox?job_id=eq.{r['job_id']}", {"state": "sent", "sent_at": db.iso(now), "error": None,
                                                         "attempts": (r.get("attempts") or 0) + 1, "message_id": msg["Message-ID"]})
            if job.get("status") in ("new", "saved"):
                db.patch(f"jobs?id=eq.{r['job_id']}", {"status": "applied"})
            sent.append((job, r["to_email"], r.get("mode"), bool(cv)))
            EVENTS["sent"].append({"id": r["job_id"], "title": job.get("title", ""), "company": job.get("company", ""),
                                   "to": r["to_email"], "cv": bool(cv)})
            notify.add("applications", "auto_sent", f"Application sent to {job.get('company') or r['to_email']}",
                       f"{job.get('title', '')} → {r['to_email']}{' with your CV' if cv else ''}.", f"/jobs/{r['job_id']}")
            log.info("Sent application: %s → %s", job.get("title"), r["to_email"])
    finally:
        try:
            smtp.quit()
        except Exception:
            pass

    from .telegram import _e
    msgs = []
    if sent:
        lines = [f"• <b>{_e(j.get('title', ''))}</b>{' at ' + _e(j['company']) if j.get('company') else ''} → {_e(to)}"
                 f"{' (automatic)' if mode == 'auto' else ''}" for j, to, mode, _ in sent]
        msgs.append(f"📨 <b>Application{'s' if len(sent) > 1 else ''} sent from your Gmail</b>"
                    f"{' with your CV' if sent[0][3] else ''}\n" + "\n".join(lines))
    for j, to, why, final in failed:
        msgs.append(f"⚠️ Couldn't send <b>{_e(j.get('title', ''))}</b> to {_e(to)}: {_e(why)}"
                    f"{'. Not retrying; fix the address in the app and press Send again.' if final else '. Will retry next scan.'}")
    if not cv and sent:
        msgs.append("ℹ️ No CV was attached because none is uploaded. Add it on the Profile page.")
    return msgs, ""
