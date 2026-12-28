"""WhatsApp job alerts a few times a day, sent by WAHA (free, self-hosted) or WATI (wati.io).

WAHA (used first when set): your own WAHA server (WhatsApp HTTP API, https://waha.devlike.pro) linked to a spare
WhatsApp number, sending plain text to yours. Unofficial (it drives WhatsApp Web), so use a spare SIM, not your main one.
  WAHA_URL            the server, e.g. http://10.0.1.23:3000 (on AWS: SSM /seekers-rest/waha-url, see infra/aws/waha/)
  WAHA_API_KEY        the server's API key (SSM /seekers-rest/waha-key)
  WAHA_SESSION        WAHA session name (default "default")
  WAHA_PHONE          who gets the alerts, country code + number, digits only (falls back to WATI_PHONE, WHATSAPP_PHONE)

WATI: official WhatsApp Business API; needs a verified business and an approved template. GitHub secrets
(copied to AWS by .github/workflows/aws-setup.yml):
  WATI_API_ENDPOINT   the "API Endpoint" from WATI → API Docs, e.g. https://live-mt-server.wati.io/123456
  WATI_ACCESS_TOKEN   the "Access Token" from the same page (with or without the leading "Bearer ")
  WATI_TEMPLATE       name of your approved WATI template (default job_alert)
  WATI_TEMPLATE_PARAM name of the template's one variable (default 1, i.e. the template body holds {{1}})
  WATI_PHONE          your WhatsApp number, country code + number, digits only (falls back to WHATSAPP_PHONE)

Both:
  WATI_SLOTS          local hours to send at (WATI default 8,10,12,16,20; WAHA default every hour 8 AM to 11 PM)
  WATI_UTC_OFFSET     hours ahead of UTC for those slots (default 4, Oman)
  WATI_MONTHLY_CAP    most messages a month (WATI default 300: the slots plus recruiter replies, never over 950; WAHA: no cap unless set)
  WATI_SEND_EMPTY     1 = still send a short "no new jobs" note in a slot with nothing new (WATI default 1, WAHA 0)

While either is on, it is the only WhatsApp sender: every other WhatsApp message the scanner would send is held back,
and each slot sends ONE message summarising the jobs found since the previous slot (flattened to one line for a WATI
template, which can't hold line breaks). Recruiter replies don't wait for a slot: alert() sends one message in the scan that
finds them. Sends are counted in the api_usage table (source "wati") straight away,
which is how a slot is never sent twice and the monthly cap holds even if a scan crashes later.

WAHA extras: each job in an alert has a number, and replying "apply 3" or "skip 3" from the alert number acts on it
(only that one chat is read; "apply" queues the job in apply_requests, where mailer.prepare_requested writes a CV and
email for it from your real CV). An interview in jobs.interview_at gets a ping 30-90 minutes before it, and on Sunday
a weekly report follows the daily summary.
"""
import datetime as dt
import logging
import os
import random
import re
import time
from types import SimpleNamespace

import requests

from . import db, fields

log = logging.getLogger("radar")
SOURCE = "wati"
HARD_CAP = 950  # the account allows 1,000 a month: keep a margin whatever the settings say
CATCH_UP = dt.timedelta(hours=2)  # a slot missed by a failed scan is still sent by a scan up to 2 hours later


def _env(name, default=""):
    return os.getenv(name, default).strip()


def phone() -> str:
    return re.sub(r"\D", "", _env("WAHA_PHONE") or _env("WATI_PHONE") or _env("WHATSAPP_PHONE"))


def provider() -> str:
    """"waha", "wati", or "" when neither is set up."""
    if not phone():
        return ""
    if _env("WAHA_URL") and _env("WAHA_API_KEY"):
        return "waha"
    if _env("WATI_API_ENDPOINT") and _env("WATI_ACCESS_TOKEN"):
        return "wati"
    return ""


def enabled() -> bool:
    return bool(provider())


WATI_SLOTS_DEFAULT = "8,10,12,16,20"  # WATI: template messages count against a paid quota, so five a day
WAHA_SLOTS_DEFAULT = ",".join(str(h) for h in range(8, 24))  # WAHA is free: every hour from 8 AM to 11 PM


def slots() -> list[int]:
    default = WAHA_SLOTS_DEFAULT if provider() == "waha" else WATI_SLOTS_DEFAULT
    try:
        hours = sorted({int(h) for h in re.findall(r"\d+", _env("WATI_SLOTS", default)) if 0 <= int(h) <= 23})
    except ValueError:
        hours = []
    return hours or [int(h) for h in default.split(",")]


def offset() -> dt.timedelta:
    try:
        return dt.timedelta(hours=float(_env("WATI_UTC_OFFSET", "4")))
    except ValueError:
        return dt.timedelta(hours=4)


def monthly_cap() -> int | None:
    """None = no cap (WAHA, unless WATI_MONTHLY_CAP is set). WATI: default 300, never over HARD_CAP."""
    raw = _env("WATI_MONTHLY_CAP")
    if provider() == "waha" and not raw:
        return None
    try:
        cap = int(raw or "300")
    except ValueError:
        cap = 300
    return max(0, cap) if provider() == "waha" else max(0, min(cap, HARD_CAP))


