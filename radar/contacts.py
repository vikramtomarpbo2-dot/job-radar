"""Finds a recruiter email for good matches whose posting doesn't list one, so auto-apply can reach them.

First the company's own website (company_site.py; free, SITE_LOOKUPS companies a scan), then, with a HUNTER_API_KEY,
Hunter.io's company search (the free plan has about 25 searches a month). From Hunter only addresses that are clearly for
hiring are kept: a generic careers/jobs/HR inbox, or a named person in HR or recruiting, with high confidence and not marked
invalid. Every company is looked up at most once (results, including "nothing found", are cached in the `contacts` table and
re-checked after 60 days).
"""
import datetime as dt
import logging
import os
import re
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import requests

from . import company_site, db, fields, notify, usage, web_search
from .models import norm
from .process import pretty_phone

log = logging.getLogger("radar")
API = "https://api.hunter.io/v2/domain-search"
RECHECK_DAYS = 60
SITE_LOOKUPS = 80      # company websites read in one scan: about one in four shows an address
RECHECKS = 500         # older finds read once more in one scan (recheck)
SITE_SEARCHES = 200    # companies a day whose website is looked up on Google when it can't be guessed (about half; Serper's free credit is limited)
GENERIC_OK = re.compile(r"^(careers?|jobs?|hr|hiring|recruit\w*|talent\w*|people|resumes?|cv|apply|vacanc\w*|employment|humanresources)[._-]?\w*@", re.I)
HR_ROLE = re.compile(r"\b(hr|human resources?|recruit\w*|talent|hiring|people (?:partner|operations)|staffing)\b", re.I)


def enabled() -> bool:
    return bool(os.getenv("HUNTER_API_KEY", "").strip())


class QuotaError(RuntimeError):
    pass


def pick(emails, min_confidence: int = 80):
    """Best hiring address from Hunter's list, or None. Generic careers inboxes beat named people."""
    best = None
    for e in emails or []:
        addr = str(e.get("value") or "").strip().lower()
        conf = int(e.get("confidence") or 0)
        status = ((e.get("verification") or {}).get("status") or "").lower()
        if not addr or status == "invalid":
            continue
        if e.get("type") == "generic" and GENERIC_OK.match(addr) and conf >= min_confidence - 10:
            rank = (2, conf)
        elif (e.get("department") == "hr" or HR_ROLE.search(e.get("position") or "")) and conf >= min_confidence:
            rank = (1, conf)
        else:
            continue
        if best is None or rank > best[0]:
            name = " ".join(x for x in (e.get("first_name"), e.get("last_name")) if x) or None
            best = (rank, {"email": addr, "name": name, "position": e.get("position") or None, "confidence": conf})
    return best[1] if best else None


def lookup(company: str):
    """(domain, contact or None) for a company name. Raises QuotaError when the plan is used up or the key is bad."""
    try:
        r = requests.get(API, params={"company": company, "limit": 10}, timeout=30,
                         headers={"X-API-KEY": os.getenv("HUNTER_API_KEY", "").strip()})
    except requests.RequestException as ex:
        raise RuntimeError(f"Hunter network error ({type(ex).__name__})") from None
    if r.status_code in (401, 403, 429):
        raise QuotaError(f"Hunter refused the search (HTTP {r.status_code}): {r.text[:160]}")
    if r.status_code == 400:  # company it can't resolve to a domain
        return None, None
    if r.status_code >= 300:
        raise RuntimeError(f"Hunter error HTTP {r.status_code}: {r.text[:160]}")
    data = (r.json() or {}).get("data") or {}
    contact = pick(data.get("emails"))
    usage.hit("hunter", 1 if contact else 0)
    return data.get("domain"), contact


def account():
    """Searches used and left this month on the Hunter plan (free call)."""
    try:
        r = requests.get("https://api.hunter.io/v2/account", timeout=20, headers={"X-API-KEY": os.getenv("HUNTER_API_KEY", "").strip()})
        s = (((r.json() or {}).get("data") or {}).get("requests") or {}).get("searches") or {}
        if "available" in s:
            usage.quota("hunter", float(s["available"]) - float(s.get("used") or 0), s["available"], "searches/month")
    except (requests.RequestException, ValueError, TypeError, AttributeError):
        pass


