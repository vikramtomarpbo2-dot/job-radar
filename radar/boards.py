"""More job boards with a public search. Nothing logs in, no key is needed, and a board is only read where its robots.txt allows it.

  Foundit      (formerly Monster India) full postings; some show the recruiter's name and number
  Shine        full postings
  Apna         entry-level jobs in Indian cities; the posting itself is read for jobs in your fields
  Internshala  fresher jobs
  iimjobs      consulting, operations and analyst jobs, with their skills but not their text; hirist is its sister site for technology
  Himalayas    remote jobs open to India
  Amazon       its own offices and warehouses in India

Each term is searched once a day on each board (plan.py), newest first and only as far back as the last days, one request at a
time per board with a pause in between. A board that refuses is left alone for the rest of the run, and its share of the time
goes to the others. Employers' own career sites are in careers.py.
"""
import datetime as dt
import html
import json
import logging
import re
import threading
import time
import urllib.robotparser
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

import requests
from bs4 import BeautifulSoup

from . import fields, usage
from .models import Job
from .process import clean

log = logging.getLogger("radar")
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
      "Accept": "application/json, text/html;q=0.9, */*;q=0.8", "Accept-Language": "en-IN,en;q=0.9"}
DETAILS = 80  # postings opened in one hour's share to read their text, over all boards
AGAIN = 90  # seconds before a big board that showed nothing at all is asked again, twice at most (Apna's own search came and went for half an hour one night)
_robots: dict = {}
_lock = threading.Lock()


class Refused(RuntimeError):
    """The board doesn't want this right now (403, 429, or robots.txt): leave it alone for the rest of the run."""


def allowed(url: str) -> bool:
    """robots.txt of the site lets everybody read this address. No robots.txt means yes; one that can't be read means no."""
    p = urlsplit(url)
    base = f"{p.scheme}://{p.netloc}"
    with _lock:
        if base not in _robots:
            rules = urllib.robotparser.RobotFileParser()
            try:
                r = requests.get(base + "/robots.txt", headers=UA, timeout=12)
                text = r.text if r.status_code == 200 and "<html" not in r.text[:300].lower() else ""
                rules.parse(text.splitlines())
                _robots[base] = rules if r.status_code < 500 else None
            except requests.RequestException:
                _robots[base] = None
        rules = _robots[base]
    return bool(rules and rules.can_fetch("*", url))


def get(url: str, params: dict | None = None, as_json: bool = True):
    """The page or JSON at this address. Refused when the board says no, None when it has no answer this time."""
    if not allowed(url):
        raise Refused("its robots.txt closes this page")
    for attempt in range(2):
        try:
            r = requests.get(url, params=params, headers=UA, timeout=25)
        except requests.RequestException:
            time.sleep(2 * (attempt + 1))
            continue
        if r.status_code in (401, 403, 429):
            raise Refused(f"HTTP {r.status_code}")
        if r.status_code == 200:
            try:
                return r.json() if as_json else r.text
            except ValueError:
                return None
        if r.status_code < 500:
            return None
        time.sleep(2 * (attempt + 1))
    return None


def _day(ms) -> str:
    try:
        return dt.datetime.fromtimestamp(float(ms) / 1000, dt.timezone.utc).strftime("%Y-%m-%d")
    except (TypeError, ValueError, OverflowError, OSError):
        return ""


def _years(text) -> int | None:
    """Lowest number of years in "0 to 4 Yrs", "2 - 5", "Min. 3 years"."""
    m = re.search(r"\d+", str(text or ""))
    return int(m.group()) if m and int(m.group()) <= 30 else None


def _lpa(lo, hi) -> str:
    """Yearly rupees as the other sources write them: INR 4.8L–7.2L / year."""
    from .sources import _salary
    lo, hi = float(lo or 0), float(hi or 0)
    return f"{_salary(lo, hi, 'INR')} / year" if max(lo, hi) >= 60000 else ""


def _text(s) -> str:
    return clean(html.unescape(str(s or "")))


