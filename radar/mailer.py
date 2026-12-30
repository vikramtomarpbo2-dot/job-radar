"""Sends job applications from your own Gmail (app password over SMTP) with your CV attached.

Settings → "How applications are sent":
  approve    you send each one from the app; this only delivers emails you queued there
  auto_score AI drafts emails for strong matches and Telegram asks you; one tap and the next scan sends it
  full_auto  AI drafts and sends by itself, within a daily cap

Who gets one (fields.py): jobs in your own fields first, best match first, then entry-level jobs open to any graduate,
which take at most OPEN_SHARE of the daily cap. Each gets its own email and its own one-page CV (cv.py). Automatic ones
are written at any hour and go out while the recruiter is at work (9 AM to 6 PM on a working day there), a few per scan.

Safety rails: only postings that list a real recruiter email (from the posting, or found by contacts.py), never jobs from
another profession or limited to women or nationals, one email per company per 30 days, no address that bounced or asked
not to be written to, few to addresses that often turn out dead (UNPROVEN_SHARE), one limit over everything the mailbox
sends (outbound.py), and every send is logged in the outbox.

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
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

from . import ai, availability, bounces, db, fields, notify, outbound, process, usage
from . import cv as cvs, cv_versions
from .company_site import GENERAL, unproven

log = logging.getLogger("radar")
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")
NO_REPLY = re.compile(r"no-?reply|do-?not-?reply|mailer-daemon|notifications?@|alerts?@|noreply|bounce|example\.|"
                      # inboxes that are not for applications (e.g. disability-accommodation or sales mailboxes)
                      r"acc?omm?odat|accessib|disabilit|hr.?help|help.?desk|privacy|legal|compliance|ethics|security|abuse|unsubscribe|fraud|"
                      # help desks for people already applying online, and staff-only HR service inboxes (leave, payroll)
                      r"assistance|candidate.?support|ta.?support|support.?cent|hrsc|leaves?\b|payroll|reception|grievance|"
                      r"^(?:sales\d*|marketing|support|helpdesk|billing|press|media|investors?|ir|webmaster|postmaster|benefits?|"
                      # "mails come from an @ acme.com address": jobs saved before process.emails knew better still hold these
                      r"an|the|from|our|your)@", re.I)
# a local part that starts or ends with _ . - is a scraping fragment (e.g. "_india@" from "careers_india@"), never real
MANGLED = re.compile(r"^[._-]|[._-]@|\.\.|^([^@]+)-\1@")  # also "name-name@", a doubled scrape
MAX_ATTEMPTS = 3
COMPANY_GAP_DAYS = 30
SENDS_PER_SCAN = 45  # nine scans fall into a working day
FOLLOW_UPS_A_DAY = 100  # a quarter of what the mailbox sends: new applications come first
DRAFTS_PER_SCAN = 20  # the free AI plans answer a few a minute; the next scan writes the rest of the day's
WRITERS = 3  # applications written at a time
OPEN_SHARE = 0.2  # at most this part of the daily cap goes to jobs outside your fields that take any graduate
UNPROVEN_SHARE = 0.05  # and this part to careers@ and free mailboxes that only a company's website shows (company_site.unproven): many bounce
MY_FIELDS = ("my_fields", "fresher_pay")  # the rule's name in Settings; fresher_pay is its old name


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
    return bool(EMAIL_RE.match(e)) and not any(p.search(e) for p in (NO_REPLY, MANGLED, process.STUCK_BEFORE, process.PLACEHOLDER)) and e not in blocked()


def recruiter_email(emails):
    """Where to apply: a person or a hiring inbox if the posting names one, else info@ and the like."""
    ok = [e for e in (str(x).strip().strip(".,;:<>()").lower() for x in emails or []) if usable(e)]
    return min(ok, key=lambda e: bool(GENERAL.search(e)), default=None)


def _norm(s):
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def _status(ok, error, now):
    try:
        db.patch("settings?id=eq.1", {"mail_ok": ok, "mail_error": error or None, "mail_checked_at": db.iso(now)})
    except RuntimeError as ex:
        log.warning("Could not save mail status: %s", ex)


UNTIL: float | None = None  # main.py: when this scan has to stop sending so that the next one can start


def _login(now):
    user, pw = creds()

    def connect():
        s = smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=30)
        s.login(user, pw)
        return s
    try:
        box = outbound.Mailbox(connect, UNTIL)
        _status(True, "", now)
        return box, ""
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
def draft(job, profile, cfg=None):
    """(subject, body, CV made for this job or None)"""
    d = cvs.write(job, profile, cfg, with_cv=((cfg or {}).get("apply") or {}).get("cv_mode", "tailored") == "tailored")
    return d["subject"], d["body"], d["cv"]


def _kit(uid, subject, body, cv) -> dict:
    """The application as the job page shows it."""
    return dict({"job_id": uid, "email_subject": subject, "email_body": body}, **({"tailored_cv": cv} if cv else {}))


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
    """Who auto-apply writes to. rule "my_fields": your fields and entry-level jobs open to any graduate, asking for at most
    max_experience_years and, when the posting says what it pays, paying at least min_monthly_inr a month. Otherwise strong
    matches only (min_score). Jobs from another profession, or limited to women or nationals, are out either way."""
    if cfg.get("rule") not in MY_FIELDS:
        return (j.ai_score or 0) >= int(cfg.get("min_score", 80)) and fields.verdict(j)[1] in ("", "not your field")
    if not fields.worth_applying(j):
        return False
    exp = getattr(j, "min_experience", None)
    if exp is not None and exp > float(cfg.get("max_experience_years", 3)):
        return False
    pay = monthly_inr(getattr(j, "salary", "") or "")
    if pay is None:
        return bool(cfg.get("include_unlisted_salary", True))
    return pay >= float(cfg.get("min_monthly_inr", 35000))


def pending(cfg, now, limit=60):
    """Earlier jobs auto-apply would write to (fits) with a recruiter email that nobody has applied to or drafted for yet."""
    from .models import Job
    min_score, max_age = int(cfg.get("min_score", 80)), int(cfg.get("max_age_days", 21))
    mine = cfg.get("rule") in MY_FIELDS
    order = f"&ai_score=gte.{min(fields.MIN_OWN, fields.MIN_OPEN) if mine else min_score}&order=ai_score.desc"
    rows = db.rows(f"jobs?select={JOB_COLS}&status=in.(new,saved)&nationality_restricted=eq.false&emails=neq.{{}}"
                   f"&found_at=gte.{db.iso(now - dt.timedelta(days=max_age))}{order}"
                   f"&limit={1000 if mine else limit}")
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
        if recruiter_email(j.emails) and fits(j, cfg):
            jobs.append(j)
    return jobs


EVENTS: dict = {"drafted": [], "sent": [], "failed": [], "followed": []}  # this run's activity, for the WhatsApp update


def prepare(new_jobs, mode, cfg, profile, now, app_url="", interactive=False, full_cfg=None):
    """Drafts applications for the jobs that fit (this scan's and earlier ones). Returns Telegram messages for review mode."""
    if mode not in ("auto_score", "full_auto"):
        return []
    cap = int(cfg.get("daily_cap", 5))
    day_start = (now + dt.timedelta(hours=4)).replace(hour=0, minute=0, second=0) - dt.timedelta(hours=4)
    try:
        today = db.rows("outbox?select=job_id,to_email,jobs(title,description,flags,ai_score,nationality_restricted)&mode=neq.manual"
                        f"&created_at=gte.{db.iso(day_start)}")
        recent = db.all_rows(f"outbox?select=job_id,to_email,sent_at,error,jobs(company)&state=neq.skipped"
                             f"&created_at=gte.{db.iso(now - dt.timedelta(days=COMPANY_GAP_DAYS))}&order=job_id")
        from_sites = {(r.get("email") or "").lower() for r in db.all_rows("contacts?select=email&source=eq.website&email=not.is.null&order=company_key")}
    except RuntimeError as ex:
        log.warning("Outbox unavailable: %s", ex)
        return []
    cap = min(cap, outbound.allowance(recent, now))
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
    mine = cfg.get("rule") in MY_FIELDS
    kind = {uid: fields.verdict(j)[0] for uid, j in candidates.items()}
    open_room = max(1, round(cap * OPEN_SHARE)) - sum(fields.verdict(SimpleNamespace(**(r.get("jobs") or {})))[0] == "open" for r in today)

    def looked_up(address, posting):  # read off the company's website; the posting's own text doesn't have it
        return address in from_sites and address not in (posting or "").lower()

    def doubtful(address, posting):
        return unproven(address) and looked_up(address, posting)
    doubtful_room, held = max(1, round(cap * UNPROVEN_SHARE)), 0
    doubtful_room -= sum(doubtful((r.get("to_email") or "").lower(), (r.get("jobs") or {}).get("description")) for r in today)

    def rank(j):  # yours first, best first; info@ and the like answer least (0 of the first 16), and an address in the posting beats one that was looked up
        to = recruiter_email(j.emails) or ""
        return kind[j.uid] == "own", fields.priority(j) - (15 if GENERAL.search(to) else 0) - (10 if looked_up(to, j.description) else 0)
    for j in sorted(candidates.values(), key=rank, reverse=True):
        to = recruiter_email(j.emails)
        if not fits(j, cfg) or not to or j.nationality_restricted or \
                any("scam" in f for f in (getattr(j, "flags", None) or [])):
            continue
        key = _norm(j.company)
        if (key and key in seen) or to in mailed:
            continue
        if mine and kind[j.uid] == "open" and open_room <= 0:
            continue
        if doubtful(to, j.description) and doubtful_room <= 0:
            held += 1  # not dropped: it keeps its place for tomorrow
            continue
        if not outbound.takes_mail(to):
            log.info("No mail server for %s: %s left out", to, j.title)
            try:
                bounces.block(to, "its domain can't receive mail", now, source="dns")
            except RuntimeError:
                pass
            continue
        seen.add(key)
        mailed.add(to)
        picks.append((j, to))
        open_room -= kind[j.uid] == "open"
        doubtful_room -= doubtful(to, j.description)
        if len(picks) >= min(room, DRAFTS_PER_SCAN):
            break

    if held:
        log.info("Auto-apply: %d wait for another day, their address is only on a website and may not work", held)
    auto, msgs = mode == "full_auto", []
    for (j, to), made in _drafts(picks, profile, full_cfg or {"apply": cfg}):
        if made is None:
            continue  # not written: no AI was answering any more, so it waits for the next scan
        if isinstance(made, Exception):
            log.warning("Draft failed for %s: %s", j.title, made)
            continue
        subject, body, cv = made
        row = {"job_id": j.uid, "to_email": to, "subject": subject, "body": body,
               "state": "approved" if auto else "draft", "mode": "auto" if auto else "review"}
        if auto:
            row["approved_at"] = db.iso(now)
        try:
            db.post("outbox?on_conflict=job_id", row, "return=minimal,resolution=ignore-duplicates")
            db.post("apply_kits?on_conflict=job_id", _kit(j.uid, subject, body, cv), "return=minimal,resolution=merge-duplicates")
        except RuntimeError as ex:
            log.warning("Could not save draft: %s", ex)
            continue
        log.info("Auto-apply: %s %s → %s (%s, %s%%, %s CV)", "queued" if auto else "drafted", j.title, to, kind[j.uid] or "match", j.ai_score,
                 "own" if cv else "uploaded")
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


def _drafts(picks, profile, cfg):
    """((job, address), its application or the error) in order, written a few at a time. After two failures in a row no AI is
    answering any more: the rest is None and waits for the next scan. When every AI's free quota of the day is used up, or what the AI
    wrote had nothing in it that your CV shows, the application is put together from your own CV lines instead."""
    stop, failed = threading.Event(), []

    def one(pick):
        if not ai.enabled():
            return ready(pick[0])
        if stop.is_set():
            return None
        try:
            made = draft(pick[0], profile, cfg)
        except ValueError as ex:
            log.info("The AI's text for %s can't be used (%s): written from your own CV lines", pick[0].title, ex)
            return ready(pick[0])
        except RuntimeError as ex:
            if not ai.enabled():
                return ready(pick[0])
            failed.append(1)
            if len(failed) >= 2:
                stop.set()
            return ex
        failed.clear()
        return made

    def ready(job):
        try:
            d = cvs.without_ai(job, profile, cfg, cv_versions.pick(job, profile))
            return d["subject"], d["body"], d["cv"]
        except (RuntimeError, ValueError) as ex:
            return ex
    with ThreadPoolExecutor(WRITERS) as pool:
        yield from zip(picks, pool.map(one, picks))


def prepare_requested(profile, now, cfg=None) -> int:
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
        j.uid, j.country = r["id"], r.get("country") or ""
        to = recruiter_email(j.emails)
        if not to:
            db.patch(f"apply_requests?job_id=eq.{j.uid}", {"done_at": db.iso(now), "note": "no usable HR email"})
            EVENTS["failed"].append({"id": j.uid, "title": j.title, "company": j.company,
                                     "why": "no usable HR email in the posting: apply on the job site"})
            continue
        try:
            subject, body, cv = draft(j, profile, cfg)
        except (RuntimeError, ValueError) as ex:
            log.warning("Requested application: draft failed for %s (%s); retrying next scan", j.title, ex)
            break
        try:
            db.post("outbox?on_conflict=job_id", {"job_id": j.uid, "to_email": to, "subject": subject, "body": body,
                                                  "state": "approved", "mode": "manual", "approved_at": db.iso(now)},
                    "return=minimal,resolution=merge-duplicates")
            db.post("apply_kits?on_conflict=job_id", _kit(j.uid, subject, body, cv), "return=minimal,resolution=merge-duplicates")
            db.patch(f"apply_requests?job_id=eq.{j.uid}", {"done_at": db.iso(now), "note": "queued"})
            queued += 1
            log.info("Requested application queued: %s → %s", j.title, to)
        except RuntimeError as ex:
            log.warning("Could not queue requested application: %s", ex)
    return queued


FOLLOW_UP_AFTER = 6   # days after sending with no reply
FOLLOW_UP_UNTIL = 16  # later than that it only reminds them of an old posting
FOLLOW_UP_MAX = 12    # per scan, the best jobs first


def _saved(r: dict, fields_: dict) -> bool:
    """Saved right after each mail, and tried for a minute: a mail that isn't marked as sent would go out again next hour."""
    for wait in (2, 8, 20, 30, 0):
        try:
            db.patch(f"outbox?job_id=eq.{r['job_id']}", fields_)
            return True
        except RuntimeError as ex:
            log.warning("Sent, but not saved yet: %s", str(ex)[:120])
            time.sleep(wait)
    return False


def send_followups(now, profile) -> int:
    """One polite follow-up per application, threaded under the original email, if nobody replied within a week.
    Only during Indian working hours (09:30–18:30)."""
    ist = now + dt.timedelta(hours=5, minutes=30)
    if not 9 <= ist.hour < 18 or ist.isoweekday() == 7 or not enabled():
        return 0
    most = min(FOLLOW_UP_MAX, outbound.room(now), FOLLOW_UPS_A_DAY - outbound.used(now)["followups"])
    if most <= 0:
        return 0
    try:
        rows = db.all_rows("outbox?select=job_id,to_email,subject,sent_at,message_id,"
                           "jobs(title,company,status,country,description,flags,ai_score,nationality_restricted)"
                           "&state=eq.sent&replied_at=is.null&followup_at=is.null"
                           f"&sent_at=lte.{db.iso(now - dt.timedelta(days=FOLLOW_UP_AFTER))}"
                           f"&sent_at=gte.{db.iso(now - dt.timedelta(days=FOLLOW_UP_UNTIL))}&order=job_id")
    except RuntimeError as ex:
        log.warning("Follow-ups unavailable: %s", ex)
        return 0
    rows = [r for r in rows if (r.get("jobs") or {}).get("status") not in ("rejected", "interview", "offer", "hidden")]
    # not to an address that bounced or isn't for applications, nor about a job that isn't yours; the best of the others first
    rows = [r for r in rows if usable(r.get("to_email")) and fields.verdict(SimpleNamespace(**(r.get("jobs") or {})))[0]]
    rows.sort(key=lambda r: fields.priority(SimpleNamespace(**(r.get("jobs") or {}))) - (30 if GENERAL.search(r["to_email"]) else 0), reverse=True)
    rows = rows[:most]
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
            role = cvs.role_name(job) or job.get("title") or "the role"
            msg.set_content(
                f"Dear Hiring Team,\n\nI hope you are doing well. I am following up on my application for the {role} position"
                f"{' at ' + job['company'] if job.get('company') else ''}, which I sent on {when}. I remain very interested "
                f"in the role and would be glad to share any further information or join a short call at your convenience.\n\n"
                f"If the position is already filled, a short reply is enough and I will not write about it again.\n\n"
                f"Thank you for your time and consideration.\n\nBest regards,\n{name}{chr(10) + phone if phone else ''}")
            try:
                smtp.send_message(msg)
            except outbound.Enough:
                break
            except (smtplib.SMTPException, OSError) as ex:
                if outbound.why_enough(ex):
                    outbound.rest(outbound.why_enough(ex), now)
                    break
                log.warning("Follow-up to %s failed: %s", r["to_email"], type(ex).__name__)
                db.patch(f"outbox?job_id=eq.{r['job_id']}", {"followup_at": db.iso(now)})  # don't retry a bad address
                continue
            usage.hit("gmail_send", 1)
            if not _saved(r, {"followup_at": db.iso(now)}):
                break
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
def _late_cv(job_id, prof, cfg):
    """The CV for an application whose email was written on the website. When the AI can't write it now: your version for that
    kind of role."""
    job = None
    try:
        job = (db.rows(f"jobs?id=eq.{job_id}&select=title,company,location,country,description") or [None])[0]
        cv = cvs.write(SimpleNamespace(**job), prof, {"apply": cfg or {}})["cv"] if job else None
        if cv:
            db.post("apply_kits?on_conflict=job_id", {"job_id": job_id, "tailored_cv": cv}, "return=minimal,resolution=merge-duplicates")
        return cv
    except (RuntimeError, ValueError) as ex:
        log.info("No CV made for job %s: %s", job_id, str(ex)[:120])
    try:
        return cv_versions.pick(SimpleNamespace(**job), prof) if job else None
    except Exception as ex:  # noqa: BLE001 - the uploaded CV goes instead
        log.warning("No role version for job %s: %s", job_id, type(ex).__name__)
        return None


def due(queue: list[dict], now) -> list[dict]:
    """What goes out in this scan: everything you sent yourself, and automatic applications whose recruiter is at work,
    a third of those waiting each time (at least 8), so they don't leave in one burst."""
    auto = [r for r in queue if r.get("mode") == "auto"]
    open_now = [r for r in auto if availability.office_open(now, (r.get("jobs") or {}).get("country") or "India")]
    take = open_now[:min(SENDS_PER_SCAN, max(8, -(-len(auto) // 3)))]
    if len(take) < len(auto):
        log.info("Applications waiting for office hours or the next scan: %d", len(auto) - len(take))
    return [r for r in queue if r.get("mode") != "auto"][:SENDS_PER_SCAN] + take


def _still_yours(queue: list[dict], cfg: dict) -> list[dict]:
    """The queue without automatic applications to jobs you don't want any more: your fields can change while they wait."""
    if cfg.get("rule") not in MY_FIELDS:
        return queue
    keep = []
    for r in queue:
        kind, why = fields.verdict(SimpleNamespace(**(r.get("jobs") or {})))
        if r.get("mode") != "auto" or kind:
            keep.append(r)
            continue
        db.patch(f"outbox?job_id=eq.{r['job_id']}", {"state": "skipped", "error": f"Not sent: {why}"})
        log.info("Not sent, %s: %s", why, (r.get("jobs") or {}).get("title"))
    return keep


def deliver(now, cfg=None):
    """Sends the approved emails in the outbox that are due. Returns (Telegram messages, warning or '')."""
    tailored = (cfg or {}).get("cv_mode", "tailored") == "tailored"
    try:
        rows = db.rows("outbox?select=job_id,to_email,subject,body,mode,attempts,"
                       "jobs(title,company,status,country,description,flags,ai_score,nationality_restricted)"
                       "&state=eq.approved&order=approved_at.asc&limit=600")
        queue = due(_still_yours(rows, cfg or {}), now)
    except RuntimeError as ex:
        log.warning("Outbox unavailable: %s", ex)
        return [], ""
    for r in [r for r in queue if not usable(r.get("to_email"))]:
        queue.remove(r)
        why = "This address bounced before or isn't for applications"
        db.patch(f"outbox?job_id=eq.{r['job_id']}", {"state": "failed", "error": why})
        log.info("Skipped application to %s: %s", r.get("to_email"), why)
    if queue and enabled():
        queue = queue[: outbound.room(now)]
    if not queue:
        return [], ""
    if not enabled():
        return [], (f"{len(queue)} application(s) are waiting to send, but Gmail isn't connected. "
                    "Add GMAIL_USER and GMAIL_APP_PASSWORD in GitHub secrets.")
    smtp, err = _login(now)
    if not smtp:
        return [], f"{len(queue)} application(s) are waiting: {err}"

    user, _ = creds()
    prof = (db.rows("profile?id=eq.1&select=*") or [{}])[0]
    cv = db.download("cv", prof["cv_path"]) if prof.get("cv_path") else None
    made = {}
    if tailored:
        try:
            made = {k["job_id"]: k.get("tailored_cv") for k in db.rows(
                f"apply_kits?select=job_id,tailored_cv&job_id=in.({','.join(r['job_id'] for r in queue)})")}
        except RuntimeError as ex:
            log.warning("Tailored CVs unavailable, sending the uploaded one: %s", ex)
    sent, failed, warning = [], [], ""

    def give_up(r, job, why, tries):
        db.patch(f"outbox?job_id=eq.{r['job_id']}", {"attempts": tries, "error": why, "state": "failed"})
        failed.append((job, r["to_email"], why, True))
        EVENTS["failed"].append({"id": r["job_id"], "title": job.get("title", ""), "company": job.get("company", ""), "why": why})
        notify.add("system", "send_failed", f"Couldn't send your application to {job.get('company') or r['to_email']}",
                   why, f"/jobs/{r['job_id']}?tab=email", "high")
    try:
        for r in queue:
            job = r.get("jobs") or {}
            r["to_email"] = process.unglue(r["to_email"])
            if not outbound.takes_mail(r["to_email"]):  # it would only bounce, and bounces cost the mailbox its good name
                give_up(r, job, "This address can't receive mail: its domain doesn't exist or has no mail server", r.get("attempts") or 0)
                continue
            msg = EmailMessage()
            msg["From"] = formataddr((prof.get("full_name") or "", user))
            msg["To"] = r["to_email"]
            msg["Subject"] = r["subject"]
            msg["Message-ID"] = make_msgid(domain=user.split("@")[-1])
            msg.set_content(r["body"])
            own = made.get(r["job_id"]) or (_late_cv(r["job_id"], prof, cfg) if tailored else None)
            pdf = cvs.tailored_pdf(own)  # the CV made for this job; the uploaded one when there is none
            if pdf:
                who = re.sub(r"[^A-Za-z0-9]+", "_", prof.get("full_name") or "CV").strip("_")
                co = re.sub(r"[^A-Za-z0-9]+", "_", job.get("company") or "").strip("_")[:30]
                msg.add_attachment(pdf, maintype="application", subtype="pdf", filename=f"{who}_CV{'_' + co if co else ''}.pdf")
            elif cv:
                msg.add_attachment(cv, maintype="application", subtype="pdf", filename=prof.get("cv_file_name") or "CV.pdf")
            try:
                smtp.send_message(msg)
            except outbound.Enough as ex:
                log.info("Sending stops here: %s", ex)
                break
            except (smtplib.SMTPException, OSError) as ex:
                if outbound.why_enough(ex):  # about the mailbox, not about this address: it keeps its turn
                    warning = outbound.rest(outbound.why_enough(ex), now)
                    break
                tries = (r.get("attempts") or 0) + 1
                permanent = isinstance(ex, smtplib.SMTPRecipientsRefused)  # bad address: retrying won't help
                why = "Gmail says this address doesn't accept mail" if permanent else f"{type(ex).__name__}: {str(ex)[:160]}"
                if permanent or tries >= MAX_ATTEMPTS:
                    give_up(r, job, why, tries)
                else:
                    db.patch(f"outbox?job_id=eq.{r['job_id']}", {"attempts": tries, "error": why, "state": "approved"})
                    failed.append((job, r["to_email"], why, False))
                usage.hit("gmail_send", error=True)
                continue
            usage.hit("gmail_send", 1)
            if not _saved(r, {"state": "sent", "sent_at": db.iso(now), "error": None, "attempts": (r.get("attempts") or 0) + 1, "message_id": msg["Message-ID"]}):
                warning = "The database didn't save that a mail went out, so no more are sent in this scan"
                break
            if job.get("status") in ("new", "saved"):
                try:
                    db.patch(f"jobs?id=eq.{r['job_id']}", {"status": "applied"})
                except RuntimeError as ex:
                    log.warning("The job's status wasn't saved: %s", str(ex)[:120])
            sent.append((job, r["to_email"], r.get("mode"), bool(pdf or cv)))
            EVENTS["sent"].append({"id": r["job_id"], "title": job.get("title", ""), "company": job.get("company", ""),
                                   "to": r["to_email"], "cv": bool(pdf or cv)})
            notify.add("applications", "auto_sent", f"Application sent to {job.get('company') or r['to_email']}",
                       f"{job.get('title', '')} → {r['to_email']}{' with a CV made for this job' if pdf else ' with your CV' if cv else ''}.", f"/jobs/{r['job_id']}")
            log.info("Sent application: %s → %s (%s)", job.get("title"), r["to_email"], "own CV" if pdf else "uploaded CV" if cv else "no CV")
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
    if sent and not all(x[3] for x in sent):
        msgs.append("ℹ️ No CV was attached because none is uploaded. Add it on the Profile page.")
    return msgs, warning


def preview(cfg, profile, now, n=3):
    """Prints new scores for 20 recent jobs and the next n applications, CV included, without sending or saving anything
    (python main.py --mode test-apply)."""
    from .models import Job
    recent = []
    for r in db.rows(f"jobs?select={JOB_COLS}&status=eq.new&found_at=gte.{db.iso(now - dt.timedelta(days=3))}&order=found_at.desc&limit=20"):
        j = Job(title=r["title"], company=r.get("company") or "", location=r.get("location") or "", description=r.get("description") or "")
        j.was = r.get("ai_score")
        recent.append(j)
    t0 = time.monotonic()
    ai.score(recent, profile, limit=20)
    log.info("Scored %d jobs in %.0fs with %s", len(recent), time.monotonic() - t0, ai.LAST.get("model"))
    for j in recent:
        log.info("SCORE %s -> %s %s %s | %s | %s", j.was, j.ai_score, fields.verdict(j)[0] or "-", j.flags or "", j.title[:60], j.ai_reason[:110])

    acfg = cfg.get("apply") or {}
    jobs = pending(acfg, now)
    kinds = [fields.verdict(j)[0] for j in jobs]
    log.info("Waiting: %d in your fields, %d open to any graduate, at %d companies", kinds.count("own"), kinds.count("open"),
             len({_norm(j.company) or j.uid for j in jobs}))
    best = sorted(jobs, key=lambda j: (fields.verdict(j)[0] == "own", j.ai_score or 0), reverse=True)
    for j in best[:40]:
        log.info("  %s %s%% %s | %s | %s", fields.verdict(j)[0], j.ai_score, j.title[:70], j.company[:40], recruiter_email(j.emails))
    for j in best[:n]:
        t0 = time.monotonic()
        try:
            subject, body, cv = draft(j, profile, cfg)
        except (RuntimeError, ValueError) as ex:
            log.warning("Draft failed for %s: %s", j.title, ex)
            continue
        pdf = cvs.tailored_pdf(cv)
        log.info("APPLICATION %s | %s | %s (%.0fs, %s, PDF %s bytes)\n%s\n\n%s\n\nCV-JSON %s", j.title, j.company, j.location, time.monotonic() - t0,
                 ai.LAST.get("model"), len(pdf) if pdf else 0, subject, body, json.dumps(cv, ensure_ascii=False))
