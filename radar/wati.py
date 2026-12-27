"""WhatsApp job alerts through WATI (wati.io), a few times a day.

Turned on by these GitHub secrets (copied to AWS by .github/workflows/aws-setup.yml):
  WATI_API_ENDPOINT   the "API Endpoint" from WATI → API Docs, e.g. https://live-mt-server.wati.io/123456
  WATI_ACCESS_TOKEN   the "Access Token" from the same page (with or without the leading "Bearer ")
  WATI_TEMPLATE       name of your approved WATI template (default job_alert)
  WATI_PHONE          your WhatsApp number, country code + number, digits only (falls back to WHATSAPP_PHONE)
Optional:
  WATI_TEMPLATE_PARAM name of the template's one variable (default 1, i.e. the template body holds {{1}})
  WATI_SLOTS          local hours to send at (default 8,10,12,16,20)
  WATI_UTC_OFFSET     hours ahead of UTC for those slots (default 4, Oman)
  WATI_MONTHLY_CAP    most messages a month (default 300: 155 for the slots, the rest for recruiter replies; never over 950)
  WATI_SEND_EMPTY     1 = still send a short "no new jobs" note in a slot with nothing new (default 1)

While WATI is on, it is the only WhatsApp sender: every other WhatsApp message the scanner would send is held back,
and each slot sends ONE template message summarising the jobs found since the previous slot. Recruiter replies don't wait
for a slot: alert() sends one message in the scan that finds them. Business-started
WhatsApp messages must use a Meta-approved template, and a template value can't hold line breaks, so the summary is
flattened to one line. Sends are counted in the api_usage table (source "wati") straight away, which is how a slot
is never sent twice and the monthly cap holds even if a scan crashes later.
"""
import datetime as dt
import logging
import os
import re

import requests

from . import db

log = logging.getLogger("radar")
SOURCE = "wati"
HARD_CAP = 950  # the account allows 1,000 a month: keep a margin whatever the settings say
CATCH_UP = dt.timedelta(hours=2)  # a slot missed by a failed scan is still sent by a scan up to 2 hours later


def _env(name, default=""):
    return os.getenv(name, default).strip()


def phone() -> str:
    return re.sub(r"\D", "", _env("WATI_PHONE") or _env("WHATSAPP_PHONE"))


def enabled() -> bool:
    return bool(_env("WATI_API_ENDPOINT") and _env("WATI_ACCESS_TOKEN") and phone())


def slots() -> list[int]:
    try:
        hours = sorted({int(h) for h in re.findall(r"\d+", _env("WATI_SLOTS", "8,10,12,16,20")) if 0 <= int(h) <= 23})
    except ValueError:
        hours = []
    return hours or [8, 10, 12, 16, 20]


def offset() -> dt.timedelta:
    try:
        return dt.timedelta(hours=float(_env("WATI_UTC_OFFSET", "4")))
    except ValueError:
        return dt.timedelta(hours=4)


def monthly_cap() -> int:
    try:
        cap = int(_env("WATI_MONTHLY_CAP", "300"))
    except ValueError:
        cap = 300
    return max(0, min(cap, HARD_CAP))


def _mask(s) -> str:
    """The repo is public, so its logs are too: never print a whole phone number or token."""
    s = re.sub(r"\+?\d[\d ]{6,}\d", lambda m: m.group(0)[:3] + "…" + m.group(0)[-4:], str(s or ""))
    return re.sub(r"(?i)bearer\s+\S+", "Bearer …", s)


# ------------------------------------------------------------------ when to send
def due_slot(now_utc: dt.datetime, sent_today: int) -> dt.datetime | None:
    """The latest slot (as naive UTC) that's due and not sent yet, or None.

    sent_today counts slots already handled on today's local date. Slot n of the day is due once its hour has come,
    as long as fewer than n messages went out today and we're still within CATCH_UP of it."""
    local = now_utc + offset()
    passed = [h for h in slots() if h <= local.hour]
    if not passed or sent_today >= len(passed):
        return None
    slot_local = local.replace(hour=passed[-1], minute=0, second=0, microsecond=0)
    if local - slot_local > CATCH_UP:
        return None
    return slot_local - offset()


def window_start(slot_utc: dt.datetime) -> dt.datetime:
    """The previous slot before this one (yesterday's last slot for the first of the day)."""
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


def sent_counts(now_utc: dt.datetime) -> tuple[int, int]:
    """(slots handled today, messages sent this month), from api_usage. Raises RuntimeError when the database can't be read."""
    day = _usage_day(now_utc)
    rows = db.rows(f"api_usage?source=eq.{SOURCE}&day=gte.{day.replace(day=1).isoformat()}&select=day,results,amount")
    month = int(sum(float(r.get("amount") or 0) for r in rows))
    today = sum(int(r.get("results") or 0) for r in rows if str(r.get("day")) == day.isoformat())
    return today, month


