"""Job sources: JSearch (Google for Jobs), Adzuna, and your Gmail job-alert emails."""
import datetime as dt
import email
import imaplib
import logging
import math
import os
import re
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from email.header import decode_header, make_header
from email.utils import parseaddr
from urllib.parse import quote

import requests
from bs4 import BeautifulSoup

from . import usage
from .models import Job, canonical_url
from .process import _COUNTRY_CODES as _COUNTRY, clean

log = logging.getLogger("radar")
TIMEOUT = 30
ERRORS: list[str] = []  # shown at the bottom of the Telegram digest
LAST_HEADERS: dict = {}  # response headers of the last _get_json call (quota info)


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
        LAST_HEADERS.clear()
        LAST_HEADERS.update({k.lower(): v for k, v in r.headers.items()})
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
            usage.hit("jsearch", error=True)
            _jsearch_quota()
            _err("JSearch", str(ex))
            continue
        payload = data.get("data")  # v2: {"jobs": [...], "cursor": ...}; v1: [...]
        rows = (payload.get("jobs") or []) if isinstance(payload, dict) else (payload or [])
        usage.hit("jsearch", len(rows))
        _jsearch_quota()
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


def _jsearch_quota():
    h = LAST_HEADERS
    if "x-ratelimit-requests-remaining" in h:
        usage.quota("jsearch", h.get("x-ratelimit-requests-remaining"), h.get("x-ratelimit-requests-limit"), "requests/month")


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
            usage.hit("adzuna", error=True)
            _err("Adzuna", str(ex))
            continue
        rows = data.get("results") or []
        usage.hit("adzuna", len(rows))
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


# ---------------------------------------------------------------- Indeed, LinkedIn, Bayt (open-source JobSpy)
# JobSpy reads the public job search pages of these boards; nothing logs in, so no account can be affected.
# Every keyword x country pair is one search; searches are spread over the eight 3-hour slots so each runs once a day.
JOBSPY_LABEL = {"indeed": "Indeed", "linkedin": "LinkedIn", "bayt": "Bayt", "glassdoor": "Glassdoor", "naukri": "Naukri"}


def _jobspy_searches(cfg):
    """(term, location, sites, results wanted by site, hours back) for each search. Built from the universal search (plan.py)
    when there is one."""
    default_sites = [s for s in cfg.get("sites", ["indeed", "linkedin"]) if s in JOBSPY_LABEL]
    if cfg.get("searches") is not None:
        return [(s["term"], s["location"], [x for x in (s.get("sites") or default_sites) if x in JOBSPY_LABEL], s.get("want") or s.get("near") or {}, s.get("hours"))
                for s in cfg["searches"] if s.get("term") and (s.get("location") or {}).get("name")]
    kws = [k.strip() for k in cfg.get("keywords", []) if str(k).strip()]
    locs = [l for l in cfg.get("locations", []) if l.get("name")]
    return [(k, l, [x for x in default_sites if x != "naukri" or (l.get("label") or l["name"]) == "India"], {}, None) for l in locs for k in kws]


_EXP_RANGE = re.compile(r"(\d+)\s*(?:-|to)\s*\d+|(\d+)\s*\+?", re.I)


def _min_years(text: str):
    m = _EXP_RANGE.search(text or "")
    if not m:
        return None
    v = int(next(g for g in m.groups() if g))
    return v if v <= 30 else None


class _Site:
    """How one site is asked in a scan: only so many searches at a time, and when it refuses it gets a break, then it is left alone."""
    AT_ONCE = {"indeed": 4, "naukri": 4, "linkedin": 1, "bayt": 1, "glassdoor": 1}
    BREAK = 25  # seconds without a question after a refusal
    ENOUGH = {"bayt": 1, "linkedin": 8}  # refusals after which it is left alone (3 otherwise). LinkedIn refuses after about ten pages
    # whatever the pause, and gives the first pages of the next search again: 14 refusals a scan were usual before there was a pause

    def __init__(self, name: str):
        self.name, self.refused, self.until, self.lock = name, 0, 0.0, threading.Lock()

    @property
    def closed(self) -> bool:
        return self.refused >= self.ENOUGH.get(self.name, 3)

    def refuse(self, why: str) -> None:
        with self.lock:
            self.refused, self.until = self.refused + 1, time.monotonic() + self.BREAK
            if self.refused == self.ENOUGH.get(self.name, 3):
                log.info("%s says no for now (%s): left alone for this run", JOBSPY_LABEL[self.name], why[:60])

    def wait(self) -> None:
        left = self.until - time.monotonic()
        if left > 0 and not self.closed:
            time.sleep(left)


_sites: dict = {}  # name -> _Site, for the whole scan: one that said no stays closed when the scan runs a second hour's searches
_REFUSAL = re.compile(r"\b(?:401|403|406|429)\b|blocked", re.I)


