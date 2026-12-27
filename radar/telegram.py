"""Telegram: daily digest (with Apply / Save / Skip buttons when the dashboard is connected), reminders, reports."""
import html
import logging
import os
import re
import time

import requests

from .process import recruiter_search_url

log = logging.getLogger("radar")
LIMIT = 3900  # Telegram max is 4096 chars per message
BUTTON_JOBS = 6  # jobs sent as individual messages with action buttons (by the scans at 8 AM and by "Scan now")
BRIEF_JOBS = 5   # jobs in the one message of an hourly scan


def _e(s) -> str:
    return html.escape(str(s or ""), quote=True)


def app_url() -> str:
    return os.getenv("APP_URL", "").rstrip("/")


def job_block(i, j, with_links=True) -> str:
    lines = [f"<b>{i}. {_e(j.title[:120])}</b>" if i else f"<b>{_e(j.title[:120])}</b>"]
    line2 = [f"🏢 {_e(j.company)}" if j.company else "", f"📍 {_e(j.location)}" if j.location else ""]
    score = f"🤖 {j.ai_score}% match" if j.ai_score is not None else f"⭐ {j.score}"
    pay = f"💰 {_e(j.salary)}" if j.salary else (f"💰 {_e(j.ai_salary)} (AI est.)" if getattr(j, "ai_salary", "") else "")
    line3 = [score, f"🗂 {_e(j.source)}" if j.source else "", f"📅 {_e(j.posted)}" if j.posted else "", pay]
    for parts in (line2, line3):
        parts = [p for p in parts if p]
        if parts:
            lines.append(" · ".join(parts))
    if j.ai_reason:
        lines.append(f"<i>{_e(j.ai_reason)}</i>")
    if j.nationality_restricted:
        lines.append("⚠️ Restricted to nationals of a specific country")
    contacts = [f"📧 {_e(m)}" for m in j.emails] + [f"📞 {_e(p)}" for p in j.phones]
    if contacts:
        lines.append(" · ".join(contacts))
    lines += [f"⚠️ {_e(f)}" for f in j.flags]
    if with_links:
        links = []
        if j.url:
            links.append(f'<a href="{_e(j.url)}">Apply</a>')
        if app_url():
            links.append(f'<a href="{_e(app_url())}/jobs/{_e(j.uid)}">AI apply kit</a>')
        elif j.company:
            links.append(f'<a href="{_e(recruiter_search_url(j.company))}">Find recruiter</a>')
        if links:
            lines.append("🔗 " + " · ".join(links))
    return "\n".join(lines)


def job_buttons(j) -> dict:
    rows = [[{"text": "✅ Applied", "callback_data": f"a:{j.uid}"},
             {"text": "⭐ Save", "callback_data": f"s:{j.uid}"},
             {"text": "✖ Skip", "callback_data": f"x:{j.uid}"}]]
    links = [{"text": "🤖 Apply kit", "url": f"{app_url()}/jobs/{j.uid}"}]
    if j.url:
        links.append({"text": "🔗 Job posting", "url": j.url})
    rows.append(links)
    return {"inline_keyboard": rows}


def _pack(blocks) -> list[str]:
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


def _header(total_new, stats, date_str, shown_count):
    head = [f"🎯 <b>Seeker’s Rest</b> · {_e(date_str)}"]
    if total_new:
        head.append(f"<b>{total_new} new job{'' if total_new == 1 else 's'}</b> · " + " · ".join(f"{_e(k)} {v}" for k, v in stats.items()))
        if shown_count < total_new:
            where = "on your dashboard" if app_url() else "in jobs.csv"
            head.append(f"Top {shown_count} by match score below. All {total_new} are {where}.")
    else:
        head.append("No new matching jobs since the last run.")
    if app_url():
        head.append(f'<a href="{_e(app_url())}">Open dashboard</a>')
    return "\n".join(head)


def format_digest(shown, total_new, stats, errors, date_str, interactive=False) -> list:
    """Returns messages: plain strings, or (text, reply_markup) tuples for jobs with buttons."""
    if not interactive:
        blocks = [_header(total_new, stats, date_str, len(shown))] + [job_block(i, j) for i, j in enumerate(shown, 1)]
        if errors:
            blocks.append("⚠️ <b>Source problems</b>\n" + "\n".join(_e(x) for x in errors))
        return _pack(blocks)

    msgs: list = [_header(total_new, stats, date_str, len(shown))]
    for j in shown[:BUTTON_JOBS]:
        msgs.append((job_block(None, j, with_links=False), job_buttons(j)))
    rest = shown[BUTTON_JOBS:]
    if rest:
        lines = ["<b>More new matches</b>"] + [
            f'• <a href="{_e(app_url())}/jobs/{_e(j.uid)}">{_e(j.title[:80])}</a>'
            f'{" — " + _e(j.company) if j.company else ""}{f" ({j.ai_score}%)" if j.ai_score is not None else ""}'
            for j in rest]
        msgs += _pack(lines[:1] + ["\n".join(lines[1:])])
    if errors:
        msgs.append("⚠️ <b>Source problems</b>\n" + "\n".join(_e(x) for x in errors))
    return msgs


