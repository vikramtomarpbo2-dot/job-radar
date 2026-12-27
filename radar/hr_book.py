"""Your HR contact book: who hires for the jobs worth applying to, how to reach them, and a message ready for each.

Every scan adds the people and hiring desks from recent postings you would apply to: a mobile number or an address the employer
publishes for applicants (in the posting, in a public hiring post, on the company's website). Each gets a WhatsApp message, an
email and a follow-up of its own. They are fixed sentences filled with the job and your saved details; a skill is only named when
your CV shows it. The app lists them on the HR contacts page, and the 8 AM WhatsApp message says who to write to today.
"""
import datetime as dt
import logging
import re
from types import SimpleNamespace

from . import availability, cv, db, fields, mailer, whatsapp
from .process import FREE_MAIL, mobile

log = logging.getLogger("radar")
LOOK_BACK = 14   # days: older postings are mostly filled
PER_SCAN = 200   # new contacts written down in one scan
COLS = ("id,title,company,location,country,description,ai_score,flags,nationality_restricted,salary,min_experience,phones,emails,"
        "matched_skills,source,status")

_NAME = r"([A-Z][a-z]{2,14}(?:\s[A-Z][a-z]{1,14})?)"
_BEFORE = [re.compile(p) for p in (
    r"(?:[Cc]ontact(?: [Pp]erson)?|CONTACT(?: PERSON)?|HR(?: [Mm]anager| [Ee]xecutive| [Nn]ame| [Tt]eam)?|[Cc]all|[Ww]hats\s?[Aa]pp|[Rr]egards|[Rr]ecruiter|[Nn]ame|"
    r"[Ss]peak (?:to|with)|[Cc]onnect with|[Rr]each(?: out)?(?: to)?)\s*[:\-–,.]*\s*(?:(?:Mr|Ms|Mrs|Miss|Dr)\.?\s+)?" + _NAME + r"[^A-Za-z0-9]{0,14}(?:\(?HR\)?[^A-Za-z0-9]{0,8})?$",
    _NAME + r"\s*[(\-–,]\s*(?:HR|Recruiter|Talent|Hiring)[^0-9]{0,24}$")]
_AFTER = re.compile(r"^\W{0,3}[(\-–]\s*(?:(?:Mr|Ms|Mrs|Miss)\.?\s+)?" + _NAME + r"\b")
_NOT_A_NAME = {w for w in """contact call whatsapp number mobile phone email mail interested candidates candidate apply share resume cv now please team hiring urgent
    job jobs role india delhi mumbai pune noida gurgaon gurugram bengaluru bangalore hyderabad chennai kolkata our your the this for and with send visit walk only direct
    manager executive officer human resources resource recruitment talent company private limited address location salary interview time timing details detail person
    regards thanks thank office head sir madam also via immediate monday tuesday wednesday thursday friday saturday sunday website link click view more""".split()}
_DESK = re.compile(r"^(?:hr|hrd|jobs?|careers?|recruit|talent|hiring|resume|cv|info|admin|office|contact|sales|support|apply|team|people|work|join|enquir|inquir|mail|hello|"
                   r"accounts?|operations?|director|manager|human|staff|vacanc|placement|consult|corporate|india|global)", re.I)


def person(job: dict, raw_phone: str = "", email: str = "") -> str:
    """The recruiter's name, when the posting puts it beside the number or the address spells it out (asha.example@...). '' otherwise."""
    text = job.get("description") or ""
    at = text.find(raw_phone) if raw_phone else -1
    found = ""
    if at >= 0:
        before, after = text[max(0, at - 90):at], text[at + len(raw_phone):at + len(raw_phone) + 50]
        m = next((m for m in (rx.search(before) for rx in _BEFORE) if m), None) or _AFTER.search(after)
        found = m.group(1) if m else ""
    if not found and email:
        local, _, domain = email.partition("@")
        parts = re.split(r"[._]", local)
        if domain not in FREE_MAIL and len(parts) == 2 and all(re.fullmatch(r"[a-z]{3,14}", p) for p in parts) and not any(_DESK.match(p) for p in parts):
            found = " ".join(p.title() for p in parts)
    words = [w for w in found.split() if w.lower() not in _NOT_A_NAME]
    return " ".join(words) if words and words == found.split() else ""