def _mask(s) -> str:
    """The repo is public, so its logs are too: never print a whole phone number or token."""
    s = re.sub(r"\+?\d[\d ]{6,}\d", lambda m: m.group(0)[:3] + "…" + m.group(0)[-4:], str(s or ""))
    return re.sub(r"(?i)bearer\s+\S+", "Bearer …", s)


# ------------------------------------------------------------------ when to send
def slot_key(slot_utc: dt.datetime) -> str:
    """How a handled slot is written in api_usage.note, in local time, e.g. 'slot 2026-12-26 20:00'."""
    return f"slot {(slot_utc + offset()):%Y-%m-%d %H:00}"


def due_slot(now_utc: dt.datetime, last_handled: str = "") -> dt.datetime | None:
    """The latest slot (as naive UTC) that's due and not handled yet, or None.

    A slot is due once its hour has come and for CATCH_UP after it, unless last_handled (the note of the last
    slot that was sent or skipped) already names it. Only the latest slot is ever sent: older missed ones are dropped,
    so each slot goes out at most once."""
    local = now_utc + offset()
    passed = [h for h in slots() if h <= local.hour]
    if not passed:
        return None
    slot_local = local.replace(hour=passed[-1], minute=0, second=0, microsecond=0)
    if local - slot_local > CATCH_UP:
        return None
    slot = slot_local - offset()
    return None if last_handled == slot_key(slot) else slot


def window_start(slot_utc: dt.datetime) -> dt.datetime:
    """The previous slot before this one (yesterday's last slot for the first of the day). A slot covers jobs found
    from an hour after the previous slot to an hour after its own (its scan runs a few minutes past the hour), so
    the windows don't overlap and no job is listed twice."""
    local = slot_utc + offset()
    earlier = [h for h in slots() if h < local.hour]
    if earlier:
        prev = local.replace(hour=earlier[-1])
    else:
        prev = (local - dt.timedelta(days=1)).replace(hour=slots()[-1])
    return prev - offset()


def _local_day(now_utc: dt.datetime) -> dt.date:
    return (now_utc + offset()).date()


def _usage_day(now_utc: dt.datetime) -> dt.date:
    return (now_utc + dt.timedelta(hours=4)).date()  # api_usage rows use the Oman date (see usage.rows)


def sent_counts(now_utc: dt.datetime) -> tuple[str, int]:
    """(the last slot handled today, as its slot_key, or ""; messages sent this month), from api_usage.
    Raises RuntimeError when the database can't be read."""
    day = _usage_day(now_utc)
    rows = db.rows(f"api_usage?source=eq.{SOURCE}&day=gte.{day.replace(day=1).isoformat()}&select=day,amount,note")
    month = int(sum(float(r.get("amount") or 0) for r in rows))
    last = next((str(r.get("note") or "") for r in rows if str(r.get("day")) == day.isoformat()), "")
    return last, month


def _record(now_utc: dt.datetime, sent: bool, slot: dt.datetime | None = None, error: bool = False):
    """results = slots handled (sent, or skipped with nothing new); amount = messages actually sent.
    note = the last slot handled: only written when a slot is handled, so a failure or a test never clears it."""
    row = {"day": _usage_day(now_utc).isoformat(), "source": SOURCE, "calls": 1, "results": 1 if slot else 0,
           "amount": 1 if sent else 0, "errors": 1 if error else 0, "quota_limit": monthly_cap(),
           "quota_unit": "messages/month", "note": slot_key(slot) if slot else None}
    try:
        db.rpc("bump_usage", {"p_rows": [row]})
    except RuntimeError as ex:
        log.warning("WATI: couldn't record the send (%s)", ex)


# ------------------------------------------------------------------ what to send
def one_line(text: str, limit: int = 900) -> str:
    """Template values can't hold line breaks, tabs or 4+ spaces in a row."""
    parts = [re.sub(r"\s+", " ", p).strip() for p in str(text).split("\n")]
    flat = " · ".join(p for p in parts if p)
    return flat if len(flat) <= limit else flat[: limit - 1].rstrip() + "…"


def _hour(h: int) -> str:
    return f"{h % 12 or 12} {'AM' if h < 12 else 'PM'}"


