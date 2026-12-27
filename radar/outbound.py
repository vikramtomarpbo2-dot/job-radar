"""What your mailbox may send: one limit over applications, follow-ups and answers, a pause between two mails, and a stop
when Gmail or the recruiters' servers say it is enough.

Gmail blocks a free mailbox for a day once it has written to 500 addresses in 24 hours, and long before that when many of its
mails bounce. A_DAY stays below, so the mails you write yourself still go out. Growth is slow (mailer.ramp), and it stops or
goes back when mails bounce.
"""
import datetime as dt
import logging
import random
import re
import smtplib
import time

import requests

from . import db, usage

log = logging.getLogger("radar")
A_DAY = 400          # everything this mailbox sends in 24 hours
PAUSE = (8, 20)      # seconds between two mails: a person doesn't send forty in a minute
REST = {"limit": 24, "slow": 3}  # hours without sending after Gmail said so
FIRST_DAY, MORE_A_DAY = 100, 50  # see allowance()
_LIMIT = re.compile(r"5\.4\.5|sending limit|limit exceeded|quota", re.I)
_SLOW = re.compile(r"4\.7\.\d|unusual rate|rate limit|too many|try again later|temporar", re.I)
_dns: dict = {}


class Enough(smtplib.SMTPException):
    """Gmail wants a break. Whatever is still waiting keeps its turn; it isn't the recipient's fault."""


def why_enough(ex: Exception) -> str:
    """'limit' (the day's quota is used up), 'slow' (too fast), or '' when the error is about this one mail."""
    code = getattr(ex, "smtp_code", None)
    text = str(getattr(ex, "smtp_error", b"") or ex)
    if isinstance(ex, smtplib.SMTPRecipientsRefused):
        answers = list((ex.recipients or {}).values())
        code = answers[0][0] if answers else None
        text = " ".join(str(a[1]) for a in answers)
    if _LIMIT.search(text):
        return "limit"
    if code in (421, 450, 451, 452, 454) or (code and 400 <= int(code) < 500) or (code and _SLOW.search(text)):
        return "slow"
    return ""


class Mailbox:
    """The Gmail connection of one scan. Same calls as smtplib, with a pause between mails, and it reconnects once."""

    def __init__(self, connect, until: float | None = None):
        self.connect, self.smtp, self.sent, self.until = connect, connect(), 0, until

    def send_message(self, msg) -> None:
        if self.until is not None and time.monotonic() > self.until:
            raise Enough("this scan has no time left; the next one goes on")
        if self.sent:
            time.sleep(random.uniform(*PAUSE))
        try:
            self.smtp.send_message(msg)
        except smtplib.SMTPServerDisconnected:  # closed while we were waiting: once more on a new connection
            self.smtp = self.connect()
            self.smtp.send_message(msg)
        self.sent += 1

    def quit(self) -> None:
        self.smtp.quit()


def used(now: dt.datetime) -> dict:
    """What left the mailbox in the last 24 hours: {"applications", "followups", "answers"}."""
    since = db.iso(now - dt.timedelta(hours=24))
    out = {}
    for name, query in (("applications", f"outbox?select=job_id&sent_at=gte.{since}&order=job_id"),
                        ("followups", f"outbox?select=job_id&followup_at=gte.{since}&state=eq.sent&order=job_id"),
                        ("answers", f"replies?select=id&answered_at=gte.{since}&order=id")):
        try:
            out[name] = len(db.all_rows(query))
        except RuntimeError as ex:
            log.warning("Mail count unavailable (%s): %s", name, str(ex)[:100])
            out[name] = 0
    return out


def room(now: dt.datetime) -> int:
    """How many mails may still go out now. 0 while Gmail wants a break."""
    try:
        s = (db.rows("settings?id=eq.1&select=mail_paused_until") or [{}])[0]
    except RuntimeError:  # the column comes with the website's next deployment
        s = {}
    n = used(now)
    left = max(0, A_DAY - sum(n.values()))
    usage.quota("gmail_send", left, A_DAY, "emails/24 h")
    if (s.get("mail_paused_until") or "")[:19] > now.isoformat()[:19]:
        log.info("Mails wait until %s UTC: Gmail asked for a break", s["mail_paused_until"][:16])
        return 0
    log.info("Mailbox: %d applications, %d follow-ups and %d answers in 24 hours, %d of %d left", n["applications"], n["followups"], n["answers"], left, A_DAY)
    return left


def rest(why: str, now: dt.datetime) -> str:
    """Remembers the break Gmail asked for. -> one line for the alert."""
    until = now + dt.timedelta(hours=REST[why])
    text = ("Gmail's daily limit is reached" if why == "limit" else "Gmail asked to slow down") + f"; the rest goes out after {until + dt.timedelta(hours=4):%d %b %H:%M} Oman time."
    try:
        db.patch("settings?id=eq.1", {"mail_paused_until": db.iso(until)})
    except RuntimeError as ex:
        log.warning("Could not save the break: %s", str(ex)[:120])
    log.warning(text)
    return text


def allowance(recent: list[dict], now: dt.datetime) -> int:
    """How many automatic applications today at most, whatever the daily cap: 100 to start with, then 50 more than your best of
    the last five days. A mailbox that suddenly sends far more than usual is taken for spam. When more than 6% of the last
    three days' mails bounced it doesn't grow, and above 10% it goes back to 50 until the addresses are better."""
    today, days, sent, bounced = (now + dt.timedelta(hours=4)).date(), {}, 0, 0
    for r in recent:
        if not r.get("sent_at"):
            continue
        d = (dt.datetime.fromisoformat(r["sent_at"][:19]) + dt.timedelta(hours=4)).date()
        if 1 <= (today - d).days <= 5:
            days[d] = days.get(d, 0) + 1
        if 0 <= (today - d).days <= 3:
            sent += 1
            bounced += str(r.get("error") or "").startswith("Bounced")
    best = max(days.values(), default=0)
    if sent >= 40 and bounced > 0.10 * sent:
        log.warning("%d of the last %d mails bounced: at most %d applications today", bounced, sent, FIRST_DAY // 2)
        return FIRST_DAY // 2
    if sent >= 40 and bounced > 0.06 * sent:
        log.info("%d of the last %d mails bounced: no more than on the best day so far", bounced, sent)
        return max(FIRST_DAY, best)
    return max(FIRST_DAY, best + MORE_A_DAY)


def takes_mail(address: str) -> bool:
    """False when DNS says that nothing can arrive at this address's domain: it doesn't exist, or has no mail server. A typo in a
    posting would only bounce. True when DNS can't be asked."""
    domain = address.rsplit("@", 1)[-1].strip().lower()
    if domain in _dns:
        return _dns[domain]
    ok = True
    try:
        def ask(kind):
            return requests.get("https://dns.google/resolve", params={"name": domain, "type": kind}, timeout=8).json()
        mx = ask("MX")
        if mx.get("Status") == 3:  # no such domain
            ok = False
        elif mx.get("Status") == 0:
            hosts = [str(a.get("data", "")).split()[-1] for a in mx.get("Answer") or [] if a.get("type") == 15 and a.get("data")]
            ok = any(h not in (".", "") for h in hosts) if hosts else any(a.get("type") == 1 for a in ask("A").get("Answer") or [])
    except (requests.RequestException, ValueError, AttributeError, IndexError):
        return True  # not remembered: maybe it answers next time
    _dns[domain] = ok
    return ok
