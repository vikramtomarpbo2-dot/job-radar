"""Job sources: JSearch (Google for Jobs), Adzuna, and your Gmail job-alert emails."""
import datetime as dt
import email
import imaplib
import logging
import os
import re
import time
from email.header import decode_header, make_header
from email.utils import parseaddr

import requests
from bs4 import BeautifulSoup

from .models import Job, canonical_url
from .process import _COUNTRY_CODES as _COUNTRY, clean

log = logging.getLogger("radar")
TIMEOUT = 30
ERRORS: list[str] = []  # shown at the bottom of the Telegram digest


class SourceError(Exception):
    pass


def _err(source: str, msg: str):
    line = f"{source}: {msg}"
    log.error(line)
    if line not in ERRORS:
        ERRORS.append(line)


def _short(text: str) -> str:
    head = (text or "")[:300].lower()
    if "<html" in head or "<!doctype" in head:
        return "server error page (site-side problem, usually temporary)"
    return re.sub(r"\s+", " ", text or "")[:150]


def _get_json(url, **kw):
    """GET returning JSON, retrying temporary failures. Errors never include keys from the URL."""
    last = ""
    for attempt in range(3):
        try:
            r = requests.get(url, timeout=TIMEOUT, **kw)
        except requests.RequestException as ex:
            last = f"network error ({type(ex).__name__})"
            time.sleep(3 * (attempt + 1))
            continue
        if r.status_code == 200:
            try:
                return r.json()
            except ValueError:
                raise SourceError("response was not JSON") from None
        last = f"HTTP {r.status_code}: {_short(r.text)}"
        if r.status_code in (429, 500, 502, 503, 504):
            time.sleep(3 * (attempt + 1))
            continue
        break
    raise SourceError(last)


def _salary(lo, hi, cur=""):
    def f(x):
        x = float(x)
        return f"{x/1e5:.1f}L" if cur in ("INR", "") and x >= 1e5 else f"{x:,.0f}"
    if lo and hi:
        return f"{cur} {f(lo)}–{f(hi)}".strip()
    if lo or hi:
        return f"{cur} {f(lo or hi)}".strip()
    return ""


# ---------------------------------------------------------------- JSearch
def fetch_jsearch(cfg) -> list[Job]:
    key = os.getenv("RAPIDAPI_KEY")
    if not key:
        log.warning("JSearch skipped: RAPIDAPI_KEY not set")
        return []
    headers = {"X-RapidAPI-Key": key, "X-RapidAPI-Host": "jsearch.p.rapidapi.com"}
    jobs = []
    for q in cfg.get("queries", []):
        params = {
            "query": q["q"],
            "num_pages": 1,
            "country": q.get("country", "in"),
            "language": cfg.get("language", "en"),
            "date_posted": cfg.get("date_posted", "3days"),
        }
        try:
            data = _get_json("https://jsearch.p.rapidapi.com/search-v2", headers=headers, params=params)
        except SourceError as ex:
            _err("JSearch", str(ex))
            continue
        payload = data.get("data")  # v2: {"jobs": [...], "cursor": ...}; v1: [...]
        rows = (payload.get("jobs") or []) if isinstance(payload, dict) else (payload or [])
        for d in rows:
            loc = ", ".join(x for x in (d.get("job_city"), d.get("job_state"), d.get("job_country")) if x)
            exp = (d.get("job_required_experience") or {}).get("required_experience_in_months")
            jobs.append(Job(
                title=d.get("job_title") or "",
                company=d.get("employer_name") or "",
                location=loc or d.get("job_location") or "",
                country=_COUNTRY.get((d.get("job_country") or "").lower(), ""),
                url=d.get("job_apply_link") or d.get("job_google_link") or "",
                source=d.get("job_publisher") or "JSearch",
                origin="jsearch",
                description=d.get("job_description") or "",
                posted=(d.get("job_posted_at_datetime_utc") or "")[:10],
                salary=_salary(d.get("job_min_salary"), d.get("job_max_salary"), d.get("job_salary_currency") or ""),
                exp_months=exp if isinstance(exp, int) else None,
            ))
        log.info("JSearch %-55s %3d jobs", q["q"][:55], len(rows))
    return jobs


