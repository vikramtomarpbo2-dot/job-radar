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

import requests

from . import usage

log = logging.getLogger("radar")
GRAPH = "https://graph.facebook.com"


def _phone() -> str:
    return re.sub(r"[^\d]", "", os.getenv("WHATSAPP_PHONE", ""))  # international format, digits only


def meta_enabled() -> bool:
    return bool(os.getenv("WA_TOKEN") and os.getenv("WA_PHONE_ID") and _phone())


def twilio_enabled() -> bool:
    return bool(os.getenv("TWILIO_ACCOUNT_SID") and os.getenv("TWILIO_AUTH_TOKEN") and os.getenv("TWILIO_WHATSAPP_FROM") and _phone())


def callmebot_enabled() -> bool:
    return bool(_phone() and os.getenv("WHATSAPP_APIKEY"))


def enabled() -> bool:
    return meta_enabled() or twilio_enabled() or callmebot_enabled()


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
        return False
    try:
        data = r.json()
    except ValueError:
        data = {}
    if r.status_code == 200 and data.get("messages"):
        usage.hit("whatsapp", 1)
        log.info("Sent WhatsApp digest (Meta)")
        return True
    usage.hit("whatsapp", error=True)
    err = (data.get("error") or {})
    log.warning("WhatsApp (Meta) send failed: HTTP %s %s %s", r.status_code, err.get("code", ""), str(err.get("message", r.text))[:200])
    return False


def _send_twilio(text: str) -> bool:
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
        r = requests.post(f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json", data=data, auth=(sid, token), timeout=30)
    except requests.RequestException as ex:
        usage.hit("whatsapp", error=True)
        log.warning("WhatsApp (Twilio) send failed (%s)", type(ex).__name__)
        return False
    try:
        res = r.json()
    except ValueError:
        res = {}
    if r.status_code in (200, 201) and not res.get("error_code"):
        usage.hit("whatsapp", 1)
        log.info("Sent WhatsApp digest (Twilio, %s)", res.get("status", "queued"))
        return True
    usage.hit("whatsapp", error=True)
    log.warning("WhatsApp (Twilio) send failed: HTTP %s %s %s", r.status_code, res.get("code", ""), str(res.get("message", r.text))[:200])
    return False


def _send_callmebot(text: str) -> bool:
    try:
        r = requests.get("https://api.callmebot.com/whatsapp.php", timeout=40, params={
            "phone": "+" + _phone(), "text": text[:1500], "apikey": os.getenv("WHATSAPP_APIKEY", ""),
        })
    except requests.RequestException as ex:
        usage.hit("whatsapp", error=True)
        log.warning("WhatsApp send failed (%s)", type(ex).__name__)
        return False
    ok = r.status_code == 200 and "error" not in r.text.lower()[:300]
    usage.hit("whatsapp", 1 if ok else 0, error=not ok)
    if not ok:
        log.warning("WhatsApp send failed: HTTP %s %s", r.status_code, r.text[:150])
    else:
        log.info("Sent WhatsApp digest (CallMeBot)")
    return ok


def send(text: str) -> bool:
    if meta_enabled():
        return _send_meta(text)
    if twilio_enabled():
        return _send_twilio(text)
    if callmebot_enabled():
        return _send_callmebot(text)
    return False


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
