"""Finds recruiter replies to applications sent from your Gmail and turns them into notifications.

For every application sent in the last 60 days without a known reply, searches the Gmail inbox (read-only, nothing
is marked as read) for a message from that address after the send date. A reply that mentions an interview, call
or meeting is flagged as a likely interview invitation.
"""
import datetime as dt
import email
import imaplib
import logging
import re
from email.header import decode_header, make_header

from . import db, notify

log = logging.getLogger("radar")
_MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
INTERVIEW = re.compile(r"\binterview|schedule (?:a|your) call|available for a (?:call|chat)|meet (?:you|with)|"
                       r"next round|assessment|shortlisted\b", re.I)
REJECT = re.compile(r"unfortunately|not (?:be )?moving forward|other candidates|position has been filled|regret to", re.I)


def _since(iso: str) -> str:
    d = dt.date.fromisoformat(iso[:10])
    return f"{d.day:02d}-{_MONTHS[d.month - 1]}-{d.year}"


def _text(msg) -> str:
    for part in msg.walk():
        if part.get_content_type() == "text/plain":
            payload = part.get_payload(decode=True)
            if payload:
                return payload.decode(part.get_content_charset() or "utf-8", errors="replace")[:4000]
    return ""


def check(now: dt.datetime, app_url: str = "") -> int:
    from .mailer import creds
    user, pw = creds()
    if not (user and pw):
        return 0
    try:
        rows = db.rows("outbox?select=job_id,to_email,sent_at,jobs(title,company,status)&state=eq.sent&replied_at=is.null"
                       f"&sent_at=gte.{db.iso(now - dt.timedelta(days=60))}&order=sent_at.desc&limit=40")
    except RuntimeError as ex:
        log.warning("Reply check unavailable: %s", ex)
        return 0
    if not rows:
        return 0
    found = 0
    try:
        imap = imaplib.IMAP4_SSL("imap.gmail.com")
        imap.login(user, pw)
    except (imaplib.IMAP4.error, OSError) as ex:
        log.warning("Reply check: Gmail login failed (%s)", ex)
        return 0
    try:
        if imap.select("INBOX", readonly=True)[0] != "OK":
            return 0
        for r in rows:
            addr = (r.get("to_email") or "").strip()
            if not addr or not r.get("sent_at") or '"' in addr:
                continue
            typ, data = imap.search(None, "FROM", f'"{addr}"', "SINCE", _since(r["sent_at"]))
            nums = data[0].split() if typ == "OK" and data and data[0] else []
            if not nums:
                continue
            typ, msg_data = imap.fetch(nums[-1], "(RFC822)")
            if typ != "OK" or not msg_data or not msg_data[0]:
                continue
            msg = email.message_from_bytes(msg_data[0][1])
            subject = str(make_header(decode_header(msg.get("Subject", ""))))[:200]
            text = f"{subject}\n{_text(msg)}"
            job = r.get("jobs") or {}
            who = job.get("company") or addr
            href = f"/jobs/{r['job_id']}"
            if REJECT.search(text):
                notify.add("applications", "reply", f"{who} replied: not moving forward", f"{job.get('title', '')} · “{subject}”", href)
            elif INTERVIEW.search(text):
                notify.add("interviews", "interview", f"Interview invitation from {who}?", f"{job.get('title', '')} · “{subject}”. Open Gmail to reply.", href, "high")
            else:
                notify.add("applications", "reply", f"{who} replied to your application", f"{job.get('title', '')} · “{subject}”", href, "high")
            try:
                db.patch(f"outbox?job_id=eq.{r['job_id']}", {"replied_at": db.iso(now), "reply_subject": subject})
            except RuntimeError as ex:
                log.warning("Reply check: could not save: %s", ex)
            found += 1
    except (imaplib.IMAP4.error, OSError) as ex:
        log.warning("Reply check: IMAP error (%s)", ex)
    finally:
        try:
            imap.logout()
        except Exception:
            pass
    if found:
        log.info("Recruiter replies found: %d", found)
    return found