# ---------------------------------------------------------------- Adzuna
def fetch_adzuna(cfg) -> list[Job]:
    app_id, app_key = os.getenv("ADZUNA_APP_ID"), os.getenv("ADZUNA_APP_KEY")
    if not (app_id and app_key):
        log.warning("Adzuna skipped: ADZUNA_APP_ID / ADZUNA_APP_KEY not set")
        return []
    jobs = []
    for q in cfg.get("queries", []):
        country = q.get("country", "in")
        params = {
            "app_id": app_id,
            "app_key": app_key,
            "what": q["what"],
            "results_per_page": cfg.get("results_per_page", 50),
            "max_days_old": cfg.get("max_days_old", 2),
            "sort_by": "date",
            "content-type": "application/json",
        }
        if q.get("where"):
            params["where"] = q["where"]
        try:
            data = _get_json(f"https://api.adzuna.com/v1/api/jobs/{country}/search/1", params=params)
        except SourceError as ex:
            _err("Adzuna", str(ex))
            continue
        rows = data.get("results") or []
        for d in rows:
            predicted = str(d.get("salary_is_predicted")) == "1"
            jobs.append(Job(
                title=d.get("title") or "",
                company=(d.get("company") or {}).get("display_name", ""),
                location=(d.get("location") or {}).get("display_name", ""),
                url=d.get("redirect_url") or "",
                source="Adzuna",
                origin="adzuna",
                description=d.get("description") or "",
                posted=(d.get("created") or "")[:10],
                salary="" if predicted else _salary(d.get("salary_min"), d.get("salary_max"), "INR" if country == "in" else ""),
            ))
        log.info("Adzuna  %-55s %3d jobs", f'{q["what"]} {q.get("where", "")} [{country}]'[:55], len(rows))
    return jobs


# ---------------------------------------------------------------- Gmail alerts
_MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
_SKIP_TEXT = re.compile(
    r"^(apply|easy apply|view|see|show|unsubscribe|manage|save|share|more|search|"
    r"jobs? (for|matching)|recommended|similar jobs|update|edit|settings|click here|here)\b", re.I)


def _patterns(cfg):
    return [(re.compile(p["match"], re.I), p["source"]) for p in cfg.get("link_patterns", [])]


def _iter_messages(cfg):
    user, pw = os.getenv("GMAIL_USER"), os.getenv("GMAIL_APP_PASSWORD")
    if not (user and pw):
        log.warning("Gmail skipped: GMAIL_USER / GMAIL_APP_PASSWORD not set")
        return
    since = dt.date.today() - dt.timedelta(days=cfg.get("days_back", 2))
    since_s = f"{since.day:02d}-{_MONTHS[since.month - 1]}-{since.year}"
    label = cfg.get("label", "JobAlerts")
    try:
        imap = imaplib.IMAP4_SSL("imap.gmail.com")
        imap.login(user, pw.replace(" ", ""))
    except (imaplib.IMAP4.error, OSError) as ex:
        _err("Gmail", f"login failed ({ex}). Check GMAIL_USER / app password.")
        return
    try:
        typ, _ = imap.select(f'"{label}"', readonly=True)  # readonly: emails stay unread
        if typ != "OK":
            _err("Gmail", f'label "{label}" not found. Create it and a filter that applies it.')
            return
        typ, data = imap.search(None, "SINCE", since_s)
        nums = data[0].split() if typ == "OK" and data and data[0] else []
        log.info("Gmail   %d alert emails since %s in %s", len(nums), since_s, label)
        for num in nums:
            typ, msg_data = imap.fetch(num, "(RFC822)")
            if typ == "OK" and msg_data and msg_data[0]:
                yield email.message_from_bytes(msg_data[0][1])
    except (imaplib.IMAP4.error, OSError) as ex:
        _err("Gmail", f"IMAP error ({ex})")
    finally:
        try:
            imap.logout()
        except Exception:
            pass


def _html_of(msg) -> str:
    for part in msg.walk():
        if part.get_content_type() == "text/html":
            payload = part.get_payload(decode=True)
            if payload:
                return payload.decode(part.get_content_charset() or "utf-8", errors="replace")
    return ""


def _links(msg):
    soup = BeautifulSoup(_html_of(msg), "html.parser")
    for a in soup.find_all("a", href=True):
        lines = [ln.strip() for ln in a.get_text("\n").split("\n") if ln.strip()]
        yield a["href"].strip(), lines


def parse_alert(msg, patterns) -> list[Job]:
    jobs, seen = [], set()
    for href, lines in _links(msg):
        src = next((name for rx, name in patterns if rx.search(href)), None)
        if not src or not lines:
            continue
        title = clean(lines[0])
        if not 4 <= len(title) <= 150 or _SKIP_TEXT.match(title):
            continue
        cu = canonical_url(href)
        if cu in seen:
            continue
        seen.add(cu)
        company = clean(lines[1]) if len(lines) > 1 and len(lines[1]) < 90 else ""
        location = clean(lines[2]) if len(lines) > 2 and len(lines[2]) < 90 else ""
        if "·" in company and not location:  # LinkedIn style "Company · City"
            company, location = (s.strip() for s in company.split("·", 1))
        jobs.append(Job(title=title, company=company, location=location, url=href, source=src, origin="gmail"))
    return jobs