# ------------------------------------------------------------------ the boards: (jobs on this page, is there another page)
def foundit(term: str, page: int, days: int, max_years: int):
    d = get("https://www.foundit.in/home/api/searchResultsPage", {"start": page * 20, "limit": 20, "query": term, "sort": 1, "locations": "India",
                                                                  "experienceRanges": f"0~{max_years}", "jobFreshness": days}) or {}
    out = []
    for j in d.get("data") or []:
        places = [p for p in j.get("locations") or [] if (p.get("country") or "India") == "India"]
        if not places or not j.get("title"):
            continue
        lo, hi = ((j.get(k) or {}).get("absoluteValue") for k in ("minimumSalary", "maximumSalary"))
        body = _text(j.get("description"))
        if j.get("showContactDetails") and j.get("recruiterContactNumber"):  # the recruiter chose to show it
            who = _text(j.get("recruiterName"))
            body += f" Contact: {who if re.search('[A-Za-z]{2}', who) else 'recruiter'}, {j['recruiterContactNumber']}"
        years = (j.get("minimumExperience") or {}).get("years")
        out.append(Job(title=j["title"], company=j.get("companyName") or (j.get("company") or {}).get("name") or "",
                       location=", ".join(dict.fromkeys(p["city"] for p in places if p.get("city"))) or "India", country="India",
                       url="https://www.foundit.in" + j["jdUrl"] if j.get("jdUrl") else j.get("applyUrl") or "", source="Foundit", description=body,
                       posted=_day(j.get("postedAt")), salary="" if j.get("hideSalary") else _lpa(lo, hi), exp_months=years * 12 if years else None))
    total = ((d.get("meta") or {}).get("paging") or {}).get("total") or 0
    return out, (page + 1) * 20 < total


def shine(term: str, page: int, days: int, max_years: int):
    d = get("https://www.shine.com/api/v2/search/simple/", {"q": term, "page": page + 1, "sort": 1}) or {}
    out, rows = [], d.get("results") or []
    for j in rows:
        years = _years(j.get("jExp"))
        out.append(Job(title=j.get("jJT") or "", company=j.get("jCName") or "", location=", ".join(j.get("jLoc") or []) or "India", country="India",
                       url=f"https://www.shine.com/jobs/{j.get('jSlug')}", source="Shine", description=_text(j.get("jJD") or j.get("jJDT")),
                       posted=str(j.get("jPDate") or "")[:10], exp_months=years * 12 if years else None))
    fresh = [j for j in out if not j.posted or j.posted >= _since(days)]
    return fresh, bool(d.get("next")) and len(rows) >= 20 and bool(fresh)


def apna(term: str, page: int, days: int, max_years: int):
    t = get("https://apna.co/jobs", {"search": "true", "text": term, "page": page + 1}, as_json=False) or ""
    out = []
    for a in BeautifulSoup(t, "html.parser").select('a[href^="/job/"]'):
        name = a.find("h2")
        if not name:
            continue
        spans = [s.get_text(" ", strip=True) for s in a.find_all("span")]
        after = name.find_next("span")
        pay = next((s for s in spans if "₹" in s), "")
        city = a["href"].split("/")[2].replace("-", " ").replace("_", " ").title()
        place = next((s for s in spans if city.lower() in s.lower()), city)
        years = _years(next((s for s in spans if re.search(r"\byears?\b", s)), ""))
        out.append(Job(title=name.get_text(" ", strip=True), company=after.get_text(" ", strip=True) if after else "", location=place, country="India",
                       url="https://apna.co" + a["href"].split("?")[0], source="Apna", salary=f"INR {pay.replace('₹', '')} / month" if pay else "",
                       description=" · ".join(dict.fromkeys(spans)), exp_months=years * 12 if years else None))
    return out, len(out) >= 20


def internshala(term: str, page: int, days: int, max_years: int):
    slug = re.sub(r"[^a-z0-9]+", "-", term.lower()).strip("-")
    t = get(f"https://internshala.com/jobs/{slug}-jobs/" + (f"page-{page + 1}/" if page else ""), as_json=False) or ""
    out = []
    for c in BeautifulSoup(t, "html.parser").select(".individual_internship[data-href]"):
        def pick(sel, c=c):
            e = c.select_one(sel)
            return e.get_text(" ", strip=True) if e else ""
        body = clean(c.get_text(" ", strip=True))
        pay = re.search(r"₹\s*([\d,]+)(?:\s*-\s*([\d,]+))?\s*/\s*year", body)
        nums = [int(x.replace(",", "")) for x in pay.groups() if x] if pay else []
        out.append(Job(title=pick(".job-title-href") or pick("h3") or pick("h2"), company=pick(".company-name") or pick(".company_name"),
                       location=pick(".locations") or "India", country="India", url="https://internshala.com" + c["data-href"], source="Internshala",
                       salary=_lpa(nums[0], nums[-1]) if nums else "", description=body))
    return [j for j in out if j.title], len(out) >= 40


