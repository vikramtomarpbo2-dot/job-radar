"""WhatsApp alerts.

Best: your own spare phone (wa-bot/). The scanner queues messages in the wa_outbox table and the bot on the spare
phone sends them from the spare number to yours: free, full text, no templates. Used whenever the bot has checked in
during the last week (Settings → WhatsApp phone bot).

Or: Meta's official WhatsApp Cloud API (WA_TOKEN + WA_PHONE_ID + WHATSAPP_PHONE). Messages the business
starts must use a template Meta has approved, so the digest goes out as the single {{1}} value of a utility
template (default name "job_digest", language "en"; change with WA_TEMPLATE / WA_TEMPLATE_LANG).
Template values may not contain line breaks, so the digest is flattened to one line.

Or Twilio (TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_WHATSAPP_FROM + WHATSAPP_PHONE). With Twilio's free
WhatsApp Sandbox, free-form messages only arrive within 24 hours of your last message to the sandbox number, and you
re-join every 3 days; so each digest ends with a nudge to reply. Trial senders take only approved templates: set
TWILIO_CONTENT_SID and, when free text is refused, the digest goes into the template's {{1}}, {{2}}... slots instead.

Fallback: CallMeBot (WHATSAPP_PHONE + WHATSAPP_APIKEY), free for personal use, plain text to your own number.
"""
import datetime as dt
import json
import logging
import os
import re
import time
from urllib.parse import quote, quote_plus

import requests

from . import db, usage

log = logging.getLogger("radar")
GRAPH = "https://graph.facebook.com"
TWILIO = "https://api.twilio.com/2010-04-01/Accounts"
SANDBOX = "the sandbox number shown in Twilio Console → Messaging → Try it out → Send a WhatsApp message"
ATTEMPTS: list = []  # what the last send() tried: [{"provider", "ok", "detail"}], shown by the test message

# Twilio error codes -> what to fix (https://www.twilio.com/docs/api/errors)
TWILIO_HINTS = {
    20003: "Twilio rejected the login: re-copy TWILIO_ACCOUNT_SID (starts with AC) and TWILIO_AUTH_TOKEN from Twilio Console → Account info.",
    20404: "Twilio can't find that account: TWILIO_ACCOUNT_SID is wrong (it starts with AC).",
    21211: "WHATSAPP_PHONE isn't a valid number: use country code + number, e.g. 919876543210.",
    21614: "WHATSAPP_PHONE isn't a valid mobile number: use country code + number, e.g. 919876543210.",
    21910: f"From and To don't match: TWILIO_WHATSAPP_FROM must be {SANDBOX}.",
    63003: "WhatsApp can't reach WHATSAPP_PHONE: check the country code and that the number has WhatsApp.",
    63007: f"TWILIO_WHATSAPP_FROM isn't your Twilio WhatsApp sender: set it to {SANDBOX}.",
    63015: ("Your WhatsApp hasn't joined the Twilio sandbox, or the join expired (every 3 days). From the number in "
            "WHATSAPP_PHONE, send the 'join <two-words>' code shown in Twilio Console → Messaging → Try it out → "
            "Send a WhatsApp message, to the number in TWILIO_WHATSAPP_FROM. Then run the test again."),
    21654: "This Twilio WhatsApp number only sends approved message templates, not free text.",
    63016: "Outside WhatsApp's 24-hour window: send any message to the number in TWILIO_WHATSAPP_FROM on WhatsApp, then run the test again.",
    63018: "Twilio's rate limit: try again in a minute.",
    63024: "Invalid recipient: WHATSAPP_PHONE must be your WhatsApp number with country code, e.g. 919876543210.",
    63112: "Meta disabled the WhatsApp business account behind this sender.",
}


def _phone() -> str:
    return re.sub(r"[^\d]", "", os.getenv("WHATSAPP_PHONE", ""))  # international format, digits only


def _mask(s) -> str:
    """Public repo = public Actions logs: never print whole phone numbers."""
    return re.sub(r"\+?\d[\d ]{6,}\d", lambda m: m.group(0)[:3] + "…" + m.group(0)[-4:], str(s or ""))


def _note(provider: str, ok: bool, detail: str) -> bool:
    ATTEMPTS.append({"provider": provider, "ok": ok, "detail": detail})
    return ok


BOT_DAYS = 7  # queue for the phone bot if it checked in this recently; it delivers anything under 36 hours old
_BOT: dict = {}


def bot_state(refresh: bool = False) -> dict:
    """The spare-phone bot's row ({} when there's no database or no bot)."""
    if refresh or "row" not in _BOT:
        row = {}
        if db.enabled():
            try:
                row = (db.rows("wa_bot?id=eq.1&select=key_hash,last_seen,state,detail") or [{}])[0]
            except RuntimeError as ex:
                log.warning("WhatsApp phone bot status unavailable: %s", ex)
        _BOT["row"] = row
    return _BOT["row"]