def recheck(now: dt.datetime) -> int:
    """Addresses that the finder's older, weaker rules took from company websites: reads those websites once more. An address that the site
    doesn't show its visitors is replaced by the one it does show, or by nothing, in the postings and in the mails still waiting.
    -> how many were wrong."""
    try:
        old = db.all_rows(f"contacts?select=company_key,company,domain,email&source=eq.website&confidence=in.({','.join(map(str, company_site.OLD_SURE))})"
                          "&email=not.is.null&order=company_key")[:RECHECKS]
    except RuntimeError as ex:
        log.warning("Email finder: older addresses can't be checked now: %s", str(ex)[:120])
        return 0
    if not old:
        return 0
    results = company_site.find_many([c["company"] for c in old], None, known={c["company"]: c["domain"] for c in old if c.get("domain")})

    def verdict(c):  # (address to use from now on, its confidence); an unreachable website proves nothing, so its address stays
        site, contact, _ = results.get(c["company"]) or (None, None, None)
        if contact:
            return contact["email"], contact["confidence"]
        gone = bool(site) or not c.get("domain") or company_site.not_theirs(c["company"], c["domain"])
        return (None, None) if gone else (c["email"], company_site.SURE[1])
    with ThreadPoolExecutor(16) as pool:
        verdicts = list(pool.map(verdict, old))
    rows = [{"company_key": c["company_key"], "company": c["company"], "source": "website", "checked_at": db.iso(now), "email": e, "confidence": sure}
            for c, (e, sure) in zip(old, verdicts)]
    wrong = [(c, e) for c, (e, _) in zip(old, verdicts) if e != c["email"]]
    try:
        for c, e in wrong:  # before the contacts are marked as checked: a scan that stops halfway does the rest next time
            _swap(c["email"], e)
        for i in range(0, len(rows), 50):
            db.post("contacts?on_conflict=company_key", rows[i:i + 50], "return=minimal,resolution=merge-duplicates")
    except RuntimeError as ex:
        log.warning("Email finder: the check of older addresses stopped: %s", str(ex)[:160])
    log.info("Email finder: read %d websites once more, %d addresses replaced and %d taken out", len(old), sum(bool(e) for _, e in wrong), sum(not e for _, e in wrong))
    return len(wrong)


def _swap(old: str, new: str | None) -> None:
    """In postings that got this address from a website (their own text doesn't have it), and in applications not sent yet."""
    db.patch(f'jobs?emails=eq.{{{old}}}&status=in.(new,saved)&description=not.ilike.*{old}*', {"emails": [new] if new else []})
    db.patch(f"outbox?to_email=eq.{old}&mode=eq.auto&state=in.(approved,draft)",
             {"to_email": new} if new else {"state": "skipped", "error": "Not sent: the company's website doesn't show this address"})


def find(cfg: dict, now: dt.datetime) -> list:
    """Looks up recruiter emails for the best email-less matches and fills them into the jobs.
    Returns Telegram lines describing what was found."""
    from .mailer import MY_FIELDS, fits, usable
    recheck(now)
    mine = cfg.get("rule") in MY_FIELDS
    min_score = 50 if mine else int(cfg.get("min_score", 80))
    per_day = int(cfg.get("lookups_per_day", 1)) if enabled() else 0
    if enabled():
        account()
    max_age = min(int(cfg.get("max_age_days", 21)), 14)
    try:
        jobs = db.all_rows(f"jobs?select=id,title,company,country,ai_score,flags,nationality_restricted,salary,min_experience,phones&status=in.(new,saved)&ai_score=gte.{min_score}"
                           f"&nationality_restricted=eq.false&emails=eq.{{}}&company=neq.&company=not.is.null"
                           f"&found_at=gte.{db.iso(now - dt.timedelta(days=max_age))}&order=ai_score.desc,id")
    except RuntimeError as ex:
        log.warning("Email finder: jobs unavailable: %s", ex)
        return []
    groups = {}
    for j in jobs:
        key, about = norm(j.get("company")), SimpleNamespace(**j)
        if key and (not mine or (fields.verdict(about)[0] == "own" and fits(about, cfg))):  # not for jobs you wouldn't apply to
            g = groups.setdefault(key, {"company": j["company"], "ids": [], "silent": [], "best": 0})
            g["best"] = max(g["best"], fields.priority(about))
            g["ids"].append(j["id"])
            g["silent"] += [] if j.get("phones") else [j["id"]]  # the posting shows no phone number either
    if not groups:
        return []

    day_start = (now + dt.timedelta(hours=4)).replace(hour=0, minute=0, second=0) - dt.timedelta(hours=4)
    try:
        known = {c["company_key"]: c for c in db.all_rows("contacts?select=company_key,email,phone,checked_at&order=company_key") if c["company_key"] in groups}
        used = len(db.rows(f"contacts?select=company_key&source=eq.hunter&checked_at=gte.{db.iso(day_start)}"))
        read_today = len(db.rows(f"contacts?select=company_key&source=eq.website&checked_at=gte.{db.iso(day_start)}"))
    except RuntimeError as ex:
        log.warning("Email finder: contacts table unavailable: %s", ex)
        return []

    found, recheck_before = [], db.iso(now - dt.timedelta(days=RECHECK_DAYS))
    # companies we already have an address for: fill it into their new postings (costs nothing)
    for key, c in list(known.items()):
        if c.get("email") and not usable(c["email"]):  # it bounced: see now if the website shows another one
            del known[key]
            continue
        if c.get("email") and key in groups:
            _fill(groups[key]["ids"], c["email"])
        if c.get("phone") and key in groups:
            _fill_phone(groups[key]["silent"], c["phone"])

    todo = [k for k in sorted(groups, key=lambda k: groups[k]["best"], reverse=True)
            if k not in known or (not known[k].get("email") and known[k]["checked_at"][:19] < recheck_before[:19])]
    # 1. their own website
    batch = todo[:SITE_LOOKUPS]
    search = (lambda q: web_search.search(q, tbs="", num=6)) if web_search.enabled() and read_today < SITE_SEARCHES else None
    results = company_site.find_many([groups[k]["company"] for k in batch], search) if batch else {}
    for key in batch:
        domain, contact, phone = results.get(groups[key]["company"], (None, None, None))
        if _remember(key, groups[key], domain, contact, "website", now, phone) and contact:
            found.append((groups[key], contact))
    if batch:
        log.info("Email finder: read %d company websites, %d with an address, %d with a mobile number, %d companies still to check", len(batch), len(found),
                 sum(bool(r[2]) for r in results.values()), len(todo) - len(batch))
    # 2. Hunter, for the best ones their website had nothing for
    for key in [k for k in batch if not (results.get(groups[k]["company"]) or (None, None, None))[1]][: max(0, per_day - used)]:
        try:
            domain, contact = lookup(groups[key]["company"])
        except QuotaError as ex:
            usage.hit("hunter", error=True)
            log.warning("Email finder stopped: %s", ex)
            break
        except RuntimeError as ex:
            log.warning("Email finder: %s", ex)
            break
        if _remember(key, groups[key], domain, contact, "hunter", now) and contact:
            found.append((groups[key], contact))

    if not found:
        return []
    notify.add("assistant", "contact_found", f"Found a recruiter email for {found[0][0]['company']}" + (f" and {len(found) - 1} more" if len(found) > 1 else ""),
               "; ".join(f"{g['company']}: {c['email']}" for g, c in found)[:400] + ". Auto-apply can reach them now.", f"/jobs/{found[0][0]['ids'][0]}")
    from .telegram import _e
    lines = [f"• <b>{_e(g['company'])}</b> → {_e(c['email'])}{' (' + _e(c['position']) + ')' if c.get('position') else ''}"
             for g, c in found]
    return [f"🔎 <b>Found recruiter email{'s' if len(found) > 1 else ''}</b> for good matches\n" + "\n".join(lines)]