def raw_number(job: dict, n: str) -> str:
    """How the posting writes this number."""
    return next((p for p in job.get("phones") or [] if mobile(p, job.get("country")) == n), "")


def _role(job: dict) -> tuple[str, str]:
    company = whatsapp._clean(job.get("company"), 60).rstrip(" .")
    role = cv.role_name(job)
    return role, f"{role or 'the role you posted'}{f' at {company}' if company else ''}"


def skills(job: dict, profile: dict, most: int = 3) -> str:
    """'I have worked with Excel, Power BI and process mapping.': what the job wants and your CV shows. '' when nothing fits."""
    source = f"{' '.join(profile.get('skills') or [])}\n{profile.get('cv_text') or ''}"
    mine = [x for x in dict.fromkeys(str(x).strip() for x in job.get("matched_skills") or []) if 2 < len(x) < 32 and cv._known(x, source)][:most]
    if not mine:
        return ""
    return f"I have worked with {', '.join(mine[:-1]) + ' and ' if len(mine) > 1 else ''}{mine[-1]}."


def _when(job: dict, profile: dict, s: dict) -> str:
    j = SimpleNamespace(country=job.get("country") or "India")
    join = cv.joining(j, profile, s) or " am available"
    return "I" + join + (" and take an online interview on any working day." if availability.away(j.country, s) else ".")


def opener(job: dict, profile: dict, s: dict, name: str = "") -> str:
    """The first WhatsApp message to the recruiter. Only facts you have saved."""
    _, at = _role(job)
    applied = job.get("status") == "applied"
    first = f"I have applied by email for {at}. Is it still open?" if applied else f"I saw your opening for {at}. Is it still open?"
    text = " ".join(x for x in (f"Hello{f' {name.split()[0]}' if name else ''}, I am {profile.get('full_name') or 'a candidate'}.", first, cv.who(profile),
                                skills(job, profile), _when(job, profile, s)) if x)
    return text if applied else f"{text} May I send you my CV here?"


def follow_up(job: dict, profile: dict, s: dict, name: str = "") -> str:
    """WhatsApp, two or three days later, when they haven't answered."""
    _, at = _role(job)
    j = SimpleNamespace(country=job.get("country") or "India")
    join = cv.joining(j, profile, s)
    return (f"Hello{f' {name.split()[0]}' if name else ''}, this is {profile.get('full_name') or 'a candidate'}. I wrote to you about {at}. "
            f"I am still interested{f' and{join}' if join else ''}. Is the position open, or is there someone else I should talk to?")


def email(job: dict, profile: dict, s: dict, name: str = "") -> tuple[str, str]:
    """(subject, body) of a plain application, for contacts the scanner hasn't written to with a CV of their own."""
    role, at = _role(job)
    who, phone = profile.get("full_name") or "", profile.get("phone") or ""
    text = " ".join(x for x in (f"I would like to apply for {f'the {role} position' if role else 'the position you advertised'}"
                                f"{at[len(role or 'the role you posted'):]}.", cv.who(profile), skills(job, profile)) if x)
    j = SimpleNamespace(country=job.get("country") or "India")
    return (cv.subject_line(f"Application for {role or 'the position'} - {who}", who),
            f"Dear {name or 'Hiring Team'},\n\n{text}\n\n{cv.closing(j, profile, s)}\n\nBest regards,\n{who}{chr(10) + phone if phone else ''}")