def _bot_age(row) -> dt.timedelta | None:
    try:
        seen = dt.datetime.fromisoformat(str(row.get("last_seen")).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt.datetime.now(dt.timezone.utc) - seen


def _ago(age: dt.timedelta | None) -> str:
    if age is None:
        return "never"
    m = int(age.total_seconds() // 60)
    return "just now" if m < 2 else f"{m} min ago" if m < 120 else f"{m // 60} h ago" if m < 2880 else f"{m // 1440} days ago"


_CLOUD: dict = {}


def cloud_state(refresh: bool = False) -> dict:
    """The official WhatsApp API row (Settings → WhatsApp Business API); {} when off or unavailable."""
    if refresh or "row" not in _CLOUD:
        row = {}
        if db.enabled():
            try:
                row = (db.rows("wa_cloud?id=eq.1&select=enabled,last_sent,last_error,last_inbound,webhook_seen") or [{}])[0]
            except RuntimeError:
                row = {}  # table missing on an old database: just use the bots
        _CLOUD["row"] = row
    return _CLOUD["row"]


def cloud_enabled() -> bool:
    return bool(cloud_state().get("enabled"))


def bot_enabled() -> bool:
    """Queue in wa_outbox when the official API is on, or a phone/Render bot checked in this week."""
    if cloud_enabled():
        return True
    row = bot_state()
    age = _bot_age(row)
    return bool(row.get("key_hash")) and age is not None and age < dt.timedelta(days=BOT_DAYS)


def _send_bot(text: str, verify: bool = False, refs: list | None = None, kind: str = "digest") -> bool:
    row = {"body": text[:3900], "kind": "test" if verify else kind}
    if refs:
        row["refs"] = list(refs)
    try:
        rows = db.post("wa_outbox", row, prefer="return=representation")
    except RuntimeError as ex:
        log.warning("WhatsApp phone bot: couldn't queue (%s)", ex)
        return _note("Phone bot", False, "couldn't queue the message in the database")
    usage.hit("whatsapp", 1)
    who = "WhatsApp API" if cloud_enabled() else "Phone bot"
    if not verify:
        log.info("Queued WhatsApp digest for the %s", "official WhatsApp API" if cloud_enabled() else "phone bot")
        return _note(who, True, "queued for the official WhatsApp API" if cloud_enabled() else "queued for your spare phone")
    mid, deadline = (rows or [{}])[0].get("id"), time.time() + 75
    while mid and time.time() < deadline:  # the bot checks every ~15 seconds
        time.sleep(5)
        try:
            r = (db.rows(f"wa_outbox?id=eq.{mid}&select=sent_at,error,attempts") or [{}])[0]
        except RuntimeError:
            continue
        if r.get("sent_at"):
            return _note(who, True, "sent by the official WhatsApp API" if who != "Phone bot" else "sent from your spare phone")
        if (r.get("attempts") or 0) >= 5:
            return _note(who, False, f"couldn't send it: {_mask(r.get('error'))[:200]}")
    if cloud_enabled():
        c = cloud_state(refresh=True)
        return _note(who, False, "queued; WhatsApp only allows free messages for 24 hours after you message the business number, "
                                 "so a short 'reply OK' message was sent instead. Reply to it and the queue goes out."
                     + (f" Last error: {_mask(c.get('last_error'))[:160]}" if c.get("last_error") else ""))
    row = bot_state(refresh=True)
    return _note("Phone bot", False, (
        f"queued, but the spare phone hasn't sent it yet (bot last seen {_ago(_bot_age(row))}, "
        f"{row.get('state') or 'unknown'}{': ' + _mask(row.get('detail'))[:120] if row.get('detail') else ''}). "
        "Check the spare phone: Termux running, internet on. It will still go out when the phone is back."))


def meta_enabled() -> bool:
    return bool(os.getenv("WA_TOKEN") and os.getenv("WA_PHONE_ID") and _phone())


def twilio_enabled() -> bool:
    return bool(os.getenv("TWILIO_ACCOUNT_SID") and os.getenv("TWILIO_AUTH_TOKEN") and os.getenv("TWILIO_WHATSAPP_FROM") and _phone())


def callmebot_enabled() -> bool:
    return bool(_phone() and os.getenv("WHATSAPP_APIKEY"))


def enabled() -> bool:
    return bot_enabled() or meta_enabled() or twilio_enabled() or callmebot_enabled()


def twilio_missing() -> list:
    names = ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_FROM", "WHATSAPP_PHONE"]
    return [n for n in names if not os.getenv(n, "").strip()]


def checks() -> list:
    """Setup mistakes we can spot before calling anyone."""
    out, sid, phone = [], os.getenv("TWILIO_ACCOUNT_SID", "").strip(), _phone()
    if sid and not sid.startswith("AC"):
        out.append("TWILIO_ACCOUNT_SID should start with AC (the Account SID, not an API key).")
    if phone and len(phone) <= 10:
        out.append(f"WHATSAPP_PHONE has {len(phone)} digits: add the country code, e.g. 91 then your 10-digit number.")
    frm = re.sub(r"[^\d]", "", os.getenv("TWILIO_WHATSAPP_FROM", ""))
    if frm and phone and frm == phone:
        out.append(f"TWILIO_WHATSAPP_FROM is your own number: it must be Twilio's sender, {SANDBOX}.")
    return out


def one_line(text: str, limit: int = 900) -> str:
    """Template values can't hold line breaks, tabs or 4+ spaces in a row."""
    parts = [re.sub(r"\s+", " ", p).strip() for p in text.split("\n")]
    flat = " · ".join(p for p in parts if p)
    return flat if len(flat) <= limit else flat[: limit - 1].rstrip() + "…"


def _send_meta(text: str) -> bool:
    url = f"{GRAPH}/{os.getenv('WA_API_VERSION', 'v23.0')}/{os.getenv('WA_PHONE_ID')}/messages"
    body = {
        "messaging_product": "whatsapp", "to": _phone(), "type": "template",
        "template": {"name": os.getenv("WA_TEMPLATE", "job_digest"), "language": {"code": os.getenv("WA_TEMPLATE_LANG", "en")},
                     "components": [{"type": "body", "parameters": [{"type": "text", "text": one_line(text)}]}]},
    }
    try:
        r = requests.post(url, json=body, timeout=30, headers={"Authorization": f"Bearer {os.getenv('WA_TOKEN')}"})
    except requests.RequestException as ex:
        usage.hit("whatsapp", error=True)
        log.warning("WhatsApp (Meta) send failed (%s)", type(ex).__name__)
        return _note("Meta", False, f"couldn't reach Meta ({type(ex).__name__})")
    try:
        data = r.json()
    except ValueError:
        data = {}
    if r.status_code == 200 and data.get("messages"):
        usage.hit("whatsapp", 1)
        log.info("Sent WhatsApp digest (Meta)")
        return _note("Meta", True, "Meta accepted it")
    usage.hit("whatsapp", error=True)
    err = (data.get("error") or {})
    msg = _mask(str(err.get("message", r.text))[:200])
    log.warning("WhatsApp (Meta) send failed: HTTP %s %s %s", r.status_code, err.get("code", ""), msg)
    return _note("Meta", False, f"HTTP {r.status_code} {err.get('code', '')} {msg}".strip())


def _twilio_fail(code, message, status="") -> str:
    hint = TWILIO_HINTS.get(int(code)) if str(code or "").isdigit() else None
    head = f"Twilio {status + ' ' if status else ''}error {code}" if code else f"Twilio {status or 'error'}"
    return f"{head}: {hint or _mask(message)[:200]}"


def _twilio_status(sid, token, msg_sid, wait=20) -> dict:
    """Twilio accepts first and fails later (not joined, 24h window...), so poll until the message settles."""
    url, res, deadline = f"{TWILIO}/{sid}/Messages/{msg_sid}.json", {}, time.time() + wait
    while True:
        try:
            res = requests.get(url, auth=(sid, token), timeout=15).json()
        except (requests.RequestException, ValueError):
            break
        if res.get("status") in ("delivered", "read", "failed", "undelivered") or time.time() >= deadline:
            break
        time.sleep(2)
    return res


def _template_vars(sid, token, csid, text) -> dict:
    """Fill whatever {{n}} slots the template has: the digest headline, then the rest, then the app link."""
    keys = ["1"]
    try:
        r = requests.get(f"https://content.twilio.com/v1/Content/{csid}", auth=(sid, token), timeout=15)
        keys = sorted((r.json().get("variables") or {"1": ""}).keys(), key=lambda k: (len(k), k)) or keys
    except (requests.RequestException, ValueError, AttributeError):
        pass
    if len(keys) == 1:
        return {keys[0]: one_line(text)}
    lines = [ln for ln in text.split("\n") if ln.strip()]
    vals = {keys[0]: one_line(lines[0] if lines else "Seeker’s Rest", 200),
            keys[1]: one_line("\n".join(lines[1:]) or "Open Seeker’s Rest for details", 700)}
    for k in keys[2:]:
        vals[k] = os.getenv("APP_URL", "").strip() or "Seeker’s Rest"
    return vals


def _twilio_post(sid, token, data, poll) -> tuple:
    """-> (ok, status, error_code, message)."""
    try:
        r = requests.post(f"{TWILIO}/{sid}/Messages.json", data=data, auth=(sid, token), timeout=30)
    except requests.RequestException as ex:
        return False, "", "", f"couldn't reach Twilio ({type(ex).__name__})"
    try:
        res = r.json()
    except ValueError:
        res = {}
    if r.status_code not in (200, 201) or res.get("error_code"):
        code = res.get("code") or res.get("error_code") or (20003 if r.status_code == 401 else "")
        return False, f"HTTP {r.status_code}", code, res.get("message") or res.get("error_message") or r.text
    status = res.get("status", "queued")
    if poll and res.get("sid"):
        res = _twilio_status(sid, token, res["sid"]) or res
        status = res.get("status", status)
        if status in ("failed", "undelivered") or res.get("error_code"):
            return False, status, res.get("error_code") or "", res.get("error_message") or ""
    return True, status, "", ""


NEEDS_TEMPLATE = {21654, 63016, 63051}  # sender only takes approved templates / outside the 24-hour window


def _send_twilio(text: str, verify: bool = False) -> bool:
    """Full digest as free text first (works in the sandbox's 24-hour window); if Twilio says this sender or this
    moment needs an approved template and TWILIO_CONTENT_SID is set, send it as that template instead."""
    sid, token = os.getenv("TWILIO_ACCOUNT_SID", "").strip(), os.getenv("TWILIO_AUTH_TOKEN", "").strip()
    csid = os.getenv("TWILIO_CONTENT_SID", "").strip()
    frm = os.getenv("TWILIO_WHATSAPP_FROM", "").strip()
    frm = frm if frm.startswith("whatsapp:") else "whatsapp:+" + re.sub(r"[^\d]", "", frm)
    base = {"From": frm, "To": "whatsapp:+" + _phone()}
    body = text[:1450] + "\n\n↩️ Reply anything to keep these alerts coming."
    ok, status, code, msg = _twilio_post(sid, token, {**base, "Body": body}, poll=verify or bool(csid))
    how = "free text"
    if not ok and csid and str(code).isdigit() and int(code) in NEEDS_TEMPLATE:
        data = {**base, "ContentSid": csid, "ContentVariables": json.dumps(_template_vars(sid, token, csid, text))}
        ok, status, code, msg = _twilio_post(sid, token, data, poll=verify)
        how = "template"
    if ok:
        usage.hit("whatsapp", 1)
        log.info("Sent WhatsApp digest (Twilio %s, %s)", how, status)
        return _note("Twilio", True, {"delivered": f"delivered ({how})", "read": f"delivered and read ({how})"}.get(
            status, f"accepted as {how} ({status}); not confirmed delivered yet, check your WhatsApp"))
    usage.hit("whatsapp", error=True)
    detail = msg if not code and msg.startswith("couldn't") else _twilio_fail(code, msg, status)
    if str(code).isdigit() and int(code) in NEEDS_TEMPLATE and not csid:
        detail += (" → This Twilio number needs an approved template. Copy the Content SID (starts with HX) from "
                   "Twilio Console → Messaging → Try it out → Send a WhatsApp message (or Content Template Builder) "
                   "into GitHub secret TWILIO_CONTENT_SID.")
    log.warning("WhatsApp (Twilio) send failed: %s", detail)
    return _note("Twilio", False, detail)


def _send_callmebot(text: str) -> bool:
    try:
        r = requests.get("https://api.callmebot.com/whatsapp.php", timeout=40, params={
            "phone": "+" + _phone(), "text": text[:1500], "apikey": os.getenv("WHATSAPP_APIKEY", ""),
        })
    except requests.RequestException as ex:
        usage.hit("whatsapp", error=True)
        log.warning("WhatsApp send failed (%s)", type(ex).__name__)
        return _note("CallMeBot", False, f"couldn't reach CallMeBot ({type(ex).__name__})")
    ok = r.status_code == 200 and "error" not in r.text.lower()[:300]
    usage.hit("whatsapp", 1 if ok else 0, error=not ok)
    if not ok:
        log.warning("WhatsApp send failed: HTTP %s %s", r.status_code, r.text[:150])
    else:
        log.info("Sent WhatsApp digest (CallMeBot)")
    return _note("CallMeBot", ok, "sent" if ok else f"HTTP {r.status_code} {_mask(r.text[:150])}")


def send(text: str, verify: bool = False, refs: list | None = None, kind: str = "digest") -> bool:
    """Try each configured provider in turn (phone bot, Meta, Twilio, CallMeBot) until one sends.

    While WAHA or WATI alerts are set up (radar/wati.py), they are the only WhatsApp sender, at its fixed times: nothing goes out here."""
    ATTEMPTS.clear()
    from . import wati
    if wati.enabled():
        _LINKS.clear()
        log.info("WhatsApp %s held back: the 5 daily alerts (%s) are the only WhatsApp messages", kind, wati.provider().upper())
        return _note(wati.provider().upper(), False, "held back: only the 5 daily alerts are sent")
    _flush_links()
    if bot_enabled() and _send_bot(text, verify, refs, kind):
        return True
    if meta_enabled() and _send_meta(text):
        return True
    if twilio_enabled() and _send_twilio(text, verify):
        return True
    return callmebot_enabled() and _send_callmebot(text)


def report() -> str:
    """Plain-text WhatsApp status for the test message."""
    lines = [f"⚠️ {c}" for c in checks()]
    if not ATTEMPTS:
        row = bot_state()
        if row.get("key_hash"):
            lines.insert(0, f"WhatsApp: ❌ phone bot not seen for a week (last seen {_ago(_bot_age(row))}). "
                            "Open Termux on the spare phone and start it again.")
        else:
            lines.insert(0, "WhatsApp: ❌ not set up. Easiest: Settings → WhatsApp phone bot, with your spare phone.")
        return "\n".join(lines)
    ok = any(a["ok"] for a in ATTEMPTS)
    head = ["WhatsApp: " + ("✅ " if ok else "❌ ") + ("sent" if ok else "failed")]
    return "\n".join(head + [f"{'✅' if a['ok'] else '❌'} {a['provider']}: {a['detail']}" for a in ATTEMPTS] + lines)


IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
RANK = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"]
LINE = "━━━━━━━━━━━━"
LAST_REFS: list = []  # job ids of the last digest, in order: lets you answer "apply 2" on WhatsApp
APP = "https://job-radar.amplify.app"

# ------------------------------------------------------------------ short links (…/s/aB3xY9)
_LINKS: list = []


def short(url: str, app_url: str = "") -> str:
    """A ~45-character link instead of a 90–250-character one. Saved with the next send()."""
    if not url or not db.enabled():
        return url
    import secrets
    import string
    code = "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(8))  # too many to try them all
    _LINKS.append({"code": code, "url": url})
    return f"{(app_url or APP).rstrip('/')}/s/{code}"


def _flush_links() -> None:
    if not _LINKS:
        return
    try:
        db.post("short_links", list(_LINKS))
    except RuntimeError as ex:
        log.warning("Short links not saved: %s", ex)
    _LINKS.clear()


# ------------------------------------------------------------------ tidy job data
_ACRONYMS = {"mis", "ppc", "get", "scm", "qa", "qc", "hr", "mep", "cnc", "plc", "erp", "sap", "npd", "ehs", "hse", "it",
             "ai", "ml", "bi", "crm", "iot", "r&d", "oem", "ndt", "hvac", "cad", "cam", "ui", "ux", "bpo", "kpo", "gm",
             "agm", "dgm", "avp", "vp", "ceo", "coo", "cfo", "mba", "bba", "b.tech", "m.tech", "be", "me", "deo", "sme",
             "pmo", "ops", "fmcg", "ii", "iii", "iv", "nc", "tpm", "oee", "5s", "smt", "pcb", "ehs", "gst", "tds"}
_SAFE_ACRONYMS = {"mis", "ppc", "scm", "qa", "qc", "mep", "cnc", "plc", "erp", "sap", "npd", "ehs", "hse", "hvac", "oee", "tpm",
                  "deo", "fmcg", "bpo", "pmo", "crm", "r&d", "ndt", "smt", "pcb"}
_STATES = {"GJ": "Gujarat", "TN": "Tamil Nadu", "KA": "Karnataka", "MH": "Maharashtra", "DL": "Delhi", "UP": "Uttar Pradesh",
           "HR": "Haryana", "RJ": "Rajasthan", "MP": "Madhya Pradesh", "WB": "West Bengal", "TS": "Telangana",
           "TG": "Telangana", "AP": "Andhra Pradesh", "KL": "Kerala", "PB": "Punjab", "OR": "Odisha", "OD": "Odisha",
           "CH": "Chandigarh", "GA": "Goa", "BR": "Bihar", "JH": "Jharkhand", "UK": "Uttarakhand", "UT": "Uttarakhand",
           "HP": "Himachal Pradesh", "AS": "Assam", "CG": "Chhattisgarh", "CT": "Chhattisgarh", "JK": "Jammu & Kashmir",
           "AZ": "Abu Dhabi", "DU": "Dubai"}
_COUNTRIES = {"united arab emirates": "UAE", "uae": "UAE", "kingdom of saudi arabia": "Saudi Arabia", "saudi arabia": "Saudi Arabia",
              "qatar": "Qatar", "oman": "Oman", "kuwait": "Kuwait", "bahrain": "Bahrain"}


def _clean(s, n=80) -> str:
    """No stray WhatsApp formatting characters from job data. "Business Analyst_SQL_Insurance" keeps its words apart."""
    s = re.sub(r"\s{2,}", " ", re.sub(r"_+", " ", re.sub(r"[*~`]+", "", str(s or "")))).strip()
    return s if len(s) <= n else s[: n - 1].rstrip(" -,·|") + "…"


def _title(t, n=60) -> str:
    """'Walk-in || Mega Walkin Drive For Freshers || 5 days working' → 'Mega Walk-in Drive For Freshers'; ALL CAPS → Title Case."""
    t = re.sub(r"\s{2,}", " ", re.sub(r"_+", " ", re.sub(r"[*~`]+", "", str(t or "")))).strip()
    t = re.sub(r"^(?:hiring|urgent(?:ly)? (?:hiring|required)|we are hiring|opening|job opening|vacancy)\s*[:\-–|]+\s*", "", t, flags=re.I)
    parts = [p.strip() for p in re.split(r"\s*(?:\|\||\|)\s*", t) if p.strip()]
    noise = re.compile(r"^(?:walk[\s-]?in|immediate joiner[s]?|\d+ days? working|work from office|wfo|urgent|freshers? can apply)$", re.I)
    keep = [p for p in parts if not noise.match(p)] or parts
    t = keep[0] if len(keep[0]) > 12 or len(keep) == 1 else " · ".join(keep[:2])
    t = re.sub(r"\s*-\s*(?=[A-Za-z]{2,}\b)", " - ", t) if re.search(r"\s-\S|\S-\s|\w-[A-Z]{2,}\b", t) else t
    t = re.sub(r"\bwalk\s?-?\s?in\b", "Walk-in", t, flags=re.I)
    letters = re.sub(r"[^A-Za-z]", "", t)
    if letters and sum(c.isupper() for c in letters) / len(letters) > 0.8 and len(letters) > 4:
        t = " ".join(w.upper() if w.lower().strip("()/,-") in _ACRONYMS else w.capitalize() for w in t.lower().split())
    t = " ".join(w.upper() if w.lower().strip("()/,-") in _SAFE_ACRONYMS else w for w in t.split())  # 'Mis Executive' → 'MIS Executive'
    return _clean(t, n)


def _place(loc, n=34) -> str:
    """'GJ, India' → 'Gujarat'; 'Dubai, Dubai, United Arab Emirates' → 'Dubai, UAE'; 'Pune District, Maharashtra, India' → 'Pune, Maharashtra'."""
    parts, out = [p.strip() for p in str(loc or "").split(",") if p.strip()], []
    for p in parts:
        q = _STATES.get(p.upper(), p) if len(p) <= 3 else p
        q = re.sub(r"\s+district$", "", q, flags=re.I)
        q = _COUNTRIES.get(q.lower(), q)
        if q.lower() == "india" or any(q.lower() == o.lower() for o in out):
            continue
        out.append(q)
    return _clean(", ".join(out[:2]) or ("India" if parts else ""), n)


def _pay(s) -> str:
    """'₹1.2L–2.5L / year' → '₹1.2–2.5 LPA'; 'INR 20,058–22,243 / month' → '₹20k–22k/mo'; '~INR 4-7 LPA' → '≈₹4–7 LPA'."""
    s = re.sub(r"\bINR\s*", "₹", str(s or "")).replace("~", "≈").strip()
    if not s:
        return ""
    m = re.search(r"₹\s?([\d.]+)L\s*[–-]\s*([\d.]+)L\s*/\s*year", s)
    if m:
        a, b = (re.sub(r"\.0$", "", x) for x in m.groups())
        return f"₹{a}–{b} LPA"
    m = re.search(r"₹\s?([\d,]+)\s*[–-]\s*₹?\s?([\d,]+)\s*(?:/|per)\s*month", s)
    if m:
        k = lambda x: f"{round(int(x.replace(',', '')) / 1000)}k"  # noqa: E731
        return f"₹{k(m.group(1))}–{k(m.group(2))}/mo"
    s = re.sub(r"(?<=\d)\s*-\s*(?=\d)", "–", s)
    return _clean(re.sub(r"\s*LPA", " LPA", s), 26)


def _dot(score) -> str:
    return "⚪" if score is None else "🟢" if score >= 80 else "🟡" if score >= 60 else "🟠"


def _job(i: int, j, app_url: str) -> str:
    """Four lines a job:
    1️⃣ *Supervisor II, Operations*
    🟢 *90%* · CommScope · Goa
    💰 ₹2.5–5.5 LPA · 🎓 Fresher · 📧 HR · Adzuna
    👉 https://…/s/aB3xY9"""
    score = getattr(j, "ai_score", None)
    flags = getattr(j, "flags", None) or []
    lines = [f"{RANK[i] if i < len(RANK) else '▫️'} *{_title(j.title)}*"]
    meta = [f"{_dot(score)} *{score}%*" if score is not None else "⏳ scoring"]
    meta += [x for x in (_clean(j.company, 32), _place(j.location)) if x]
    lines.append(" · ".join(meta))
    exp = getattr(j, "min_experience", None)
    extras = [f"💰 {_pay(getattr(j, 'salary', '') or getattr(j, 'ai_salary', ''))}" if (getattr(j, "salary", "") or getattr(j, "ai_salary", "")) else "",
              "🚶 Walk-in" if any("Walk-in" in f for f in flags) else "",
              "🎓 Fresher" if exp == 0 else f"🧰 {exp}+ yrs" if exp else "",
              "📧 HR" if getattr(j, "emails", None) else "",
              ]
    extras = [x for x in extras if x]
    src = _clean(getattr(j, "source", ""), 16)
    if extras:  # the source only when the line has something else to say
        lines.append(" · ".join(extras + ([src] if src else [])))
    lines.append(f"👉 {short(f'{app_url or APP}/jobs/{j.uid}', app_url)}")
    if i == 0 and (score or 0) >= 85 and j.company:  # one referral link a message: the best match
        lines.append("🤝 Referral → " + short("https://www.linkedin.com/search/results/people/?keywords=" + quote_plus(_clean(j.company, 60)), app_url))
    return "\n".join(lines)


def _foot(more: int, app_url: str, commands: bool = True) -> list:
    out = [LINE]
    if more:
        out.append(f"➕ *{more} more* → {short(f'{app_url or APP}/jobs?status=new&sort=new', app_url)}")
    if commands and bot_enabled():
        out.append("💬 Reply *apply 1* · *skip 2* · *more* · *help*")
    return out


def digest(jobs, total_new, app_url, when: dt.datetime | None = None, kind: str = "scan", strong: int | None = None,
           top: int = 5, name: str = "", extras: dict | None = None) -> str:
    """WhatsApp message: hourly alert (kind="scan") or the morning round-up (kind="morning")."""
    when = (when if isinstance(when, dt.datetime) else dt.datetime.now(dt.timezone.utc)).astimezone(IST)
    jobs = sorted(jobs, key=lambda j: (getattr(j, "ai_score", None) is None, -(getattr(j, "ai_score", None) or 0)))
    plural = "" if total_new == 1 else "s"
    hot = f" · 🔥 {strong} strong" if strong else ""
    if kind == "morning":
        first = (name or "").split()[0] if name else ""
        head = [f"☀️ *Good morning{', ' + first if first else ''}!*",
                f"_{when:%A, %d %B}_", "",
                f"🔎 *{total_new} new job{plural}* since yesterday{hot}"]
        x = extras or {}
        today = [f"📤 {x['applied']} sent" if x.get("applied") else "", f"📬 {x['replies']} repl{'ies' if x['replies'] != 1 else 'y'}" if x.get("replies") else "",
                 f"🎤 {x['interviews']} interview{'s' if x['interviews'] != 1 else ''} today" if x.get("interviews") else ""]
        if any(today):
            head.append("Yesterday: " + " · ".join(t for t in today if t))
        if jobs:
            head += ["", "*Today’s top picks* 👇"]
    else:
        head = [f"⚡ *{total_new} new job{plural}*{hot}", f"_Seeker’s Rest · {when:%a %d %b, %I:%M %p}_".replace(" 0", " ")]
        if jobs:
            head += ["", "*Best matches* 👇"]
    LAST_REFS[:] = [j.uid for j in jobs[:top]]
    body = [_job(i, j, app_url) for i, j in enumerate(jobs[:top])]
    more = max(0, total_new - min(top, len(jobs)))
    tail = _foot(more, app_url, bool(body))
    if kind == "morning":
        tail.append(f"💪 _{_motivation(when)}_")
    return "\n".join(head + ([""] + ["\n\n".join(body)] if body else []) + tail)


_QUOTES = ["Every application is a step closer.", "Small steps every day add up to big results.",
           "Your next opportunity could be in today’s list.", "Consistency beats intensity: apply, follow up, repeat.",
           "Rejections are redirections. Keep going.", "Today is a great day to get shortlisted.",
           "Show up, apply smart, follow up: that’s the whole game."]


def _motivation(when: dt.datetime) -> str:
    return _QUOTES[when.toordinal() % len(_QUOTES)]


def apply_update(events: dict, app_url: str) -> str:
    """WhatsApp note about this scan's applications: sent, waiting for your OK, followed up, failed. '' when nothing happened."""
    sent, drafted, failed = events.get("sent") or [], events.get("drafted") or [], events.get("failed") or []
    followed = events.get("followed") or []
    if not (sent or drafted or failed or followed):
        return ""
    out = ["📤 *Applications* · Seeker’s Rest"]
    if sent:
        out += ["", f"✅ *Sent ({len(sent)})*"]
        out += [f"• *{_title(e['title'], 50)}*{' · ' + _clean(e['company'], 30) if e.get('company') else ''}{' 📎' if e.get('cv') else ''}" for e in sent[:8]]
    if drafted:
        out += ["", f"📝 *Waiting for your OK ({len(drafted)})*"]
        for e in drafted[:6]:
            sc = e.get("score")
            link = short(f"{app_url or APP}/jobs/{e['id']}?tab=email", app_url)
            out.append(f"• *{_title(e['title'], 45)}*{' · ' + _clean(e['company'], 25) if e.get('company') else ''}"
                       f"{f' {_dot(sc)} {sc}%' if sc is not None else ''} → {link}")
    if followed:
        out += ["", f"🔁 *Followed up ({len(followed)})* · no reply after a week"]
        out += [f"• {_title(e['title'], 45)}{' · ' + _clean(e['company'], 25) if e.get('company') else ''}" for e in followed[:6]]
    if failed:
        out += ["", f"⚠️ *Couldn’t send ({len(failed)})*"]
        out += [f"• {_title(e['title'], 40)}{' · ' + _clean(e['company'], 22) if e.get('company') else ''}: _{_clean(e.get('why'), 80)}_" for e in failed[:4]]
    if drafted:
        out += ["", "_Tip: Settings → Auto-apply → Send automatically skips this step._"]
    return "\n".join(out)


def calendar_link(title: str, when: dt.datetime, details: str = "", minutes: int = 60, place: str = "") -> str:
    """One-tap 'add to Google Calendar' link (times in India time)."""
    end = when + dt.timedelta(minutes=minutes)
    q = (f"action=TEMPLATE&text={quote(title[:100])}&dates={when:%Y%m%dT%H%M%S}/{end:%Y%m%dT%H%M%S}"
         f"&ctz=Asia/Kolkata&details={quote(details[:500])}")
    return "https://calendar.google.com/calendar/render?" + q + (f"&location={quote(place[:100])}" if place else "")


def replies_update(replies: list) -> str:
    """WhatsApp alert for recruiter replies found in Gmail this scan."""
    if not replies:
        return ""
    out = ["📬 *A recruiter replied!*" if len(replies) == 1 else f"📬 *{len(replies)} recruiters replied!*"]
    for r in replies[:5]:
        tag = {"interview": "🎉 *Interview invite*", "reject": "🙁 *Not moving forward*"}.get(r.get("kind"), "💬 *New reply*")
        who = " · ".join(x for x in (_title(r.get("title"), 50), _clean(r.get("company"), 30)) if x)
        out += ["", tag, f"*{who}*", f"✉️ _{_clean(r.get('subject'), 110)}_"]
        if r.get("snippet"):
            out.append("> " + _clean(r["snippet"], 240).replace("\n", " "))
        if r.get("kind") == "interview" and r.get("when"):
            w = r["when"]
            cal = short(calendar_link(f"Interview: {r.get('title') or ''} · {r.get('company') or ''}", w, r.get("subject") or ""))
            out.append(f"📅 {w:%a %d %b, %I:%M %p}".replace(" 0", " ") + f" → add to calendar: {cal}")
        if r.get("state") == "answered":
            out += ["", "✅ *Answered for you:*", _clean(r.get("answer"), 700)]
        if r.get("open"):
            out.append("✋ They also asked: " + _clean("; ".join(r["open"][:3]), 200))
        if r.get("addr") and r.get("state") != "answered":
            out.append("📧 Reply in Gmail: " + short("https://mail.google.com/mail/u/0/#search/" + quote(f"from:{r['addr']}")))
    return "\n".join(out)


def walkins_update(jobs, app_url: str) -> str:
    """Walk-in drives found this scan, soonest first, with venue/date and a calendar link."""
    from .process import find_datetime
    items = []
    for j in jobs:
        text = f"{j.title}\n{j.description or ''}"
        when = find_datetime(text)
        venue = re.search(r"(?:venue|address|location)\s*[:\-]\s*([^\n]{8,140})", j.description or "", re.I)
        items.append((when or dt.datetime.max, j, when, venue.group(1).strip() if venue else ""))
    if not items:
        return ""
    items.sort(key=lambda x: x[0])
    out = [f"🚶 *{len(items)} walk-in drive{'s' if len(items) != 1 else ''}*", "_Go in person: carry CV, ID and certificates._", ""]
    for i, (_, j, when, venue) in enumerate(items[:6]):
        out.append(_job(i, j, app_url))
        if when:
            cal = short(calendar_link(f"Walk-in: {_title(j.title)} · {j.company}", when, f"{app_url or APP}/jobs/{j.uid}", 180, venue), app_url)
            out.append(f"📅 *{when:%a %d %b, %I:%M %p}*".replace(" 0", " ") + f" · add to calendar: {cal}")
        if venue:
            out.append(f"🗺️ {_clean(venue, 120)}")
        out.append("")
    return "\n".join(out).rstrip()


def weekly(stats: dict, app_url: str) -> str:
    """Sunday report."""
    sent, replies = stats.get("sent", 0), stats.get("replies", 0)
    rate = f"{round(100 * replies / sent)}%" if sent else "–"
    out = ["📊 *Your week* · Seeker’s Rest", "",
           f"🔎 Jobs found: *{stats.get('found', 0)}* (🔥 {stats.get('strong', 0)} strong)",
           f"📤 Applications: *{sent}* · 🔁 follow-ups: *{stats.get('followups', 0)}*",
           f"📬 Replies: *{replies}* ({rate}) · 🎉 interviews: *{stats.get('interviews', 0)}*"]
    if stats.get("top_roles"):
        out.append("🏷️ Most applied: " + ", ".join(_title(r, 30) for r in stats["top_roles"][:3]))
    if stats.get("top_cities"):
        out.append("📍 Top cities: " + ", ".join(_place(c, 20) for c in stats["top_cities"][:3]))
    tip = ("Add 2–3 more skills to your profile: more jobs will score 70%+ and qualify for auto-apply." if sent < 10 else
           "Good volume! Reply quickly to recruiters: replies within a day double interview chances." if replies else
           "No replies yet: normal in week 1–2. Follow-ups go out automatically after 6 days.")
    out += ["", f"💡 _{tip}_", f"📈 Details → {short(f'{app_url or APP}/insights', app_url)}"]
    return "\n".join(out)


def programmes_update(items: list) -> str:
    """Fresher programmes and government/PSU notices found by web search."""
    if not items:
        return ""
    out = ["🏛️ *Fresher programmes & govt openings*", "_New this week · check eligibility and last date on the official site._", ""]
    for i, it in enumerate(items[:8]):
        out.append(f"{RANK[i] if i < len(RANK) else '▫️'} *{_clean(it.get('title'), 80)}*")
        if it.get("snippet"):
            out.append(f"_{_clean(it['snippet'], 150)}_")
        out.append(f"👉 {it['link'] if len(it['link']) <= 60 else short(it['link'])}")
        out.append("")
    return "\n".join(out).rstrip()


NAUKRI_PROFILE = "https://www.naukri.com/mnjuser/profile"


def naukri_list(jobs, app_url: str, morning: bool = False) -> str:
    """Twice-daily list of strong Naukri matches to apply to in the Naukri app (one tap each)."""
    out = ["🟦 *Naukri quick-apply*", "_Tap → Apply in the Naukri app (≈10 sec). Then reply *done 1 3*._", ""]
    for i, j in enumerate(jobs[:10]):
        score = getattr(j, "ai_score", None)
        out.append(f"{RANK[i] if i < len(RANK) else f'{i + 1}.'} *{_title(j.title)}*")
        out.append(" · ".join(x for x in ((f"{_dot(score)} *{score}%*" if score is not None else ""), _clean(j.company, 30), _place(j.location)) if x))
        url = getattr(j, "url", "") or f"{app_url or APP}/jobs/{j.uid}"
        out.append(f"👉 {short(url, app_url) if len(url) > 60 else url}")
        out.append("")
    if morning:
        out += [LINE, "🔄 *30-sec profile boost:* edit your Naukri headline or re-upload your CV today to rank higher in "
                      f"recruiter searches → {NAUKRI_PROFILE}"]
    return "\n".join(out).rstrip()


# ------------------------------------------------------------------ every other app notification
_NOTE_ICON = {"jobs": "💼", "applications": "📤", "interviews": "🎤", "assistant": "💡", "system": "⚙️"}
COVERED = {"new_jobs", "auto_sent", "draft_ready", "reply", "programmes", "wa_bot_offline", "send_failed"}  # have their own message


def updates(notes: list, app_url: str) -> str:
    """App notifications that have no WhatsApp message of their own (reminders, interviews today, tips, system)."""
    items = [n for n in notes if n.get("kind") not in COVERED
             and not (n.get("kind") == "follow_up" and n.get("title", "").startswith("Followed up"))
             and not (n.get("kind") == "interview" and not n.get("title", "").startswith("Interview today"))
             and not (n.get("kind") == "daily_picks")]
    if not items:
        return ""
    out = ["🔔 *Updates* · Seeker’s Rest", ""]
    for n in items[:8]:
        icon = "🔥" if n.get("priority") == "high" else _NOTE_ICON.get(n.get("category"), "🔔")
        out.append(f"{icon} *{_clean(n.get('title'), 70)}*")
        if n.get("body"):
            out.append(f"_{_clean(n['body'], 160)}_")
        if n.get("href"):
            href = n["href"] if n["href"].startswith("http") else f"{app_url or APP}{n['href']}"
            out.append(f"👉 {short(href, app_url)}")
        out.append("")
    return "\n".join(out).rstrip()