def fetch_gmail(cfg) -> list[Job]:
    patterns = _patterns(cfg)
    jobs = []
    for msg in _iter_messages(cfg):
        found = parse_alert(msg, patterns)
        log.info("Gmail   %-45s %3d jobs", str(make_header(decode_header(msg.get("Subject", ""))))[:45], len(found))
        jobs += found
    return jobs


def debug_gmail(cfg):
    """Print every link in your alert emails so you can tune link_patterns in config.yaml."""
    patterns = _patterns(cfg)
    for msg in _iter_messages(cfg):
        subject = str(make_header(decode_header(msg.get("Subject", ""))))
        print(f"\n=== {parseaddr(msg.get('From', ''))[1]} | {subject}")
        for href, lines in _links(msg):
            hit = next((name for rx, name in patterns if rx.search(href)), "")
            text = " / ".join(lines)[:70]
            print(f"  {'[' + hit + ']' if hit else '[ ]':12} {text!r:72} {href[:110]}")
    if ERRORS:
        print("\n".join(ERRORS))


# ---------------------------------------------------------------- Company watchlist (public ATS job boards)
def _ats_jobs(ats: str, slug: str, company: str) -> list[Job]:
    src = f"{company} careers"
    if ats == "greenhouse":
        data = _get_json(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs", params={"content": "true"})
        return [Job(title=d.get("title", ""), company=company, location=(d.get("location") or {}).get("name", ""),
                    url=d.get("absolute_url", ""), source=src, origin="watchlist",
                    description=html_unescape(d.get("content") or ""), posted=(d.get("updated_at") or "")[:10])
                for d in data.get("jobs", [])]
    if ats == "lever":
        data = _get_json(f"https://api.lever.co/v0/postings/{slug}", params={"mode": "json"})
        return [Job(title=d.get("text", ""), company=company, location=(d.get("categories") or {}).get("location", ""),
                    url=d.get("hostedUrl", ""), source=src, origin="watchlist",
                    description=d.get("descriptionPlain") or "",
                    posted=dt.datetime.utcfromtimestamp((d.get("createdAt") or 0) / 1000).strftime("%Y-%m-%d") if d.get("createdAt") else "")
                for d in (data if isinstance(data, list) else [])]
    if ats == "ashby":
        data = _get_json(f"https://api.ashbyhq.com/posting-api/job-board/{slug}")
        return [Job(title=d.get("title", ""), company=company, location=d.get("location", ""),
                    url=d.get("jobUrl", ""), source=src, origin="watchlist",
                    description=d.get("descriptionPlain") or "", posted=(d.get("publishedAt") or "")[:10])
                for d in data.get("jobs", [])]
    if ats == "workable":
        data = _get_json(f"https://apply.workable.com/api/v1/widget/accounts/{slug}", params={"details": "true"})
        return [Job(title=d.get("title", ""), company=company,
                    location=", ".join(x for x in (d.get("city"), d.get("country")) if x),
                    url=d.get("url") or d.get("shortlink", ""), source=src, origin="watchlist",
                    description=d.get("description") or "", posted=(d.get("published_on") or "")[:10])
                for d in data.get("jobs", [])]
    if ats == "smartrecruiters":
        data = _get_json(f"https://api.smartrecruiters.com/v1/companies/{slug}/postings", params={"limit": 100})
        return [Job(title=d.get("name", ""), company=company,
                    location=", ".join(x for x in ((d.get("location") or {}).get("city"), (d.get("location") or {}).get("country")) if x),
                    url=f"https://jobs.smartrecruiters.com/{slug}/{d.get('id')}", source=src, origin="watchlist",
                    posted=(d.get("releasedDate") or "")[:10])
                for d in data.get("content", [])]
    raise SourceError(f"unknown job board type {ats}")


def html_unescape(s: str) -> str:
    import html as _html
    return _html.unescape(s)


def fetch_watchlist(entries, on_result=None) -> list[Job]:
    jobs = []
    for w in entries:
        try:
            found = _ats_jobs(w["ats"], w["slug"].strip(), w["company"])
            log.info("Watch   %-45s %3d jobs", f'{w["company"]} ({w["ats"]})', len(found))
            jobs += found
            if on_result:
                on_result(w["id"], len(found), None)
        except SourceError as ex:
            _err(f'Watchlist {w["company"]}', str(ex))
            if on_result:
                on_result(w["id"], None, str(ex)[:200])
    return jobs