def summary(slot_utc: dt.datetime, app_url: str = "") -> str | None:
    """The slot's message: jobs found since the previous slot, best match first. None when there's nothing and
    WATI_SEND_EMPTY is off. WAHA gets the full WhatsApp layout (bold, emoji, lines, a link per job); WATI a short
    text that fits one template value."""
    from . import whatsapp  # tidy titles and places the same way as the other WhatsApp messages
    since, until = window_start(slot_utc) + dt.timedelta(hours=1), slot_utc + dt.timedelta(hours=1)
    rng = f"found_at=gte.{db.iso(since)}&found_at=lt.{db.iso(until)}&status=neq.hidden"
    total = db.count(rng)
    strong = db.count(rng + "&ai_score=gte.80")
    top = db.rows(f"jobs?select=id,title,company,location,country,ai_score,url&{rng}&order=ai_score.desc.nullslast&limit=80")
    top = [r for r in top if not fields.unwanted(r.get("title")) and not fields.needs_other(r.get("title"))]
    top.sort(key=lambda r: fields.priority(SimpleNamespace(**r)), reverse=True)  # the roles to go for first, and India, on top
    top = top[:10 if provider() == "waha" else 5]
    try:
        replies = len(db.rows(f"outbox?select=job_id&replied_at=gte.{db.iso(since)}&limit=100"))
    except RuntimeError:
        replies = 0
    head_h = _hour((slot_utc + offset()).hour)
    span = "in the last hour" if until - since <= dt.timedelta(hours=1) else f"since {'midnight' if (since + offset()).hour == 0 else _hour((since + offset()).hour)}"
    if not total and not replies:
        if _env("WATI_SEND_EMPTY", "0" if provider() == "waha" else "1") in ("0", "false", "no", "off"):
            return None
        return f"{head_h} update: no new jobs {span}."
    if provider() != "waha":
        lines = [f"{head_h} update: {total} new job{'s' if total != 1 else ''} {span}"
                 + (f", {strong} strong match{'es' if strong != 1 else ''}" if strong else "")
                 + (f". {replies} recruiter repl{'ies' if replies != 1 else 'y'}" if replies else "") + "."]
        for i, r in enumerate(top, 1):
            score = r.get("ai_score")
            bits = [f"{i}) {whatsapp._title(r.get('title'), 45)}", whatsapp._clean(r.get("company"), 24),
                    whatsapp._place(r.get("location"), 22), f"{score}%" if score is not None else ""]
            lines.append(", ".join(b for b in bits if b))
        if app_url:
            lines.append(f"All jobs: {app_url.rstrip('/')}/jobs")
        return "\n".join(lines)
    global LAST_REFS
    LAST_REFS = [r["id"] for r in top]
    app = (app_url or whatsapp.APP).rstrip("/")
    sub = f"{total} new job{'s' if total != 1 else ''} {span}" + (f" · ⭐ {strong} strong match{'es' if strong != 1 else ''}" if strong else "")
    lines = [f"🔔 *JOB ALERT · {head_h}*", f"_{sub}_", LINE]
    for i, r in enumerate(top):
        score = r.get("ai_score")
        where = " · ".join(x for x in (f"🏢 {whatsapp._clean(r.get('company'), 30)}" if r.get("company") else "",
                                       f"📍 {whatsapp._place(r.get('location'), 28)}" if r.get("location") else "") if x)
        link = whatsapp.short(r.get("url") or f"{app}/jobs/{r['id']}", app)
        if i:
            lines.append("")
        lines.append(f"{NUMS[i]} {whatsapp._dot(score)} *{score}%*  *{whatsapp._title(r.get('title'), 60)}*" if score is not None
                     else f"{NUMS[i]} ⏳ *{whatsapp._title(r.get('title'), 60)}*")
        if where:
            lines.append(where)
        lines.append(f"🔗 {link}")
    lines.append(LINE)
    if replies:
        lines.append(f"💬 *{replies} recruiter repl{'ies' if replies != 1 else 'y'}* · {app}/tracker")
    if total > len(top):
        lines.append(f"➕ {total - len(top)} more · {app}/jobs?status=new&sort=new")
    lines.append("🟢 80%+  🟡 60-79%  🟠 below 60%")
    if top:
        lines.append(f"↩️ Reply *apply {min(2, len(top))}* or *skip {min(2, len(top))}* (number from this alert)")
    return "\n".join(lines)


LINE = "━━━━━━━━━━━━━━"
NUMS = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"]
LAST_REFS: list[str] = []  # job ids of the last summary(), in the order they were numbered


def _ago_days(iso: str | None, now_utc: dt.datetime) -> int | None:
    try:
        then = dt.datetime.fromisoformat(str(iso).replace("Z", "+00:00")).replace(tzinfo=None)
    except ValueError:
        return None
    return max(0, (now_utc - then).days)