def _remember(key, g, domain, contact, source, now, phone=None) -> bool:
    """Saves what was found (or that nothing was) and fills it into the company's postings."""
    row = {"company_key": key, "company": g["company"][:200], "domain": domain, "source": source,
           "checked_at": db.iso(now), "email": None, "name": None, "position": None, "confidence": None}
    if contact:
        row.update(contact)
    if phone:  # left out when there is none, so another source's answer doesn't wipe it
        row["phone"] = phone
    try:
        db.post("contacts?on_conflict=company_key", row, "return=minimal,resolution=merge-duplicates")
    except RuntimeError as ex:
        log.warning("Email finder: could not save %s: %s", g["company"], ex)
        return False
    if phone:
        _fill_phone(g["silent"], phone)
    if contact:
        _fill(g["ids"], contact["email"])
        log.info("Email finder: %s → %s (%s, %s%%)", g["company"], contact["email"], source, contact["confidence"])
    return True


def _fill(ids, email):
    try:
        db.patch(f"jobs?id=in.({','.join(ids)})&emails=eq.{{}}", {"emails": [email]})
    except RuntimeError as ex:
        log.warning("Email finder: could not update jobs: %s", ex)


def _fill_phone(ids, phone):
    if not ids:
        return
    try:
        db.patch(f"jobs?id=in.({','.join(ids)})&phones=eq.{{}}", {"phones": [pretty_phone(phone)]})
    except RuntimeError as ex:
        log.warning("Email finder: could not add a number to jobs: %s", ex)


def preview(cfg: dict, now: dt.datetime, n: int = 60) -> None:
    """Reads n company websites and prints what it finds; saves nothing (python main.py --mode test-contacts)."""
    rows = db.rows(f"jobs?select=title,company,ai_score,flags,nationality_restricted&status=eq.new&ai_score=gte.60&emails=eq.{{}}&company=neq."
                   f"&found_at=gte.{db.iso(now - dt.timedelta(days=5))}&order=found_at.desc&limit=600")
    names = list(dict.fromkeys(r["company"] for r in rows if fields.verdict(SimpleNamespace(**r))[0] == "own"))[:n]
    search = (lambda q: web_search.search(q, tbs="", num=6)) if web_search.enabled() else None
    found = company_site.find_many(names, search)
    for name, (site, contact, phone) in found.items():
        log.info("CONTACT %-45s %-32s %s %s", name[:45], site or "-", f"{contact['email']} ({contact['confidence']}%)" if contact else "-", phone or "")
    log.info("%d companies, %d websites, %d addresses, %d mobile numbers", len(found), *(sum(bool(r[i]) for r in found.values()) for i in range(3)))
    if web_search.enabled():
        k = now.timetuple().tm_yday * 24 + now.hour
        for j in web_search.hiring_posts(cfg, k) + web_search.hiring_posts(cfg, k + 5) + web_search.hiring_posts(cfg, k + 11):
            log.info("POST %s | %s | %s | %s", j.title, j.company or "?", j.emails, j.description[:90].replace("\n", " "))