def fetch_jobspy(cfg, slot=None, until: float | None = None, emit=None) -> list[Job]:
    """Indeed, LinkedIn, Naukri, Bayt, Glassdoor public searches. `slot` = which part of the day's searches to run
    (cfg["slots"] parts, 8 by default, 24 in scale mode); None runs all. Every site goes through its own list at its own pace,
    so a slow one doesn't hold up the others. No new search starts after `until` (time.monotonic). emit(postings) gets them as
    they come in, instead of all at the end."""
    try:
        from jobspy import scrape_jobs
    except ImportError:
        log.warning("JobSpy not installed (pip install python-jobspy)")
        return []
    searches = _jobspy_searches(cfg)
    slots = int(cfg.get("slots", 8))
    if slot is not None:
        searches = [s for i, s in enumerate(searches) if i % slots == slot % slots]
    searches = [s for s in searches if s[2]]
    if not searches:
        return []
    want, hours = int(cfg.get("results_per_search", 40)), int(cfg.get("hours_old", 36))
    fails, attempts, skipped, jobs = Counter(), Counter(), Counter(), []
    counts, total, lock = [{} for _ in searches], [0], threading.Lock()

    def num(v):
        return None if v is None or (isinstance(v, float) and math.isnan(v)) else v

    def txt(v):  # pandas fills gaps with NaN
        return "" if num(v) is None else str(v).strip()

    def to_job(d, site, loc):
        title, url = txt(d.get("title")), txt(d.get("job_url"))
        if not title or not url:
            return None
        lo, hi, cur = num(d.get("min_amount")), num(d.get("max_amount")), txt(d.get("currency"))
        pay = _salary(lo, hi, cur) if (lo or hi) else ""
        if pay and txt(d.get("interval")):
            pay += f" / {txt(d['interval']).replace('yearly', 'year').replace('monthly', 'month')}"
        emails = d.get("emails")
        emails = [e.strip() for e in emails.split(",") if e.strip()] if isinstance(emails, str) \
            else [str(e) for e in emails] if isinstance(emails, list) else []
        exp_text = txt(d.get("experience_range"))
        years = _min_years(exp_text) if exp_text else None
        desc = txt(d.get("description"))
        if exp_text and exp_text not in desc:
            desc = f"Experience: {exp_text}\n{desc}".strip()
        return Job(title=title, company=txt(d.get("company")), location=txt(d.get("location")) or loc["name"],
                   country=loc.get("label") or loc["name"], url=url, source=JOBSPY_LABEL[site], origin="jobspy", description=desc,
                   posted=txt(d.get("date_posted"))[:10], salary=pay, emails=emails[:3], exp_months=years * 12 if years is not None else None)

    def ask(site: _Site, i: int) -> None:
        term, loc, _, wide, back = searches[i]
        name, key = site.name, "naukri_free" if site.name == "naukri" else site.name
        site.wait()
        if site.closed or (until is not None and time.monotonic() > until):
            with lock:
                skipped[name] += 1
            return
        with lock:
            attempts[name] += 1
        try:
            df = scrape_jobs(site_name=[name], search_term=term, location=loc["name"], country_indeed=loc.get("country") or loc["name"].lower(),
                             results_wanted=int((wide or {}).get(name) or want), hours_old=int(back or hours), description_format="markdown", verbose=0)
            rows = df.to_dict("records") if df is not None else []
            why = str((getattr(df, "attrs", None) or {}).get("errors", {}).get(name) or "")
        except Exception as ex:  # one search failing must not stop the others
            rows, why = [], str(ex)
            log.warning("JobSpy  %-9s %-40s failed: %s", name, f"{term} / {loc['name']}"[:40], why[:120])
        if _REFUSAL.search(why):
            site.refuse(why)
        found = [j for j in (to_job(d, name, loc) for d in rows) if j]
        usage.hit(key, len(rows), error=bool(why) and not rows)
        with lock:
            fails[name] += bool(why) and not rows
            counts[i][name] = len(rows)
            total[0] += len(found)
            if not emit:
                jobs.extend(found)
        if emit and found:
            emit(found)

    lists = {}
    for i, s in enumerate(searches):
        for name in s[2]:
            lists.setdefault(name, []).append(i)
    pools = []
    for name, todo in lists.items():
        site, pool = _sites.setdefault(name, _Site(name)), ThreadPoolExecutor(max_workers=_Site.AT_ONCE.get(name, 1))
        pools.append((pool, [pool.submit(ask, site, i) for i in todo]))
    for pool, running in pools:
        for f in running:
            f.result()
        pool.shutdown()
    for (term, loc, *_), n in zip(searches, counts):
        log.info("JobSpy  %-45s %s", f"{term} / {loc['name']}"[:45], " ".join(f"{JOBSPY_LABEL[k]} {v}" for k, v in n.items()))
    for site, k in fails.items():
        if k == attempts[site] and k >= 2:  # every search failed: worth telling you; a single miss is just noise
            _err(JOBSPY_LABEL[site], f"all {k} searches failed this run (the site may be blocking automated searches)")
    log.info("JobSpy  %d searches, %d postings%s", len(searches), total[0],
             "; not asked: " + ", ".join(f"{JOBSPY_LABEL[k]} {v}" for k, v in skipped.items()) if skipped else "")
    return jobs