def daily_summary(now_utc: dt.datetime, app_url: str = "") -> str:
    """The 8 AM message: what was applied to in the last day, where every application stands, and who to talk to."""
    from . import whatsapp
    app = (app_url or whatsapp.APP).rstrip("/")
    since = db.iso(now_utc - dt.timedelta(hours=24))
    local = now_utc + offset()

    def safe(fn, default):
        try:
            return fn()
        except RuntimeError as ex:
            log.warning("Daily summary: %s", ex)
            return default

    applied = safe(lambda: db.rows(f"jobs?select=title,company,status&applied_at=gte.{since}&order=ai_score.desc.nullslast,applied_at.desc&limit=8"), [])
    sent = safe(lambda: db.count(f"applied_at=gte.{since}"), len(applied)) if applied else 0
    counts = {s: safe(lambda s=s: db.count(f"status=eq.{s}"), 0) for s in ("applied", "interview", "offer", "rejected")}
    interviews = safe(lambda: db.interviews_between(db.iso(now_utc), db.iso(now_utc + dt.timedelta(hours=24))), [])
    needs = safe(lambda: db.rows("replies?select=job_id,kind,summary,received_at&state=eq.needs_you&order=received_at.desc&limit=5"), [])
    jobs = {}
    if needs:
        ids = ",".join(r["job_id"] for r in needs)
        jobs = {j["id"]: j for j in safe(lambda: db.rows(f"jobs?select=id,title,company&id=in.({ids})"), [])}
    follow = safe(lambda: db.due_followups(db.iso(now_utc - dt.timedelta(days=7))), [])

    lines = ["☀️ *GOOD MORNING · DAILY SUMMARY*", f"_{local:%A, %d %b}_", LINE,
             f"📨 *Applied in the last 24 h: {sent}*"]
    for j in applied:
        lines.append(f"• {whatsapp._title(j.get('title'), 45)} — {whatsapp._clean(j.get('company'), 28)}")
    if sent > len(applied):
        lines.append(f"_…and {sent - len(applied)} more_")
    if not applied:
        lines.append("_None yesterday_")
    lines += [LINE, "📊 *Where things stand*",
              f"📤 Applied *{counts['applied']}*  ·  🗣️ Interview *{counts['interview']}*",
              f"🎉 Offer *{counts['offer']}*  ·  ❌ Rejected *{counts['rejected']}*", LINE, "📞 *Talk to today*"]
    talk = []
    for iv in interviews[:3]:
        try:
            at = dt.datetime.fromisoformat(str(iv["interview_at"]).replace("Z", "+00:00")).replace(tzinfo=None) + offset()
            when = f"{at:%I:%M %p}".lstrip("0")
        except (ValueError, KeyError):
            when = "today"
        talk.append(f"📅 *Interview {when}* — {whatsapp._title(iv.get('title'), 40)} · {whatsapp._clean(iv.get('company'), 26)}")
    for r in needs:
        j = jobs.get(r["job_id"], {})
        talk.append(f"✉️ *Reply needed* — {whatsapp._clean(j.get('company') or 'recruiter', 26)}: {whatsapp._clean(r.get('summary') or r.get('kind'), 70)}")
    for j in follow[:3]:
        d = _ago_days(j.get("applied_at"), now_utc)
        talk.append(f"⏰ *Follow up* — {whatsapp._clean(j.get('company') or j.get('title'), 30)}" + (f" (applied {d} days ago)" if d else ""))
    lines += talk or ["_Nobody waiting on you today_ ✅"]
    lines += [LINE, f"📱 *Job Finder app:* {app}", f"🗂️ Tracker: {app}/tracker"]
    return "\n".join(lines)


# ------------------------------------------------------------------ sending
def send(text: str) -> tuple[bool, str]:
    """One message to phone() through whichever provider is set up. -> (ok, detail)."""
    return _send_waha(text) if provider() == "waha" else _send_wati(text)


def _send_waha(text: str) -> tuple[bool, str]:
    global LAST_ID, TROUBLE
    time.sleep(random.uniform(2, 8))  # not on the dot: WhatsApp Web watches for robot-like timing
    from . import whatsapp
    whatsapp._flush_links()  # save the message's short links before anyone can tap them
    body = {"session": _env("WAHA_SESSION", "default"), "chatId": f"{phone()}@c.us", "text": text[:3500], "linkPreview": False}
    for last_try in (False, True):
        try:
            r = _waha("POST", "sendText", json=body)
        except requests.RequestException as ex:
            TROUBLE = "The WhatsApp server doesn't answer."
            return False, f"couldn't reach WAHA ({type(ex).__name__}): is the WAHA server running?"
        if r.status_code in (200, 201):
            try:
                d = r.json()
                LAST_ID = d.get("id") if isinstance(d.get("id"), str) else (d.get("id") or {}).get("_serialized") or (d.get("key") or {}).get("id")
            except (ValueError, AttributeError):
                LAST_ID = None
            TROUBLE = ""
            return True, "WAHA sent it"
        if r.status_code == 401:
            TROUBLE = "The WhatsApp server refused the scanner's key."
            return False, "HTTP 401: WAHA refused the API key (WAHA_API_KEY doesn't match the server's)."
        before, now = _session()
        if now == "WORKING" and before != "WORKING" and not last_try:  # it had stopped and is back: send the message now
            log.info("WAHA's session was %s and works again after a restart", before)
            continue
        if now and now != "WORKING":  # the usual reason: the spare phone isn't linked (or got logged out)
            TROUBLE = "The spare phone's WhatsApp isn't linked any more."
            return False, f"WAHA's WhatsApp isn't linked (session {now}): link the spare phone again (infra/aws/waha/README.md)."
        break
    TROUBLE = "The WhatsApp server refused the last message."
    return False, _mask(f"HTTP {r.status_code}: {r.text[:200]}")


def _session() -> tuple[str | None, str | None]:
    """WAHA's session status, and what it is after a restart when it had stopped or failed (a lost connection is enough for that)."""
    def status():
        try:
            return _waha("GET", "sessions/{session}").json().get("status")
        except (requests.RequestException, ValueError, AttributeError):
            return None
    before = now = status()
    if before in ("STOPPED", "FAILED"):
        try:
            _waha("POST", "sessions/{session}/restart")
        except requests.RequestException:
            return before, before
        for _ in range(10):
            time.sleep(RESTART_WAIT)
            now = status()
            if now in ("WORKING", "SCAN_QR_CODE"):
                break
    return before, now


def trouble(now_utc: dt.datetime) -> str:
    """Why your WhatsApp alerts have stopped, at most twice a day. "" while they work."""
    if not TROUBLE:
        return ""
    try:
        if db.rows(f"notifications?select=id&kind=eq.whatsapp_down&created_at=gte.{db.iso(now_utc - dt.timedelta(hours=12))}&limit=1"):
            return ""
    except RuntimeError:
        return ""
    return TROUBLE + (" Link it again: ask Claude for a pairing code, then on the spare phone WhatsApp → Linked devices → Link with phone number."
                      if "linked" in TROUBLE else " Ask Claude to check the WhatsApp server.")