def _iim(host: str, label: str):
    def search(term: str, page: int, days: int, max_years: int):
        d = get(f"https://gladiator.{host}/job/search", {"query": term, "page": page, "size": 50, "minexp": 0, "maxexp": max_years}) or {}
        out = []
        for j in d.get("data") or []:
            if j.get("femaleCandidate"):
                continue
            co = (j.get("companyData") or {}).get("companyName") or ""
            title = re.sub(rf"^{re.escape(co.split()[0])}[^-]*-\s+", "", j.get("title") or "", flags=re.I) if co else j.get("title") or ""
            years = j.get("min")
            out.append(Job(title=title, company=co, location=", ".join(p.get("name") or "" for p in j.get("locations") or []) or "India", country="India",
                           url=j.get("jobDetailUrl") or "", source=label, posted=_day(j.get("createdTimeMs")), exp_months=years * 12 if years else None,
                           salary=_lpa((j.get("minSal") or 0) * 1e5, (j.get("maxSal") or 0) * 1e5) if not j.get("hideSal") else "",
                           description="Skills: " + ", ".join(t.get("name") or "" for t in j.get("tags") or [])))
        fresh = [j for j in out if not j.posted or j.posted >= _since(days)]
        return fresh, bool(d.get("hasMore")) and bool(fresh)
    return search


def himalayas(term: str, page: int, days: int, max_years: int):
    d = get("https://himalayas.app/jobs/api/search", {"q": term, "country": "IN", "page": page + 1}) or {}
    out = []
    for j in d.get("jobs") or []:
        pay = _lpa(j.get("minSalary"), j.get("maxSalary")) if j.get("currency") == "INR" and j.get("salaryPeriod") == "annual" else ""
        out.append(Job(title=j.get("title") or "", company=j.get("companyName") or "", location="Remote, India", country="India",
                       url=j.get("applicationLink") or j.get("guid") or "", source="Himalayas", description=_text(j.get("description")),
                       posted=_day(float(j.get("pubDate") or 0) * 1000), salary=pay))
    fresh = [j for j in out if j.posted >= _since(days)]
    return fresh, len(out) >= 20 and bool(fresh)


def amazon(term: str, page: int, days: int, max_years: int):
    d = get("https://www.amazon.jobs/en/search.json", {"normalized_country_code[]": "IND", "result_limit": 100, "offset": page * 100, "sort": "recent",
                                                      "base_query": term}) or {}
    out = []
    for j in d.get("jobs") or []:
        try:
            posted = dt.datetime.strptime(j.get("posted_date") or "", "%B %d, %Y").strftime("%Y-%m-%d")
        except ValueError:
            posted = ""
        out.append(Job(title=j.get("title") or "", company="Amazon", location=", ".join(x for x in (j.get("city"), "India") if x), country="India",
                       url="https://www.amazon.jobs" + (j.get("job_path") or ""), source="Amazon careers", posted=posted,
                       description=_text(f"{j.get('description') or ''} Basic qualifications: {j.get('basic_qualifications') or ''}")))
    fresh = [j for j in out if j.posted >= _since(days)]
    return fresh, len(out) >= 100 and len(fresh) == len(out)


def _since(days: int) -> str:
    return (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=days)).strftime("%Y-%m-%d")


# name: (label, search, pages at most, seconds between requests, days back, whether the text has to be read from the posting)
# How deep is worth it, measured on 28 December 2026 with eight terms: of 100 more postings on Apna 21 were new (down to page 10), on Shine 12
# (down to page 20), on Foundit 3 beyond page 5.
BOARDS = {
    "foundit": ("Foundit", foundit, 10, 1.0, 2, False),
    "shine": ("Shine", shine, 15, 1.0, 2, False),
    "apna": ("Apna", apna, 10, 1.5, 3, True),
    "internshala": ("Internshala", internshala, 2, 1.5, 7, False),
    "iimjobs": ("iimjobs", _iim("iimjobs.com", "iimjobs"), 2, 1.0, 10, False),
    "hirist": ("hirist", _iim("hirist.tech", "hirist"), 1, 1.0, 10, False),
    "himalayas": ("Himalayas", himalayas, 2, 1.0, 7, False),
    "amazon": ("Amazon", amazon, 1, 1.0, 7, False),
}
ONLY = {"amazon": 12, "hirist": 25}  # boards that only get the first few terms: the others bring nothing there


