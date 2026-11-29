"""WhatsApp alerts through CallMeBot (free for personal use: messages to your own number only)."""
import logging
import os

import requests

log = logging.getLogger("radar")


def enabled() -> bool:
    return bool(os.getenv("WHATSAPP_PHONE") and os.getenv("WHATSAPP_APIKEY"))


def send(text: str) -> bool:
    try:
        r = requests.get("https://api.callmebot.com/whatsapp.php", timeout=40, params={
            "phone": os.getenv("WHATSAPP_PHONE", "").replace(" ", ""),
            "text": text[:1500],
            "apikey": os.getenv("WHATSAPP_APIKEY", ""),
        })
    except requests.RequestException as ex:
        log.warning("WhatsApp send failed (%s)", type(ex).__name__)
        return False
    ok = r.status_code == 200 and "error" not in r.text.lower()[:300]
    if not ok:
        log.warning("WhatsApp send failed: HTTP %s %s", r.status_code, r.text[:150])
    else:
        log.info("Sent WhatsApp digest")
    return ok


def digest(new, total_new, app_url, date_str) -> str:
    lines = [f"*Vikram’s Job Search* - {date_str}", f"{total_new} new job{'' if total_new == 1 else 's'}"]
    for j in new[:5]:
        score = f"{j.ai_score}%" if j.ai_score is not None else "-"
        lines.append(f"\n*{j.title[:70]}* ({score})\n{j.company}, {j.location}")
        if app_url:
            lines.append(f"{app_url}/jobs/{j.uid}")
    if app_url:
        lines.append(f"\nAll jobs: {app_url}")
    return "\n".join(lines)