# ---------------------------------------------------------------- Naukri (via an Apify scraper actor)
# Naukri has no public API. A ready-made Apify actor fetches public search results; nothing logs in to your
# Naukri account. Free Apify plan = $5/month; this actor costs $0.0008 per job, so ~6,000 jobs a month.
APIFY = "https://api.apify.com/v2"
NAUKRI_ACTOR = "srd836~naukri-jobs-scraper"
NAUKRI_PRICE = 0.0008  # USD per job returned
_EXP = re.compile(r"(\d+)\s*(?:-|to)\s*\d+\s*Yrs|(\d+)\+?\s*Yrs", re.I)


def _apify_usage(headers):
    """(used, limit) in USD for this month and the days left in it, or (None, None, None) if Apify doesn't say."""
    try:
        d = requests.get(f"{APIFY}/users/me/limits", headers=headers, timeout=30).json().get("data") or {}
        end = dt.datetime.fromisoformat(d["monthlyUsageCycle"]["endAt"][:19])
        return (float((d.get("current") or {}).get("monthlyUsageUsd")), float((d.get("limits") or {}).get("maxMonthlyUsageUsd")),
                max(1, (end - dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)).days + 1))
    except (requests.RequestException, ValueError, TypeError, AttributeError, KeyError):
        return None, None, None


def _naukri_share(used, limit, days, stop_at, searches) -> int:
    """Jobs to ask for in each of the day's searches so that the month's credit is used up evenly: what is left expires."""
    return min(100, max(10, round(max(0.0, limit * stop_at - used) / days / NAUKRI_PRICE / max(1, searches))))


def fetch_naukri(cfg, slot=None) -> list[Job]:
    """slot 0-7 = which 3-hour window this is; keywords are spread so each one runs once a day.
    slot None (manual runs) searches every keyword."""
    token = os.getenv("APIFY_TOKEN")
    if not token:
        log.warning("Naukri skipped: APIFY_TOKEN not set")
        return []
    queries = [q for q in cfg.get("queries", []) if str(q.get("keywords") or "").strip()]
    in_a_day = len(queries)
    if slot is not None:
        queries = [q for i, q in enumerate(queries) if i % 8 == slot]
    if not queries:
        log.info("Naukri: no keyword due in this time slot")
        return []
    headers = {"Authorization": f"Bearer {token}"}
    used, limit, days = _apify_usage(headers)
    if used is not None and limit:
        usage.quota("naukri", round(limit - used, 2), limit, "USD/month")
    if used is not None and limit and used >= limit * float(cfg.get("stop_at", 0.9)):
        _err("Naukri", f"paused: ${used:.2f} of your ${limit:.2f} monthly Apify credit is used. It resumes when the month resets.")
        return []
    max_jobs = max(1, min(100, int(cfg.get("max_jobs", 25))))
    if used is not None and limit:
        max_jobs = _naukri_share(used, limit, days, float(cfg.get("stop_at", 0.9)), in_a_day)
    jobs = []
    for q in queries:
        body = {"keywords": str(q["keywords"]).strip(), "maxJobs": max_jobs, "freshness": int(cfg.get("freshness", 1))}
        if q.get("location"):
            body["location"] = str(q["location"]).strip()
        exp = q.get("experience", cfg.get("experience"))
        if exp not in (None, ""):
            body["experience"] = int(exp)
        params = {"timeout": 240, "clean": "true", "format": "json", "maxItems": max_jobs,
                  "maxTotalChargeUsd": round(max_jobs * NAUKRI_PRICE * 2 + 0.05, 3)}
        try:
            r = requests.post(f"{APIFY}/acts/{NAUKRI_ACTOR}/run-sync-get-dataset-items", headers=headers,
                              params=params, json=body, timeout=290)
        except requests.RequestException as ex:
            usage.hit("naukri", error=True)
            _err("Naukri", f"request failed ({type(ex).__name__}), will retry next run")
            continue
        if not r.ok:
            usage.hit("naukri", error=True)
        if r.status_code in (401, 403):
            _err("Naukri", "Apify rejected the token. Check the APIFY_TOKEN secret.")
            break
        if r.status_code == 402:
            _err("Naukri", "Apify credit for this month is used up. It resumes when the month resets.")
            break
        if r.status_code == 408:
            _err("Naukri", f'"{body["keywords"]}" took too long; it runs again tomorrow')
            continue
        if not r.ok:
            _err("Naukri", f"HTTP {r.status_code}: {_short(r.text)}")
            continue
        try:
            rows = r.json()
        except ValueError:
            rows = []
        n_rows = len(rows) if isinstance(rows, list) else 0
        usage.hit("naukri", n_rows, amount=n_rows * NAUKRI_PRICE)
        for d in rows if isinstance(rows, list) else []:
            if not d.get("title") or not d.get("jobUrl"):
                continue
            m = _EXP.search(d.get("experience") or "")
            years = int(next(g for g in m.groups() if g)) if m else None
            extra = [f"Experience: {d['experience']}" if d.get("experience") else "",
                     f"Skills: {', '.join(d.get('skills') or [])}" if d.get("skills") else "",
                     f"Work mode: {d['workMode']}" if d.get("workMode") else ""]
            jobs.append(Job(
                title=d["title"],
                company=d.get("company") or "",
                location=", ".join(d.get("locations") or []) or "India",
                country="India",
                url=d["jobUrl"],
                source="Naukri",
                origin="naukri",
                description="\n".join([d.get("jdSnippet") or ""] + [x for x in extra if x]).strip(),
                posted=(d.get("postedDate") or "")[:10],
                salary=d.get("salary") or "",
                exp_months=years * 12 if years is not None else None,
            ))
        log.info("Naukri  %-55s %3d jobs", f'{body["keywords"]} {body.get("location", "")}'[:55], len(rows) if isinstance(rows, list) else 0)
    if used is not None:
        log.info("Apify usage this month: $%.2f of $%.2f", used, limit or 0)
    return jobs


