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
from types import SimpleNamespace

import requests

from . import company_site, db, fields, notify, usage, web_search
from .models import norm

log = logging.getLogger("radar")
API = "https://api.hunter.io/v2/domain-search"
RECHECK_DAYS = 60
SITE_LOOKUPS = 12      # company websites read in one scan
SITE_SEARCHES = 40     # Google searches a day for websites that can't be guessed (Serper's free credit is limited)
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


def find(cfg: dict, now: dt.datetime) -> list:
    """Looks up recruiter emails for the best email-less matches and fills them into the jobs.
    Returns Telegram lines describing what was found."""
    from .mailer import MY_FIELDS
    mine = cfg.get("rule") in MY_FIELDS
    min_score = 50 if mine else int(cfg.get("min_score", 80))
    per_day = int(cfg.get("lookups_per_day", 1)) if enabled() else 0
    if enabled():
        account()
    max_age = min(int(cfg.get("max_age_days", 21)), 14)
    try:
        jobs = db.rows(f"jobs?select=id,title,company,ai_score,flags,nationality_restricted&status=in.(new,saved)&ai_score=gte.{min_score}"
                       f"&nationality_restricted=eq.false&emails=eq.{{}}&company=neq.&company=not.is.null"
                       f"&found_at=gte.{db.iso(now - dt.timedelta(days=max_age))}&order=ai_score.desc&limit=400")
    except RuntimeError as ex:
        log.warning("Email finder: jobs unavailable: %s", ex)
        return []
    groups = {}
    for j in jobs:
        key = norm(j.get("company"))
        if key and (not mine or fields.verdict(SimpleNamespace(**j))[0] == "own"):
            groups.setdefault(key, {"company": j["company"], "ids": [], "best": j.get("ai_score") or 0})["ids"].append(j["id"])
    if not groups:
        return []

    day_start = (now + dt.timedelta(hours=4)).replace(hour=0, minute=0, second=0) - dt.timedelta(hours=4)
    try:
        known = {}
        keys = list(groups)
        for i in range(0, len(keys), 100):
            for c in db.rows(f"contacts?select=company_key,email,checked_at&company_key=in.({','.join(keys[i:i + 100])})"):
                known[c["company_key"]] = c
        used = len(db.rows(f"contacts?select=company_key&source=eq.hunter&checked_at=gte.{db.iso(day_start)}"))
        read_today = len(db.rows(f"contacts?select=company_key&source=eq.website&checked_at=gte.{db.iso(day_start)}"))
    except RuntimeError as ex:
        log.warning("Email finder: contacts table unavailable: %s", ex)
        return []

    found, recheck_before = [], db.iso(now - dt.timedelta(days=RECHECK_DAYS))
    # companies we already have an address for: fill it into their new postings (costs nothing)
    for key, c in known.items():
        if c.get("email") and key in groups:
            _fill(groups[key]["ids"], c["email"])

    todo = [k for k in sorted(groups, key=lambda k: groups[k]["best"], reverse=True)
            if k not in known or (not known[k].get("email") and known[k]["checked_at"][:19] < recheck_before[:19])]
    # 1. their own website
    batch = todo[:SITE_LOOKUPS]
    search = (lambda q: web_search.search(q, tbs="", num=6)) if web_search.enabled() and read_today < SITE_SEARCHES else None
    results = company_site.find_many([groups[k]["company"] for k in batch], search) if batch else {}
    for key in batch:
        domain, contact = results.get(groups[key]["company"], (None, None))
        if _remember(key, groups[key], domain, contact, "website", now) and contact:
            found.append((groups[key], contact))
    if batch:
        log.info("Email finder: read %d company websites, %d with an address, %d companies still to check", len(batch), len(found), len(todo) - len(batch))
    # 2. Hunter, for the best ones their website had nothing for
    for key in [k for k in batch if not (results.get(groups[k]["company"]) or (None, None))[1]][: max(0, per_day - used)]:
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


def _remember(key, g, domain, contact, source, now) -> bool:
    """Saves what was found (or that nothing was) and fills the address into the company's postings."""
    row = {"company_key": key, "company": g["company"][:200], "domain": domain, "source": source,
           "checked_at": db.iso(now), "email": None, "name": None, "position": None, "confidence": None}
    if contact:
        row.update(contact)
    try:
        db.post("contacts?on_conflict=company_key", row, "return=minimal,resolution=merge-duplicates")
    except RuntimeError as ex:
        log.warning("Email finder: could not save %s: %s", g["company"], ex)
        return False
    if contact:
        _fill(g["ids"], contact["email"])
        log.info("Email finder: %s → %s (%s, %s%%)", g["company"], contact["email"], source, contact["confidence"])
    return True


def _fill(ids, email):
    try:
        db.patch(f"jobs?id=in.({','.join(ids)})&emails=eq.{{}}", {"emails": [email]})
    except RuntimeError as ex:
        log.warning("Email finder: could not update jobs: %s", ex)


def preview(cfg: dict, now: dt.datetime, n: int = 60) -> None:
    """Reads n company websites and prints what it finds; saves nothing (python main.py --mode test-contacts)."""
    rows = db.rows(f"jobs?select=title,company,ai_score,flags,nationality_restricted&status=eq.new&ai_score=gte.60&emails=eq.{{}}&company=neq."
                   f"&found_at=gte.{db.iso(now - dt.timedelta(days=5))}&order=found_at.desc&limit=600")
    names = list(dict.fromkeys(r["company"] for r in rows if fields.verdict(SimpleNamespace(**r))[0] == "own"))[:n]
    search = (lambda q: web_search.search(q, tbs="", num=6)) if web_search.enabled() else None
    found = company_site.find_many(names, search)
    for name, (site, contact) in found.items():
        log.info("CONTACT %-45s %-32s %s", name[:45], site or "-", f"{contact['email']} ({contact['confidence']}%)" if contact else "-")
    log.info("%d companies, %d websites, %d addresses", len(found), sum(bool(s) for s, _ in found.values()), sum(bool(c) for _, c in found.values()))
    from .process import emails
    for role, city in (("Mechanical Engineer", "Pune"), ("MIS Executive", "Delhi"), ("Business Analyst", "Bangalore")):
        for q in (f"hiring {role} freshers {city} share your cv hr email linkedin post", f"urgent requirement {role} {city} send resume gmail.com",
                  f"we are hiring {role} {city} interested candidates share cv at"):
            rows = web_search.search(q)
            hits = [(r.get("link", "")[:70], emails(f"{r.get('title', '')} {r.get('snippet', '')}")[:2], (r.get("title") or "")[:60]) for r in rows]
            log.info("QUERY %s -> %d results, %d LinkedIn, %d with an email\n%s", q, len(rows), sum("linkedin.com" in h[0] for h in hits),
                     sum(bool(h[1]) for h in hits), "\n".join(f"   {h}" for h in hits if h[1]))