def brief(shown, total_new, stats, date_str) -> str:
    """An hourly scan's one message: how many, and the best five as links. A message for every job, every hour, was over 200 a day."""
    app = app_url()
    lines = [f"🎯 <b>{total_new} new job{'' if total_new == 1 else 's'}</b> · {_e(date_str)}", _e(" · ".join(f"{k} {v}" for k, v in stats.items()))]
    lines += [f'{i}. <a href="{_e(app)}/jobs/{_e(j.uid)}">{_e(j.title[:80])}</a>{" — " + _e(j.company[:40]) if j.company else ""}'
              f'{f" ({j.ai_score}%)" if j.ai_score is not None else ""}' for i, j in enumerate(shown[:BRIEF_JOBS], 1)]
    return "\n".join(lines + [f'<a href="{_e(app)}/jobs?status=new&amp;sort=new">All new jobs</a>'])


def _api(token, method, payload):
    try:
        return requests.post(f"https://api.telegram.org/bot{token}/{method}", json=payload, timeout=30)
    except requests.RequestException as ex:  # never log the URL: it contains the token
        raise RuntimeError(f"Telegram request failed ({type(ex).__name__})") from None


def _post(token, payload):
    return _api(token, "sendMessage", payload)


def creds():
    token, chat = os.getenv("TELEGRAM_TOKEN"), os.getenv("TELEGRAM_CHAT_ID")
    if not (token and chat):
        raise SystemExit("TELEGRAM_TOKEN / TELEGRAM_CHAT_ID not set")
    return token, chat


def send(messages, silent=False):
    """silent=True delivers without sound or vibration (used for night-time scans)."""
    token, chat = creds()
    for m in messages:
        text, markup = (m if isinstance(m, tuple) else (m, None))
        payload = {"chat_id": chat, "text": text, "parse_mode": "HTML", "link_preview_options": {"is_disabled": True},
                   "disable_notification": silent}
        if markup:
            payload["reply_markup"] = markup
        for _ in range(4):
            r = _post(token, payload)
            if r.status_code == 429:
                time.sleep(r.json().get("parameters", {}).get("retry_after", 5))
                continue
            if r.status_code == 400 and "parse" in r.text.lower() and "parse_mode" in payload:
                payload = {k: v for k, v in payload.items() if k != "parse_mode"}
                payload["text"] = re.sub(r"<[^>]+>", "", html.unescape(text))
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


def set_webhook(url: str, secret: str) -> bool:
    """Points button presses at the dashboard. Safe to call every run."""
    token, _ = creds()
    r = _api(token, "setWebhook", {"url": url, "secret_token": secret, "allowed_updates": ["callback_query"],
                                   "drop_pending_updates": False})
    ok = r.ok and r.json().get("ok")
    if not ok:
        log.warning("Telegram setWebhook failed: %s", r.text[:200])
    return bool(ok)


def replies(found: list) -> list:
    """What recruiters answered this scan, with the exact text that went out for you."""
    out = []
    for r in found[:8]:
        head = {"answered": "✅ Answered for you", "needs_you": "✋ <b>Needs your answer</b>"}.get(r.get("state"), "ℹ️ For your information")
        text = (f"{'🎉' if r.get('kind') == 'interview' else '📬'} <b>{_e(r.get('company') or r.get('addr') or '')}</b>: {_e(r.get('title') or '')}\n"
                f"{_e(r.get('what') or r.get('subject') or '')}\n{head}")
        if r.get("open"):
            text += "\n✋ They also asked: " + _e("; ".join(r["open"][:3]))
        if r.get("answer"):
            text += f"\n\n<i>{_e(r['answer'][:1800])}</i>"
        elif r.get("snippet"):
            text += f"\n\n“{_e(r['snippet'][:500])}”"
        out.append((text, {"inline_keyboard": [[{"text": "📧 Open in Gmail", "url": "https://mail.google.com/mail/u/0/#search/"
                                                 + __import__("urllib.parse").parse.quote(f"from:{r.get('addr', '')}")}]]}))
    return out