TROUBLE = ""       # why the last message didn't go out, for trouble()
RESTART_WAIT = 3   # seconds between two looks at a restarting session
LAST_ID: str | None = None  # WAHA's id for the last message sent, for pin()


def pin(message_id: str | None, seconds: int = 86400) -> tuple[bool, str]:
    """Pins a WAHA message in the chat for `seconds` (WhatsApp offers 24 h, 7 days or 30 days), so it unpins
    itself and the next day's summary takes its place."""
    if provider() != "waha" or not message_id:
        return False, "nothing to pin"
    if "_" not in message_id:  # NOWEB returns the bare key id; pinning needs the full one
        message_id = f"true_{phone()}@c.us_{message_id}"
    base, session = _env("WAHA_URL").rstrip("/"), _env("WAHA_SESSION", "default")
    url = f"{base}/api/{session}/chats/{phone()}@c.us/messages/{requests.utils.quote(message_id, safe='')}/pin"
    try:
        r = requests.post(url, headers={"X-Api-Key": _env("WAHA_API_KEY")}, json={"duration": seconds}, timeout=30)
    except requests.RequestException as ex:
        return False, f"couldn't reach WAHA ({type(ex).__name__})"
    return (True, "pinned") if r.status_code in (200, 201) else (False, _mask(f"pin: HTTP {r.status_code} {r.text[:150]}"))


def daily_hour() -> int | None:
    """Local hour of the daily summary (WAHA only), default 8; WATI_DAILY_HOUR=off turns it off."""
    raw = _env("WATI_DAILY_HOUR", "8")
    if provider() != "waha" or raw.lower() in ("off", "none", ""):
        return None
    try:
        return int(raw)
    except ValueError:
        return 8


def _send_wati(text: str) -> tuple[bool, str]:
    """One template message to WATI_PHONE. -> (ok, detail)."""
    endpoint = _env("WATI_API_ENDPOINT").rstrip("/")
    token = _env("WATI_ACCESS_TOKEN")
    token = token if token.lower().startswith("bearer ") else f"Bearer {token}"
    template = _env("WATI_TEMPLATE", "job_alert")
    body = {"template_name": template, "broadcast_name": f"job_alert_{dt.datetime.now(dt.timezone.utc).replace(tzinfo=None):%Y%m%d_%H%M}",
            "parameters": [{"name": _env("WATI_TEMPLATE_PARAM", "1"), "value": one_line(text)}]}
    try:
        r = requests.post(f"{endpoint}/api/v1/sendTemplateMessage", params={"whatsappNumber": phone()},
                          json=body, headers={"Authorization": token}, timeout=30)
    except requests.RequestException as ex:
        return False, f"couldn't reach WATI ({type(ex).__name__})"
    try:
        data = r.json()
    except ValueError:
        data = {}
    if r.status_code == 200 and data.get("result") is True and data.get("validWhatsAppNumber", True) is not False:
        return True, "WATI accepted it"
    if r.status_code in (401, 403):
        return False, f"HTTP {r.status_code}: WATI refused the access token. Re-copy WATI_ACCESS_TOKEN from WATI → API Docs."
    if data.get("validWhatsAppNumber") is False:
        return False, "WATI says the number isn't a valid WhatsApp number: WATI_PHONE must be country code + number, digits only."
    detail = data.get("info") or data.get("message") or r.text
    return False, _mask(f"HTTP {r.status_code}: {str(detail)[:200]}")


def maybe_send_slot(now_utc: dt.datetime, app_url: str = "") -> bool:
    """Called once per scan: sends this slot's summary if a slot is due. Never sends more than one message."""
    if not enabled() or not db.enabled():
        return False
    try:
        last, month = sent_counts(now_utc)
    except RuntimeError as ex:
        log.warning("WhatsApp alerts: can't read the send count, so not sending (%s)", ex)
        return False
    slot = due_slot(now_utc, last)
    if slot is None:
        return False
    cap = monthly_cap()
    if cap is not None and month >= cap:
        log.warning("WhatsApp alerts: monthly cap reached (%d of %d), not sending", month, cap)
        return False
    daily_ok = False
    if daily_hour() is not None and (slot + offset()).hour == daily_hour():
        try:
            ok, detail = send(daily_summary(now_utc, app_url))
        except RuntimeError as ex:
            ok, detail = False, str(ex)
        if ok:
            daily_ok = True
            pinned, pdetail = pin(LAST_ID)
            log.info("Daily summary sent (%s)", pdetail)
        else:
            log.warning("Daily summary failed: %s", detail)
        _record(now_utc, ok, error=not ok)
        if ok and (now_utc + offset()).isoweekday() == 7:  # Sunday: the week in numbers, right after the summary
            try:
                wok, wdetail = send(weekly_report(now_utc, app_url))
            except RuntimeError as ex:
                wok, wdetail = False, str(ex)
            _record(now_utc, wok, error=not wok)
            (log.info if wok else log.warning)("Weekly report: %s", wdetail)
    try:
        text = summary(slot, app_url)
    except RuntimeError as ex:
        log.warning("WhatsApp alerts: couldn't build the summary (%s)", ex)
        return daily_ok
    if text is None:
        _record(now_utc, False, slot)  # counts as this slot's turn, costs nothing
        log.info("WhatsApp alerts: nothing new for the %s slot", _hour((slot + offset()).hour))
        return daily_ok
    ok, detail = send(text)
    if ok and provider() == "waha":
        remember_alert(now_utc, text, LAST_REFS)  # so a reply "apply 3" knows which job was #3
    # after a daily summary went out, mark the slot handled even if the jobs message failed, so the summary isn't resent
    _record(now_utc, ok, slot if (ok or daily_ok) else None, error=not ok)
    (log.info if ok else log.warning)(provider().upper() + " %s slot: %s", _hour((slot + offset()).hour), detail)
    return ok or daily_ok