def _record(now_utc: dt.datetime, sent: bool, slot_done: bool, note: str = ""):
    """results = slots handled today (sent, or skipped with nothing new); amount = messages actually sent."""
    row = {"day": _usage_day(now_utc).isoformat(), "source": SOURCE, "calls": 1, "results": 1 if slot_done else 0,
           "amount": 1 if sent else 0, "errors": 0 if (sent or slot_done) else 1, "quota_limit": monthly_cap(),
           "quota_unit": "messages/month", "note": note[:200] or None}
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
    """The slot's message: jobs found since the previous slot, best first. None when there's nothing and
    WATI_SEND_EMPTY is off."""
    from . import whatsapp  # tidy titles and places the same way as the other WhatsApp messages
    since, until = window_start(slot_utc), slot_utc + dt.timedelta(hours=1)
    rng = f"found_at=gte.{db.iso(since)}&found_at=lt.{db.iso(until)}&status=neq.hidden"
    total = db.count(rng)
    strong = db.count(rng + "&ai_score=gte.80")
    top = db.rows(f"jobs?select=id,title,company,location,ai_score&{rng}&order=ai_score.desc.nullslast&limit=5")
    try:
        replies = len(db.rows(f"outbox?select=job_id&replied_at=gte.{db.iso(since)}&limit=100"))
    except RuntimeError:
        replies = 0
    head_h = _hour((slot_utc + offset()).hour)
    prev_h = _hour((since + offset()).hour)
    if not total and not replies:
        if _env("WATI_SEND_EMPTY", "1") in ("0", "false", "no", "off"):
            return None
        return f"{head_h} update: no new jobs since {prev_h}."
    lines = [f"{head_h} update: {total} new job{'s' if total != 1 else ''} since {prev_h}"
             + (f", {strong} strong match{'es' if strong != 1 else ''}" if strong else "")
             + (f". {replies} recruiter repl{'ies' if replies != 1 else 'y'}" if replies else "") + "."]
    for i, r in enumerate(top, 1):
        score = r.get("ai_score")
        bits = [f"{i}) {whatsapp._title(r.get('title'), 45)}", whatsapp._clean(r.get("company"), 24),
                whatsapp._place(r.get("location"), 22), f"{score}%" if score is not None else ""]
        lines.append(", ".join(b for b in bits if b))
    if app_url:
        lines.append(f"All jobs: {app_url.rstrip('/')}/jobs")
    return one_line("\n".join(lines))


# ------------------------------------------------------------------ sending
def send(text: str) -> tuple[bool, str]:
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
        today, month = sent_counts(now_utc)
    except RuntimeError as ex:
        log.warning("WATI: can't read the send count, so not sending (%s)", ex)
        return False
    slot = due_slot(now_utc, today)
    if slot is None:
        return False
    if month >= monthly_cap():
        log.warning("WATI: monthly cap reached (%d of %d), not sending", month, monthly_cap())
        return False
    try:
        text = summary(slot, app_url)
    except RuntimeError as ex:
        log.warning("WATI: couldn't build the summary (%s)", ex)
        return False
    if text is None:
        _record(now_utc, False, True, "slot skipped: nothing new")  # counts as this slot's turn, costs nothing
        log.info("WATI: nothing new for the %s slot", _hour((slot + offset()).hour))
        return False
    ok, detail = send(text)
    _record(now_utc, ok, ok, "" if ok else detail)
    (log.info if ok else log.warning)("WATI %s slot: %s", _hour((slot + offset()).hour), detail)
    return ok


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
        log.warning("WATI: can't read the send count, so not sending (%s)", ex)
        return False
    if month >= monthly_cap():
        log.warning("WATI: monthly cap reached (%d of %d), reply alert not sent", month, monthly_cap())
        return False
    ok, detail = send(text)
    _record(now_utc, ok, False, "" if ok else detail)  # not a slot, so it never uses up a slot's turn
    (log.info if ok else log.warning)("WATI reply alert: %s", detail)
    return ok


def test(app_url: str = "") -> tuple[bool, str]:
    """One test message now (python main.py --mode test-wati). Counts toward the monthly cap."""
    if not enabled():
        missing = [n for n in ("WATI_API_ENDPOINT", "WATI_ACCESS_TOKEN") if not _env(n)] + ([] if phone() else ["WATI_PHONE"])
        return False, "WATI isn't set up: missing " + ", ".join(missing)
    text = "Test: Seeker's Rest job alerts are connected. Updates will come at " + \
           ", ".join(_hour(h) for h in slots()) + "." + (f" Open: {app_url.rstrip('/')}/jobs" if app_url else "")
    ok, detail = send(text)
    if db.enabled():
        _record(dt.datetime.now(dt.timezone.utc).replace(tzinfo=None), ok, False, "test" if ok else detail)
    return ok, detail
