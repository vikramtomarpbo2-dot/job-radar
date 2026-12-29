"""Reads bounce emails ("Delivery Status Notification", "Undeliverable") in your Gmail inbox and blocklists the
addresses that rejected an application, so the app never writes to them again (no retries, no follow-ups).

Only addresses the app actually emailed (in the outbox) are blocklisted, so a stray bounce can't block anyone else. And
only a real bounce counts (proven): anyone can write a mail that looks like one, to stop you from reaching a recruiter.
Read-only on Gmail: nothing is marked as read or moved.
"""
import datetime as dt
import email
import imaplib
import logging
import re

from . import db, mail_auth

log = logging.getLogger("radar")
_MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
ADDR = r"([A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})"
PATTERNS = [re.compile(p, re.I) for p in (
    rf"wasn.t delivered to\s+{ADDR}",
    rf"message to\s+{ADDR}\s+(?:has been blocked|couldn.t be delivered)",
    rf"failed to these recipients or groups:\s*{ADDR}",
    rf"Final-Recipient:\s*rfc822;\s*{ADDR}",
    rf"Original-Recipient:\s*rfc822;\s*{ADDR}",
    rf"<{ADDR}>[:\s]+(?:recipient address rejected|user unknown|mailbox unavailable|does not exist)",
)]


def _since(d: dt.date) -> str:
    return f"{d.day:02d}-{_MONTHS[d.month - 1]}-{d.year}"


_DELAYED = re.compile(r"^Action:\s*delayed\b", re.I | re.M)
_FAILED = re.compile(r"^Action:\s*failed\b", re.I | re.M)


def failed_recipients(msg) -> set:
    """Addresses a bounce message says could not be reached. None for "Delivery incomplete": Gmail still tries that one for
    three days and writes again if it gives up."""
    found = set()
    for h in msg.get_all("X-Failed-Recipients") or []:
        found.update(a.lower() for a in re.findall(ADDR, h))
    texts = []
    for part in msg.walk():
        ctype = part.get_content_type()
        if ctype in ("text/plain", "message/delivery-status", "text/html"):
            payload = part.get_payload(decode=True)
            if payload is None and ctype == "message/delivery-status":  # parsed as sub-messages by the email package
                payload = "\n".join(str(p) for p in (part.get_payload() or [])).encode()
            if payload:
                texts.append(payload.decode(part.get_content_charset() or "utf-8", errors="replace")[:20000])
    text = re.sub(r"<[^>]+>", " ", "\n".join(texts))
    if _DELAYED.search(text) and not _FAILED.search(text):
        return set()
    for p in PATTERNS:
        found.update(m.lower().strip(".") for m in p.findall(text))
    return found


def proven(raw: bytes, addr: str, ids: set) -> bool:
    """This bounce is real: Gmail itself wrote it, the address's own mail server did, or it quotes the Message-ID of your
    mail to that address, which only the servers that carried it know."""
    msg = email.message_from_bytes(raw)
    who = mail_auth.senders(msg)
    if len(who) == 1 and re.match(r"(?:mailer-daemon|postmaster)@", who[0], re.I) and mail_auth.verified(msg):
        d = mail_auth.domain(who[0])
        if d in ("google.com", "googlemail.com") or (d not in mail_auth.FREE and mail_auth.aligned(d, mail_auth.domain(addr))):
            return True
    return any(i.encode() in raw for i in ids)


def blocklist() -> set:
    try:
        return {r["email"].lower() for r in db.all_rows("email_blocklist?select=email&order=email")}
    except RuntimeError as ex:
        log.warning("Blocklist unavailable: %s", ex)
        return set()


def block(addr: str, reason: str, now: dt.datetime, source: str = "bounce") -> None:
    db.post("email_blocklist?on_conflict=email", {"email": addr.lower(), "reason": reason[:300], "source": source,
                                                 "created_at": db.iso(now)}, "return=minimal,resolution=ignore-duplicates")
    # the application didn't arrive: mark it failed so it gets no follow-up and shows as not sent in the app
    db.patch(f"outbox?to_email=eq.{db.lit(addr.lower())}&state=in.(sent,approved,draft)",
             {"state": "failed", "error": f"Bounced: {reason}"[:300]})


def leave_alone(addr: str, now: dt.datetime) -> None:
    """Somebody asked not to be written to: no application and no follow-up goes to this address again."""
    db.post("email_blocklist?on_conflict=email", {"email": addr.lower(), "reason": "asked not to be written to", "source": "opt_out",
                                                 "created_at": db.iso(now)}, "return=minimal,resolution=ignore-duplicates")
    db.patch(f"outbox?to_email=eq.{addr.lower()}&state=in.(approved,draft)", {"state": "skipped", "error": "They asked not to be written to"})


def check(now: dt.datetime, days: int = 30) -> list:
    """Blocklists every outbox address that bounced in the last `days`. Returns the newly blocked addresses."""
    from .mailer import creds
    user, pw = creds()
    if not (user and pw):
        return []
    try:
        sent = {}  # address -> the Message-IDs of your mails to it
        for r in db.all_rows(f"outbox?select=to_email,message_id&created_at=gte.{db.iso(now - dt.timedelta(days=days + 30))}&order=job_id"):
            sent.setdefault((r.get("to_email") or "").lower(), set()).update({r["message_id"].strip()} if r.get("message_id") else ())
    except RuntimeError as ex:
        log.warning("Bounce check unavailable: %s", ex)
        return []
    known = blocklist()
    new = []
    try:
        imap = imaplib.IMAP4_SSL("imap.gmail.com")
        imap.login(user, pw)
    except (imaplib.IMAP4.error, OSError) as ex:
        log.warning("Bounce check: Gmail login failed (%s)", ex)
        return []
    try:
        if imap.select("INBOX", readonly=True)[0] != "OK":
            return []
        since = _since((now - dt.timedelta(days=days)).date())
        nums = set()
        for sender in ("mailer-daemon", "postmaster"):
            typ, data = imap.search(None, "FROM", f'"{sender}"', "SINCE", since)
            if typ == "OK" and data and data[0]:
                nums.update(data[0].split())
        for n in sorted(nums, key=int)[-400:]:
            typ, msg_data = imap.fetch(n, "(BODY.PEEK[])")
            if typ != "OK" or not msg_data or not isinstance(msg_data[0], tuple):
                continue
            msg = email.message_from_bytes(msg_data[0][1])
            blocked = "blocked" in (msg.get("Subject", "") + str(msg.get_payload(0) if msg.is_multipart() else "")).lower()
            for addr in failed_recipients(msg):
                if addr in known or addr not in sent or not proven(msg_data[0][1], addr, sent[addr]):
                    continue
                reason = "message blocked by the receiving server" if blocked else "address not found"
                try:
                    block(addr, reason, now)
                except RuntimeError as ex:
                    log.warning("Bounce check: could not save %s: %s", addr, ex)
                    continue
                known.add(addr)
                new.append(addr)
    except (imaplib.IMAP4.error, OSError) as ex:
        log.warning("Bounce check: IMAP error (%s)", ex)
    finally:
        try:
            imap.logout()
        except Exception:
            pass
    if new:
        log.info("Bounced addresses blocklisted: %s", ", ".join(new))
    return new