def reply_alert(found: list[dict], app_url: str = "") -> str:
    """One line for this scan's recruiter replies: who, what they want, what was answered."""
    from . import whatsapp
    parts = []
    for r in found[:4]:
        done = ("Answered for you." if r["state"] == "answered" else "NEEDS YOUR ANSWER in Gmail." if r["state"] == "needs_you" else "")
        if r.get("open"):
            done += f" Please answer: {'; '.join(r['open'][:2])}."
        parts.append(f"{whatsapp._clean(r['company'], 32)} ({whatsapp._title(r['title'], 40)}): {whatsapp._clean(r['what'], 130)}. {done}".replace("..", ".").strip())
    more = f" +{len(found) - 4} more." if len(found) > 4 else ""
    head = "Recruiter reply: " if len(found) == 1 else f"{len(found)} recruiter replies: "
    return head + "\n".join(parts) + more + (f"\n{app_url.rstrip('/')}/tracker" if app_url else "")


def alert(now_utc: dt.datetime, text: str) -> bool:
    """One message right away, outside the slots. Counts toward the monthly cap."""
    if not enabled() or not db.enabled() or not text:
        return False
    try:
        _, month = sent_counts(now_utc)
    except RuntimeError as ex:
        log.warning("WhatsApp alerts: can't read the send count, so not sending (%s)", ex)
        return False
    cap = monthly_cap()
    if cap is not None and month >= cap:
        log.warning("WhatsApp alerts: monthly cap reached (%d of %d), reply alert not sent", month, cap)
        return False
    ok, detail = send(text)
    _record(now_utc, ok, error=not ok)  # not a slot, so it never uses up a slot's turn
    (log.info if ok else log.warning)(provider().upper() + " reply alert: %s", detail)
    return ok


def test(app_url: str = "") -> tuple[bool, str]:
    """One test message now (python main.py --mode test-wati). Counts toward the monthly cap."""
    if not enabled():
        if not phone():
            return False, "WhatsApp alerts aren't set up: no phone number (WAHA_PHONE or WATI_PHONE)"
        return False, "WhatsApp alerts aren't set up: set WAHA_URL + WAHA_API_KEY (or WATI_API_ENDPOINT + WATI_ACCESS_TOKEN)"
    text = "Test: Seeker's Rest job alerts are connected. Updates will come at " + \
           ", ".join(_hour(h) for h in slots()) + "." + (f" Open: {app_url.rstrip('/')}/jobs" if app_url else "")
    ok, detail = send(text)
    detail = f"{provider().upper()}: {detail}"
    if db.enabled():
        _record(dt.datetime.now(dt.timezone.utc).replace(tzinfo=None), ok, error=not ok)
    return ok, detail


# ------------------------------------------------------------------ weekly report (Sunday, with the daily summary)
def _week_counts(start: dt.datetime, end: dt.datetime) -> dict:
    a, b = db.iso(start), db.iso(end)

    n = db.count

    def rows(q):
        try:
            return len(db.rows(q))
        except RuntimeError as ex:
            log.warning("Weekly report: %s", ex)
            return 0

    return {"found": n(f"found_at=gte.{a}&found_at=lt.{b}"),
            "strong": n(f"found_at=gte.{a}&found_at=lt.{b}&ai_score=gte.80"),
            "applied": n(f"applied_at=gte.{a}&applied_at=lt.{b}"),
            "replies": rows(f"outbox?select=job_id&replied_at=gte.{a}&replied_at=lt.{b}&limit=1000"),
            "interviews": n(f"status=eq.interview&status_updated_at=gte.{a}&status_updated_at=lt.{b}"),
            "offers": n(f"status=eq.offer&status_updated_at=gte.{a}&status_updated_at=lt.{b}"),
            "rejected": n(f"status=eq.rejected&status_updated_at=gte.{a}&status_updated_at=lt.{b}")}


def _vs(now: int, before: int) -> str:
    if now == before:
        return ""
    return f"  _(▲ {now - before} vs last week)_" if now > before else f"  _(▼ {before - now} vs last week)_"