# ---------------------------------------------------------------- Gmail alerts
_MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
_SKIP_TEXT = re.compile(
    r"^(apply|easy apply|view|see|show|unsubscribe|manage|save|share|more|search|"
    r"jobs? (for|matching)|recommended|similar jobs|update|edit|settings|click here|here)\b", re.I)


EXTRA_PATTERNS = [  # Indian and fresher job boards whose alert emails are worth reading too
    {"match": r"foundit\.in/job/|monsterindia\.com/job/", "source": "Foundit"},
    {"match": r"shine\.com/jobs/", "source": "Shine"},
    {"match": r"timesjobs\.com/job-detail", "source": "TimesJobs"},
    {"match": r"internshala\.com/(job|internship)/detail", "source": "Internshala"},
    {"match": r"apna\.co/job/", "source": "Apna"},
    {"match": r"iimjobs\.com/j/", "source": "IIMJobs"},
    {"match": r"hirist\.(com|tech)/j/", "source": "Hirist"},
    {"match": r"glassdoor\.(co\.in|com)/(job-listing|partner/jobListing)", "source": "Glassdoor"},
    {"match": r"cutshort\.io/job/", "source": "Cutshort"},
    {"match": r"instahyre\.com/job-", "source": "Instahyre"},
]


def _patterns(cfg):
    have = {p["source"] for p in cfg.get("link_patterns", [])}
    pats = list(cfg.get("link_patterns", [])) + [p for p in EXTRA_PATTERNS if p["source"] not in have]
    return [(re.compile(p["match"], re.I), p["source"]) for p in pats]


def _iter_messages(cfg):
    from .mailer import creds, creds_problem
    problem = creds_problem()
    if problem:
        _err("Gmail", problem)
        return
    user, pw = creds()
    if not (user and pw):
        log.warning("Gmail skipped: GMAIL_USER / GMAIL_APP_PASSWORD not set")
        return
    since = dt.date.today() - dt.timedelta(days=cfg.get("days_back", 2))
    since_s = f"{since.day:02d}-{_MONTHS[since.month - 1]}-{since.year}"
    label = cfg.get("label", "JobAlerts")
    try:
        imap = imaplib.IMAP4_SSL("imap.gmail.com")
        imap.login(user, pw)
    except (imaplib.IMAP4.error, OSError) as ex:
        _err("Gmail", f"login failed ({ex}). Check GMAIL_USER / app password.")
        return
    try:
        typ, _ = imap.select(f'"{label}"', readonly=True)  # readonly: emails stay unread
        if typ != "OK":  # job-alert emails are optional: no label just means you haven't set them up
            log.info('Gmail   no "%s" label yet, so no job-alert emails to read', label)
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
    usage.hit("gmail_alerts", len(jobs))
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
    slug = quote(slug, safe="")  # one path segment, whatever was typed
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
            usage.hit("watchlist", len(found))
            jobs += found
            if on_result:
                on_result(w["id"], len(found), None)
        except SourceError as ex:
            usage.hit("watchlist", error=True)
            _err(f'Watchlist {w["company"]}', str(ex))
            if on_result:
                on_result(w["id"], None, str(ex)[:200])
    return jobs
