"""Format the daily digest and send it to Telegram."""
import html
import logging
import os
import re
import time

import requests

from .process import recruiter_search_url

log = logging.getLogger("radar")
LIMIT = 3900  # Telegram max is 4096 chars per message


def _e(s) -> str:
    return html.escape(str(s or ""), quote=True)


def job_block(i, j) -> str:
    lines = [f"<b>{i}. {_e(j.title[:120])}</b>"]
    line2 = [f"🏢 {_e(j.company)}" if j.company else "", f"📍 {_e(j.location)}" if j.location else ""]
    line3 = [f"🗂 {_e(j.source)}" if j.source else "", f"📅 {_e(j.posted)}" if j.posted else "",
             f"💰 {_e(j.salary)}" if j.salary else "", f"⭐ {j.score}"]
    for parts in (line2, line3):
        parts = [p for p in parts if p]
        if parts:
            lines.append(" · ".join(parts))
    contacts = [f"📧 {_e(m)}" for m in j.emails] + [f"📞 {_e(p)}" for p in j.phones]
    if contacts:
        lines.append(" · ".join(contacts))
    lines += [f"⚠️ {_e(f)}" for f in j.flags]
    links = []
    if j.url:
        links.append(f'<a href="{_e(j.url)}">Apply</a>')
    if j.company:
        links.append(f'<a href="{_e(recruiter_search_url(j.company))}">Find recruiter</a>')
    if links:
        lines.append("🔗 " + " · ".join(links))
    return "\n".join(lines)


def format_digest(shown, total_new, stats, errors, date_str) -> list[str]:
    head = [f"🎯 <b>Job Radar</b> · {_e(date_str)}"]
    if total_new:
        head.append(f"<b>{total_new} new jobs</b> · " + " · ".join(f"{_e(k)} {v}" for k, v in stats.items()))
        if len(shown) < total_new:
            head.append(f"Top {len(shown)} by match score below. All {total_new} are saved in jobs.csv.")
    else:
        head.append("No new matching jobs since the last run.")
    blocks = ["\n".join(head)] + [job_block(i, j) for i, j in enumerate(shown, 1)]
    if errors:
        blocks.append("⚠️ <b>Source problems</b>\n" + "\n".join(_e(x) for x in errors))

    msgs, cur = [], ""
    for b in blocks:
        b = b[:LIMIT]
        if cur and len(cur) + len(b) + 2 > LIMIT:
            msgs.append(cur)
            cur = b
        else:
            cur = f"{cur}\n\n{b}" if cur else b
    if cur:
        msgs.append(cur)
    return msgs


def _post(token, payload):
    try:
        return requests.post(f"https://api.telegram.org/bot{token}/sendMessage", json=payload, timeout=30)
    except requests.RequestException as ex:  # never log the URL: it contains the token
        raise RuntimeError(f"Telegram request failed ({type(ex).__name__})") from None


def send(messages):
    token, chat = os.getenv("TELEGRAM_TOKEN"), os.getenv("TELEGRAM_CHAT_ID")
    if not (token and chat):
        raise SystemExit("TELEGRAM_TOKEN / TELEGRAM_CHAT_ID not set")
    for m in messages:
        payload = {"chat_id": chat, "text": m, "parse_mode": "HTML",
                   "link_preview_options": {"is_disabled": True}}
        for _ in range(4):
            r = _post(token, payload)
            if r.status_code == 429:
                time.sleep(r.json().get("parameters", {}).get("retry_after", 5))
                continue
            if r.status_code == 400 and "parse" in r.text.lower() and "parse_mode" in payload:
                payload = {"chat_id": chat, "text": re.sub(r"<[^>]+>", "", html.unescape(m)),
                           "link_preview_options": {"is_disabled": True}}
                continue
            if not r.ok:
                try:
                    desc = r.json().get("description")
                except ValueError:
                    desc = r.text[:200]
                raise RuntimeError(f"Telegram error {r.status_code}: {desc}")
            break
        time.sleep(1)
    log.info("Sent %d Telegram message(s)", len(messages))