def weekly_report(now_utc: dt.datetime, app_url: str = "") -> str:
    """Sunday's message: the last 7 days next to the 7 before them."""
    from . import whatsapp
    app = (app_url or whatsapp.APP).rstrip("/")
    week, prev = _week_counts(now_utc - dt.timedelta(days=7), now_utc), \
        _week_counts(now_utc - dt.timedelta(days=14), now_utc - dt.timedelta(days=7))
    start, end = now_utc - dt.timedelta(days=7) + offset(), now_utc + offset()
    rate = f"{round(100 * week['replies'] / week['applied'])}%" if week["applied"] else "—"
    lines = ["📈 *WEEKLY REPORT*", f"_{start:%d %b} – {end:%d %b}_", LINE,
             f"📤 Applied: *{week['applied']}*{_vs(week['applied'], prev['applied'])}",
             f"💬 Replies: *{week['replies']}*{_vs(week['replies'], prev['replies'])}",
             f"🗣️ Interviews: *{week['interviews']}*{_vs(week['interviews'], prev['interviews'])}",
             f"🎉 Offers: *{week['offers']}*",
             f"❌ Rejections: *{week['rejected']}*", LINE,
             f"🔎 New jobs found: *{week['found']}* · ⭐ strong matches: *{week['strong']}*",
             f"📬 Reply rate: *{rate}* of applications", LINE, f"🗂️ Tracker: {app}/tracker"]
    return "\n".join(lines)


# ------------------------------------------------------------------ interview pings (about an hour before)
PING_WINDOW = dt.timedelta(minutes=30)  # and the time to the next scan: with hourly scans a ping lands 30 to 90 minutes before the interview


def interview_pings(now_utc: dt.datetime, app_url: str = "", every: int = 1) -> int:
    """One WhatsApp message per interview that starts within 30 minutes of the next scan (every hours from now), once each.
    -> how many were sent."""
    if provider() != "waha" or not db.enabled():
        return 0
    from . import whatsapp
    app = (app_url or whatsapp.APP).rstrip("/")
    try:
        soon = db.interviews_between(db.iso(now_utc), db.iso(now_utc + PING_WINDOW + dt.timedelta(hours=every)))
        if not soon:
            return 0
        done = {str(x) for r in db.rows(f"wa_outbox?select=refs&kind=eq.interview_ping&created_at=gte.{db.iso(now_utc - dt.timedelta(days=2))}")
                for x in (r.get("refs") or [])}
    except RuntimeError as ex:
        log.warning("Interview pings: %s", ex)
        return 0
    sent = 0
    for iv in soon:
        key = f"{iv['id']}@{iv['interview_at']}"  # a moved interview gets a new ping
        if key in done:
            continue
        text = interview_text(iv, now_utc, app)
        ok, detail = send(text)
        _record(now_utc, ok, error=not ok)
        (log.info if ok else log.warning)("Interview ping: %s", detail)
        if ok:
            sent += 1
            _remember(now_utc, text, [key], "interview_ping")
    return sent


def interview_text(iv: dict, now_utc: dt.datetime, app: str) -> str:
    from . import whatsapp
    at = dt.datetime.fromisoformat(str(iv["interview_at"]).replace("Z", "+00:00")).replace(tzinfo=None)
    mins = max(0, round((at - now_utc).total_seconds() / 60))
    lines = [f"⏰ *INTERVIEW IN {mins} MIN*", LINE,
             f"💼 *{whatsapp._title(iv.get('title'), 60)}*",
             f"🏢 {whatsapp._clean(iv.get('company') or '—', 40)}",
             f"🕐 {f'{at + offset():%I:%M %p}'.lstrip('0')} (Oman time)"]
    if iv.get("interview_note"):
        lines.append(f"📝 {whatsapp._clean(iv['interview_note'], 160)}")
    lines += [LINE, f"🎤 Practise now: {app}/jobs/{iv['id']}/interview", "All the best! 💪"]
    return "\n".join(lines)


# ------------------------------------------------------------------ replies that act: "apply 3", "skip 3"
def _remember(now_utc: dt.datetime, text: str, refs: list, kind: str) -> None:
    """A sent message and what it pointed at, in wa_outbox (already marked sent, so no other sender picks it up)."""
    try:
        db.post("wa_outbox", {"body": text[:3900], "kind": kind, "refs": refs or None, "sent_at": db.iso(now_utc),
                              "attempts": 1})
    except RuntimeError as ex:
        log.warning("WhatsApp: couldn't save the %s (%s)", kind, ex)


def remember_alert(now_utc: dt.datetime, text: str, ids: list[str]) -> None:
    _remember(now_utc, text, list(ids), "waha_alert")


CMD = re.compile(r"^\s*(apply|skip|help)\b[\s#:.-]*([\d\s,&+and]*)$", re.I)
INBOX_HOURS = 6  # a command older than this is left alone. Scans pause for up to three hours at night (pace.py)


def _waha(method: str, path: str, **kw):
    base, session = _env("WAHA_URL").rstrip("/"), _env("WAHA_SESSION", "default")
    return requests.request(method, f"{base}/api/{path.replace('{session}', session)}",
                            headers={"X-Api-Key": _env("WAHA_API_KEY")}, timeout=30, **kw)


def inbox() -> list[dict]:
    """Recent messages in the chat with phone() that phone() sent (not ours). Only that one chat is ever read,
    so only the alert number can give commands."""
    try:
        r = _waha("GET", f"{{session}}/chats/{phone()}@c.us/messages", params={"limit": 30, "downloadMedia": "false"})
        msgs = r.json() if r.status_code == 200 else []
    except (requests.RequestException, ValueError):
        return []
    out = []
    for m in msgs if isinstance(msgs, list) else []:
        sender = re.sub(r"\D", "", str(m.get("from") or "").split("@")[0]) if "@c.us" in str(m.get("from") or "") else ""
        if m.get("fromMe") or (sender and sender != phone()):
            continue
        out.append({"id": str(m.get("id") or ""), "ts": int(m.get("timestamp") or 0), "body": str(m.get("body") or "")})
    return [m for m in out if m["id"]]


