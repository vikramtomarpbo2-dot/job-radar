"""WhatsApp alerts.

Preferred: Meta's official WhatsApp Cloud API (WA_TOKEN + WA_PHONE_ID + WHATSAPP_PHONE). Messages the business
starts must use a template Meta has approved, so the digest goes out as the single {{1}} value of a utility
template (default name "job_digest", language "en"; change with WA_TEMPLATE / WA_TEMPLATE_LANG).
Template values may not contain line breaks, so the digest is flattened to one line.

Or Twilio (TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_WHATSAPP_FROM + WHATSAPP_PHONE). With Twilio's free
WhatsApp Sandbox, free-form messages only arrive within 24 hours of your last message to the sandbox number, and you
re-join every 3 days; so each digest ends with a nudge to reply. With an approved template, set TWILIO_CONTENT_SID
and the digest goes in as its {{1}} value instead.

Fallback: CallMeBot (WHATSAPP_PHONE + WHATSAPP_APIKEY), free for personal use, plain text to your own number.
"""
import json
import logging
import os
import re
import time

import requests

from . import usage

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


def meta_enabled() -> bool:
    return bool(os.getenv("WA_TOKEN") and os.getenv("WA_PHONE_ID") and _phone())


def twilio_enabled() -> bool:
    return bool(os.getenv("TWILIO_ACCOUNT_SID") and os.getenv("TWILIO_AUTH_TOKEN") and os.getenv("TWILIO_WHATSAPP_FROM") and _phone())


def callmebot_enabled() -> bool:
    return bool(_phone() and os.getenv("WHATSAPP_APIKEY"))


def enabled() -> bool:
    return meta_enabled() or twilio_enabled() or callmebot_enabled()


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


def _send_twilio(text: str, verify: bool = False) -> bool:
    sid, token = os.getenv("TWILIO_ACCOUNT_SID", "").strip(), os.getenv("TWILIO_AUTH_TOKEN", "").strip()
    frm = os.getenv("TWILIO_WHATSAPP_FROM", "").strip()
    frm = frm if frm.startswith("whatsapp:") else "whatsapp:+" + re.sub(r"[^\d]", "", frm)
    data = {"From": frm, "To": "whatsapp:+" + _phone()}
    if os.getenv("TWILIO_CONTENT_SID"):
        data["ContentSid"] = os.getenv("TWILIO_CONTENT_SID").strip()
        data["ContentVariables"] = json.dumps({"1": one_line(text)})
    else:  # free-form (sandbox): only delivered inside the 24-hour window, so ask for a reply to keep it open
        data["Body"] = (text[:1450] + "\n\n↩️ Reply anything to keep these alerts coming.")
    try:
        r = requests.post(f"{TWILIO}/{sid}/Messages.json", data=data, auth=(sid, token), timeout=30)
    except requests.RequestException as ex:
        usage.hit("whatsapp", error=True)
        log.warning("WhatsApp (Twilio) send failed (%s)", type(ex).__name__)
        return _note("Twilio", False, f"couldn't reach Twilio ({type(ex).__name__})")
    try:
        res = r.json()
    except ValueError:
        res = {}
    if r.status_code in (200, 201) and not res.get("error_code"):
        status = res.get("status", "queued")
        if verify and res.get("sid"):
            res = _twilio_status(sid, token, res["sid"]) or res
            status = res.get("status", status)
            if status in ("failed", "undelivered") or res.get("error_code"):
                usage.hit("whatsapp", error=True)
                detail = _twilio_fail(res.get("error_code"), res.get("error_message") or "", status)
                log.warning("WhatsApp (Twilio) %s: %s", status, detail)
                return _note("Twilio", False, detail)
        usage.hit("whatsapp", 1)
        log.info("Sent WhatsApp digest (Twilio, %s)", status)
        return _note("Twilio", True, {"delivered": "delivered", "read": "delivered and read"}.get(
            status, f"accepted ({status}); not confirmed delivered yet, check your WhatsApp"))
    usage.hit("whatsapp", error=True)
    detail = _twilio_fail(res.get("code") or (20003 if r.status_code == 401 else ""), res.get("message", r.text), f"HTTP {r.status_code}")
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


def send(text: str, verify: bool = False) -> bool:
    """Try each configured provider in turn (Meta, Twilio, CallMeBot) until one sends."""
    ATTEMPTS.clear()
    if meta_enabled() and _send_meta(text):
        return True
    if twilio_enabled() and _send_twilio(text, verify):
        return True
    return callmebot_enabled() and _send_callmebot(text)


def report() -> str:
    """Plain-text WhatsApp status for the test message."""
    lines = [f"⚠️ {c}" for c in checks()]
    if not ATTEMPTS:
        miss = twilio_missing()
        lines.insert(0, "WhatsApp: ❌ not set up. Missing GitHub secrets: " + ", ".join(miss) if miss else "WhatsApp: ❌ not sent.")
        return "\n".join(lines)
    ok = any(a["ok"] for a in ATTEMPTS)
    head = ["WhatsApp: " + ("✅ " if ok else "❌ ") + ("sent" if ok else "failed")]
    return "\n".join(head + [f"{'✅' if a['ok'] else '❌'} {a['provider']}: {a['detail']}" for a in ATTEMPTS] + lines)


def digest(new, total_new, app_url, date_str) -> str:
    lines = [f"*Seeker’s Rest* - {date_str}", f"{total_new} new job{'' if total_new == 1 else 's'}"]
    for j in new[:5]:
        score = f"{j.ai_score}%" if j.ai_score is not None else "-"
        lines.append(f"\n*{j.title[:70]}* ({score})\n{j.company}, {j.location}")
        if app_url:
            lines.append(f"{app_url}/jobs/{j.uid}")
    if app_url:
        lines.append(f"\nAll jobs: {app_url}")
    return "\n".join(lines)