def entry(job: dict, profile: dict, s: dict, phone: str = "", raw_phone: str = "", address: str = "", now: dt.datetime | None = None) -> dict:
    """One line of the book."""
    name = person(job, raw_phone, address)
    subject, body = email(job, profile, s, name) if address else (None, None)
    return {"contact_key": phone or address, "name": name or None, "company": (job.get("company") or "")[:200], "role": cv.role_name(job)[:160] or (job.get("title") or "")[:160],
            "city": whatsapp._place(job.get("location"), 60) if job.get("location") else None, "country": job.get("country") or "India",
            "phone": phone or None, "email": address or None, "job_id": job["id"], "score": job.get("ai_score"), "source": job.get("source") or None,
            "whatsapp_text": opener(job, profile, s, name) if phone else None, "followup_text": follow_up(job, profile, s, name) if phone else None,
            "email_subject": subject, "email_text": body, "last_seen": db.iso(now or dt.datetime.now(dt.timezone.utc).replace(tzinfo=None))}


def update(now: dt.datetime, cfg: dict, profile: dict) -> int:
    """Adds the contacts of recent postings that aren't in the book yet, best job first. -> how many were added."""
    if not db.enabled():
        return 0
    apply_cfg, s = cfg.get("apply") or {}, availability.settings(cfg)
    try:
        base = f"jobs?select={COLS}&status=in.(new,saved,applied)&nationality_restricted=eq.false&found_at=gte.{db.iso(now - dt.timedelta(days=LOOK_BACK))}&order=id"
        jobs = {j["id"]: j for q in ("&phones=neq.{}", "&emails=neq.{}") for j in db.all_rows(base + q)}
        known = {r["contact_key"] for r in db.all_rows("hr_contacts?select=contact_key&order=contact_key")}
    except RuntimeError as ex:
        log.warning("HR contacts: %s", str(ex)[:160])
        return 0
    good = [j for j in jobs.values() if not any("scam" in f for f in (j.get("flags") or [])) and mailer.fits(SimpleNamespace(**j), apply_cfg)]
    good.sort(key=lambda j: fields.priority(SimpleNamespace(**j)), reverse=True)
    rows = []
    for j in good:
        raw, phone = next(((p, n) for p, n in ((p, mobile(p, j.get("country"))) for p in j.get("phones") or []) if n), ("", ""))
        address = mailer.recruiter_email(j.get("emails")) or ""
        key = phone or address
        if not key or key in known or len(rows) >= PER_SCAN:
            continue
        known.add(key)
        rows.append(entry(j, profile or {}, s, phone, raw, address, now))
    for i in range(0, len(rows), 50):
        try:
            db.post("hr_contacts?on_conflict=contact_key", rows[i:i + 50], "return=minimal,resolution=ignore-duplicates")
        except RuntimeError as ex:
            log.warning("HR contacts not saved: %s", str(ex)[:200])
            return i
    if rows:
        log.info("HR contacts: %d new, %d with a mobile number, %d with a name", len(rows), sum(bool(r["phone"]) for r in rows), sum(bool(r["name"]) for r in rows))
    return len(rows)


def day_numbers(now: dt.datetime) -> dict:
    """What the 8 AM report says: new contacts since yesterday, who is waiting for your message, mails and answers of the last day."""
    since = db.iso(now - dt.timedelta(hours=24))
    n = {}
    for name, query in (("new", f"hr_contacts?select=contact_key,phone&first_seen=gte.{since}&order=contact_key"),
                        ("waiting", "hr_contacts?select=contact_key&state=eq.new&phone=not.is.null&order=contact_key"),
                        ("due", f"hr_contacts?select=contact_key&state=eq.messaged&messaged_at=lte.{db.iso(now - dt.timedelta(days=3))}&order=contact_key"),
                        ("mailed", f"outbox?select=job_id&sent_at=gte.{since}&order=job_id"),
                        ("answers", f"outbox?select=job_id&replied_at=gte.{since}&order=job_id")):
        try:
            found = db.all_rows(query)
        except RuntimeError as ex:
            log.warning("HR report: %s", str(ex)[:120])
            found = []
        n[name] = len(found)
        if name == "new":
            n["numbers"] = sum(bool(r.get("phone")) for r in found)
    return n

