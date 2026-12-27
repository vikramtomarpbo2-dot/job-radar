"""Recruiters' phone numbers from new jobs, sent to your WhatsApp: one tap opens the chat with a message ready.

Only numbers an employer publishes for applicants: in the posting, in a public hiring post, or on the company's own website
(contacts.py). Only jobs you'd apply to (mailer.fits), best match first, PER_MESSAGE an hour by day, and each number once.
WAHA says whether a number is on WhatsApp; the others are marked for a call. Needs WAHA (wati.py): a WATI template has no
room for a list.
"""
import datetime as dt
import logging
from types import SimpleNamespace
from urllib.parse import quote

import requests

from . import availability, cv, db, fields, mailer, wati, whatsapp
from .models import norm
from .process import mobile, pretty_phone

log = logging.getLogger("radar")
KIND = "hr_numbers"
PER_MESSAGE = 8
LOOK_BACK = 6   # days: what doesn't fit into one message goes out in the next hours
REMEMBER = 90   # days before a number may be sent again
HOURS = (8, 22)  # Oman time
COLS = ("id,title,company,location,country,description,ai_score,flags,nationality_restricted,salary,min_experience,phones,"
        "source,status")


def opener(job: dict, profile: dict, s: dict) -> str:
    """The first message to the recruiter, ready in the chat. Only facts you have saved."""
    role, company = cv.role_name(job) or "the role you posted", whatsapp._clean(job.get("company"), 60).rstrip(" .")
    at = f"{role}{f' at {company}' if company else ''}"
    j = SimpleNamespace(country=job.get("country") or "India")
    first = (f"I have applied by email for {at}. Is it still open?" if job.get("status") == "applied"
             else f"I saw your opening for {at}. Is it still open?")
    away = availability.away(j.country, s)
    when = "I" + (cv.joining(j, profile, s) or " am available") + (" and take an online interview on any working day." if away else ".")
    last = "" if job.get("status") == "applied" else " May I send you my CV here?"
    return " ".join(x for x in (f"Hello, I am {profile.get('full_name') or 'a candidate'}.", first, cv.who(profile), when) if x) + last


def on_whatsapp(n: str):
    """True or False as WAHA sees it, None when it can't say."""
    try:
        r = wati._waha("GET", "contacts/check-exists", params={"phone": n, "session": wati._env("WAHA_SESSION", "default")})
        found = r.json().get("numberExists") if r.status_code == 200 else None
    except (requests.RequestException, ValueError, AttributeError):
        return None
    return found if isinstance(found, bool) else None


def waiting(now: dt.datetime, apply_cfg: dict) -> list[tuple[dict, str]]:
    """Recent jobs worth applying to that show a mobile number you haven't been sent, best match first."""
    rows = db.rows(f"jobs?select={COLS}&phones=neq.{{}}&status=in.(new,saved,applied)&nationality_restricted=eq.false"
                   f"&found_at=gte.{db.iso(now - dt.timedelta(days=LOOK_BACK))}&order=ai_score.desc.nullslast,found_at.desc&limit=1000")
    rows.sort(key=lambda r: fields.priority(SimpleNamespace(**r)), reverse=True)
    sent = {str(x) for r in db.all_rows(f"wa_outbox?select=refs&kind=eq.{KIND}&created_at=gte.{db.iso(now - dt.timedelta(days=REMEMBER))}&order=id")
            for x in (r.get("refs") or [])}
    out = []
    for r in rows:
        if any("scam" in f for f in (r.get("flags") or [])) or not mailer.fits(SimpleNamespace(**r), apply_cfg):
            continue
        n = next((n for n in (mobile(p, r.get("country")) for p in r.get("phones") or []) if n and n not in sent), "")
        if n:
            sent.add(n)
            out.append((r, n))
    return out


def message(picks: list[tuple[dict, str]], profile: dict, s: dict, app_url: str = "", more: int = 0, check=on_whatsapp, site=()) -> str:
    app = (app_url or whatsapp.APP).rstrip("/")
    lines = [f"📞 *HR NUMBERS · {len(picks)} new*", "_Tap a 💬 link: the chat opens with your message ready_", wati.LINE]
    for i, (j, n) in enumerate(picks):
        here, score = check(n), j.get("ai_score")
        lines += [""] if i else []
        lines.append(f"{wati.NUMS[i]} {whatsapp._dot(score)} *{score}%*  *{whatsapp._title(j.get('title'), 60)}*" if score is not None
                     else f"{wati.NUMS[i]} *{whatsapp._title(j.get('title'), 60)}*")
        where = " · ".join(x for x in (f"🏢 {whatsapp._clean(j.get('company'), 34)}" if j.get("company") else "",
                                       f"📍 {whatsapp._place(j.get('location'), 28)}" if j.get("location") else "") if x)
        lines += [where] if where else []
        note = "company number, from its website" if n in site else ""
        lines.append(f"📱 {pretty_phone(n)}" + (f" _({note})_" if note else ""))
        if here is False:
            lines.append("☎️ Call only: this number isn't on WhatsApp")
        else:
            lines.append("💬 " + whatsapp.short(f"https://wa.me/{n}?text={quote(opener(j, profile, s))}", app))
        lines += ["📨 Your CV already went to them by email"] if j.get("status") == "applied" else []
    lines.append(wati.LINE)
    lines += [f"➕ {more} more in the next hours"] if more else []
    lines.append("⚠️ Never pay anyone for a job or an interview")
    return "\n".join(lines)


def send(now: dt.datetime, cfg: dict, profile: dict, app_url: str = "") -> int:
    """One WhatsApp message with the next numbers, during the day. -> how many numbers went out."""
    if wati.provider() != "waha" or not db.enabled() or not HOURS[0] <= (now + wati.offset()).hour < HOURS[1]:
        return 0
    try:
        found = waiting(now, cfg.get("apply") or {})
        picks = found[:PER_MESSAGE]
        if not picks:
            return 0
        keys = ",".join(dict.fromkeys(norm(j.get("company")) for j, _ in picks if norm(j.get("company"))))
        site = {r["phone"] for r in db.rows(f"contacts?select=phone&phone=not.is.null&company_key=in.({keys})")} if keys else set()
    except RuntimeError as ex:
        log.warning("HR numbers: %s", ex)
        return 0
    text = message(picks, profile or {}, availability.settings(cfg), app_url, len(found) - len(picks), site=site)
    ok, detail = wati.send(text)
    wati._record(now, ok, error=not ok)
    (log.info if ok else log.warning)("HR numbers: %d sent, %d waiting (%s)", len(picks) if ok else 0, len(found) - len(picks) if ok else len(found), detail)
    if ok:
        wati._remember(now, text, [n for _, n in picks], KIND)
    return len(picks) if ok else 0