def parse(body: str) -> tuple[str, list[int]] | None:
    m = CMD.match(body or "")
    if not m:
        return None
    return m.group(1).lower(), [int(n) for n in re.findall(r"\d+", m.group(2))][:10]


HELP = ("🤖 *What you can reply*\n"
        "• *apply 3*: apply to job 3 of the last alert (a CV made for that job + email to HR)\n"
        "• *skip 3*: hide job 3\n"
        "• *apply 1 4 5* works too\n"
        "The number is the one in the latest job alert.")


def handle_commands(now_utc: dt.datetime, app_url: str = "") -> int:
    """Reads replies to the alerts and acts on them. -> how many commands were handled."""
    if provider() != "waha" or not db.enabled():
        return 0
    msgs = [m for m in inbox() if m["ts"] >= (now_utc - dt.timedelta(hours=INBOX_HOURS)).replace(tzinfo=dt.timezone.utc).timestamp()]
    cmds = [(m, parse(m["body"])) for m in msgs]
    cmds = [(m, c) for m, c in cmds if c]
    if not cmds:
        return 0
    try:
        seen = {r.get("msg_id") for r in db.rows(f"wa_commands?select=msg_id&created_at=gte.{db.iso(now_utc - dt.timedelta(days=2))}")}
        alerts = db.rows(f"wa_outbox?select=refs,sent_at&kind=eq.waha_alert&sent_at=gte.{db.iso(now_utc - dt.timedelta(days=2))}&order=sent_at.desc&limit=60")
    except RuntimeError as ex:
        log.warning("WhatsApp commands: %s", ex)
        return 0
    handled = 0
    for m, (verb, nums) in sorted(cmds, key=lambda x: x[0]["ts"]):
        if m["id"] in seen:
            continue
        when = dt.datetime.fromtimestamp(m["ts"], dt.timezone.utc).replace(tzinfo=None)
        refs = next((a.get("refs") or [] for a in alerts
                     if dt.datetime.fromisoformat(str(a["sent_at"]).replace("Z", "+00:00")).replace(tzinfo=None) <= when), [])
        reply = HELP if verb == "help" or not nums else act(verb, nums, refs, now_utc, app_url)
        try:  # saved before the reply: a command is never answered twice
            db.post("wa_commands", {"body": m["body"][:500], "reply": reply[:2000], "msg_id": m["id"]})
        except RuntimeError as ex:
            log.warning("WhatsApp commands: couldn't save one, so not answering it (%s)", ex)
            continue
        ok, detail = send(reply)
        _record(now_utc, ok, error=not ok)
        handled += 1
        (log.info if ok else log.warning)("WhatsApp command %s: %s", verb, detail)
    return handled


def act(verb: str, nums: list[int], refs: list, now_utc: dt.datetime, app_url: str = "") -> str:
    from . import mailer, whatsapp
    app = (app_url or whatsapp.APP).rstrip("/")
    if not refs:
        return "🤔 I couldn't find the alert that number came from. Reply with the number from the latest job alert."
    picked = {n: refs[n - 1] for n in nums if 1 <= n <= len(refs)}
    bad = [n for n in nums if n not in picked]
    jobs = {}
    if picked:
        try:
            jobs = {j["id"]: j for j in db.rows(f"jobs?select=id,title,company,emails,url,status&id=in.({','.join(set(picked.values()))})")}
        except RuntimeError as ex:
            log.warning("WhatsApp commands: %s", ex)
            return "⚠️ I couldn't reach the job list just now. Please send it again in a bit."
    lines = []
    for n, jid in picked.items():
        j = jobs.get(jid)
        if not j:
            lines.append(f"{NUMS[n - 1]} not found any more")
            continue
        name = f"*{whatsapp._title(j.get('title'), 50)}*" + (f" · {whatsapp._clean(j.get('company'), 30)}" if j.get("company") else "")
        try:
            if verb == "skip":
                db.patch(f"jobs?id=eq.{jid}", {"status": "hidden"})
                lines.append(f"🙈 {NUMS[n - 1]} Skipped: {name}")
            elif j.get("status") in ("applied", "interview", "offer"):
                lines.append(f"✔️ {NUMS[n - 1]} Already applied: {name}")
            elif not mailer.recruiter_email(j.get("emails")):
                lines.append(f"⚠️ {NUMS[n - 1]} No HR email for {name}. Apply on the site: {whatsapp.short(j.get('url') or f'{app}/jobs/{jid}', app)}")
            else:
                db.post("apply_requests?on_conflict=job_id", {"job_id": jid, "source": "whatsapp", "done_at": None, "note": None},
                        "return=minimal,resolution=merge-duplicates")
                lines.append(f"✅ {NUMS[n - 1]} Applying: {name}\n   A CV made for this job + an email to HR go out within the hour.")
        except RuntimeError as ex:
            log.warning("WhatsApp commands: %s", ex)
            lines.append(f"⚠️ {NUMS[n - 1]} Couldn't save that just now. Please send it again.")
    if bad:
        lines.append(f"🤔 The last alert had {len(refs)} job{'s' if len(refs) != 1 else ''}, so there's no {', '.join(map(str, bad))}.")
    return "\n".join(lines)