def posting_text(url: str) -> str:
    """The description in a posting's structured data (schema.org JobPosting), as search engines read it."""
    t = get(url, as_json=False) or ""
    for block in re.findall(r"<script[^>]*application/ld\+json[^>]*>(.*?)</script>", t, re.S | re.I):
        try:
            data = json.loads(block, strict=False)
        except ValueError:
            continue
        for d in data if isinstance(data, list) else (data.get("@graph") or [data]) if isinstance(data, dict) else []:
            if isinstance(d, dict) and d.get("@type") == "JobPosting" and d.get("description"):
                return _text(d["description"])
    return ""


def _worth_reading(j: Job) -> bool:
    return bool(fields.group(j.title)) and not fields.needs_other(j.title) and not fields.unwanted(j.title)


def fetch(cfg: dict, slot: int | None = None, known=None, until: float | None = None, emit=None) -> list[Job]:
    """This hour's part of the day's searches on every board that is on. known(keys) says which postings are saved already.
    No new page is asked for after `until` (time.monotonic). emit(postings) gets them as they come in, instead of all at the end."""
    plan = cfg.get("searches") or {}
    slots, max_years = int(cfg.get("slots", 24)), int(cfg.get("max_experience", 3))
    off = set(cfg.get("off") or [])
    jobs, left = [], [DETAILS]

    def late() -> bool:
        return until is not None and time.monotonic() > until

    def one(name: str) -> None:
        label, search, pages, pause, days, read = BOARDS[name]
        terms = [t for i, t in enumerate(plan.get(name) or []) if slot is None or i % slots == slot % slots]
        found, seen, asked = [], set(), 0

        def hand_over():
            nonlocal found
            for j in found:
                j.origin = "boards"
            if emit:
                emit(found)
            else:
                with _lock:
                    jobs.extend(found)
            found = []
        try:
            for turn in range(3):
                for term in terms:
                    for page in range(pages):
                        if late():
                            break
                        rows, more = search(term, page, days, max_years)
                        asked += 1
                        fresh = [j for j in rows if j.title and j.url and j.url not in seen]
                        seen.update(j.url for j in fresh)
                        found += fresh
                        usage.hit(name, len(rows))
                        time.sleep(pause)
                        if not more or not fresh:
                            break
                    if not read:
                        hand_over()
                if seen or not terms or pages < 10 or late() or turn == 2:
                    break
                log.info("%s shows nothing at all, which is not like it: once more in a while", label)
                time.sleep(AGAIN)
            if read:
                mine = [j for j in found if _worth_reading(j)]
                old = known([j.key for j in mine]) if known and mine else set()
                mine = sorted((j for j in mine if j.key not in old), key=lambda j: not fields.focus(j.title))
                with _lock:
                    mine = mine[: left[0]]
                    left[0] -= len(mine)
                to_read = {id(j) for j in mine}
                found = [j for j in found if id(j) not in to_read]
                hand_over()  # the others needn't wait
                for j in mine:
                    if not late():
                        j.description = f"{posting_text(j.url)} {j.description}".strip()
                        time.sleep(pause)
                    found.append(j)
        except Refused as ex:
            usage.hit(name, error=True)
            log.info("%s says no for now (%s): left alone for this run", label, ex)
        except Exception as ex:  # noqa: BLE001 - a board that changed its pages must not stop the others
            usage.hit(name, error=True)
            log.warning("%s could not be read (%s: %s)", label, type(ex).__name__, str(ex)[:120])
        hand_over()
        if asked:
            log.info("Boards  %-12s %2d terms, %2d pages, %4d postings", label, len(terms), asked, len(seen))

    names = [n for n in BOARDS if n not in off and plan.get(n)]
    if names:
        with ThreadPoolExecutor(max_workers=len(names)) as pool:
            list(pool.map(one, names))
    return jobs


def searches(terms: list[str]) -> dict:
    """{board: terms}: every term on every board once a day, the roles to go for first on the small ones."""
    first = sorted(terms, key=lambda t: not fields.focus(t))
    return {name: first[: ONLY[name]] if name in ONLY else list(terms) for name in BOARDS}

