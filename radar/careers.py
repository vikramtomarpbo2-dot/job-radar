"""Employers' own career sites: every opening in India, straight from the company, once a day.

Companies run their career pages on a few systems, and some of those publish the openings as open JSON for anyone to read:
Greenhouse, Lever, Ashby and SmartRecruiters. (Workday refuses automated readers, so its sites are left alone.) careers.json lists the employers that have openings in India (built from the ATS
Company Directory by LastRound AI, CC BY 4.0, https://datahub.io/lastroundai-hiring-data, and checked against the sites).
Each scan reads its share of them, so all are read once a day. The text of an opening is fetched only for new ones in your fields.
"""
import datetime as dt
import html
import json
import logging
import pathlib
import re
import threading
from concurrent.futures import ThreadPoolExecutor

import requests

from . import fields, usage
from .models import Job
from .process import clean

log = logging.getLogger("radar")
FILE = pathlib.Path(__file__).with_name("careers.json")
HEAD = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", "Accept": "application/json"}
WORKERS = 12
DETAILS = 60  # openings whose text is read in one scan
MAX_AGE = 45  # days: many employers leave old openings standing
INDIA = re.compile(r"\bindia\b|\bIND\b|bengaluru|bangalore|mumbai|\bpune\b|hyderabad|chennai|gurgaon|gurugram|noida|\bdelhi\b|kolkata|ahmedabad|jaipur|"
                   r"indore|bhopal|\bkochi\b|coimbatore|chandigarh|nagpur|vadodara|trivandrum|thiruvananthapuram|mysore|mysuru|visakhapatnam|\bgoa\b", re.I)


def employers() -> list[tuple]:
    """(system, address on it, company name) for every employer in careers.json."""
    try:
        data = json.loads(FILE.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return []
    return [(system, *row) for system in ("greenhouse", "lever", "ashby", "smartrecruiters") for row in data.get(system) or []]


def _get(url, **kw):
    r = requests.get(url, headers=HEAD, timeout=25, **kw)
    r.raise_for_status()
    return r.json()


def _plain(s) -> str:
    return clean(html.unescape(html.unescape(str(s or ""))))


def _openings(e: tuple) -> list[Job]:
    """The employer's openings in India. `url` is where you apply; the text is there when the system sends it along."""
    system, slug, company = e
    src, out = f"{company} careers"[:60], []

    def add(title, place, url, text="", posted="", text_at=""):
        if title and INDIA.search(place or ""):
            j = Job(title=title, company=company, location=clean(place)[:120], country="India", url=url or "", source=src, origin="careers",
                    description=text, posted=(posted or "")[:10])
            j.text_at = text_at
            out.append(j)
    if system == "greenhouse":
        for d in _get(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs").get("jobs") or []:
            add(d.get("title"), (d.get("location") or {}).get("name"), d.get("absolute_url"), posted=d.get("first_published") or d.get("updated_at"),
                text_at=f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs/{d.get('id')}")
    elif system == "lever":
        for d in _get(f"https://api.lever.co/v0/postings/{slug}", params={"mode": "json"}) or []:
            c = d.get("categories") or {}
            when = dt.datetime.fromtimestamp((d.get("createdAt") or 0) / 1000, dt.timezone.utc).strftime("%Y-%m-%d") if d.get("createdAt") else ""
            more = " ".join(_plain(x.get("content")) for x in d.get("lists") or [])
            add(d.get("text"), ", ".join(dict.fromkeys([c.get("location") or ""] + (c.get("allLocations") or []))), d.get("hostedUrl"),
                f"{clean(d.get('descriptionPlain') or '')} {more}".strip(), when)
    elif system == "ashby":
        for d in _get(f"https://api.ashbyhq.com/posting-api/job-board/{slug}").get("jobs") or []:
            places = [d.get("location") or ""] + [x.get("location") or "" for x in d.get("secondaryLocations") or []]
            add(d.get("title"), ", ".join(dict.fromkeys(places)), d.get("jobUrl"), clean(d.get("descriptionPlain") or ""), d.get("publishedAt"))
    elif system == "smartrecruiters":
        for page in range(8):
            rows = _get(f"https://api.smartrecruiters.com/v1/companies/{slug}/postings", params={"country": "in", "limit": 100, "offset": page * 100}).get("content") or []
            for d in rows:
                place = d.get("location") or {}
                add(d.get("name"), f"{place.get('city') or ''}, India", f"https://jobs.smartrecruiters.com/{slug}/{d.get('id')}", posted=d.get("releasedDate"),
                    text_at=f"https://api.smartrecruiters.com/v1/companies/{slug}/postings/{d.get('id')}")
            if len(rows) < 100:
                break
    return out


def _read(j: Job) -> None:
    """Fills in the opening's text."""
    d = _get(j.text_at)
    if "jobAd" in d:  # SmartRecruiters
        parts = ((d.get("jobAd") or {}).get("sections") or {}).values()
        j.description = _plain(" ".join(p.get("text") or "" for p in parts if isinstance(p, dict)))
    else:
        j.description = _plain(d.get("content"))


def fetch(cfg: dict, slot: int | None = None, known=None) -> list[Job]:
    """This hour's share of the employers. known(keys) says which openings are saved already."""
    slots = int(cfg.get("slots", 24))
    todo = [e for i, e in enumerate(employers()) if slot is None or i % slots == slot % slots]
    if not todo:
        return []
    lock, failed = threading.Lock(), []

    def one(e):
        try:
            found = _openings(e)
            usage.hit("careers", len(found))
            return found
        except (requests.RequestException, ValueError, KeyError, TypeError, AttributeError, IndexError) as ex:
            usage.hit("careers", error=True)
            with lock:
                failed.append(f"{e[2]} ({type(ex).__name__})")
            return []
    with ThreadPoolExecutor(WORKERS) as pool:
        jobs = [j for found in pool.map(one, todo) for j in found]
    total, oldest = len(jobs), (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=MAX_AGE)).strftime("%Y-%m-%d")
    jobs = [j for j in jobs if fields.group(j.title) and not fields.needs_other(j.title) and not fields.unwanted(j.title) and (not j.posted or j.posted >= oldest)]
    want = [j for j in jobs if j.text_at and not j.description]
    old = known([j.key for j in want]) if known and want else set()
    want = sorted((j for j in want if j.key not in old), key=lambda j: not fields.focus(j.title))[:DETAILS]

    def text(j):
        try:
            _read(j)
        except (requests.RequestException, ValueError, KeyError, TypeError, AttributeError) as ex:
            log.info("Careers: no text for %s at %s (%s)", j.title[:50], j.company, type(ex).__name__)
    with ThreadPoolExecutor(WORKERS) as pool:
        list(pool.map(text, want))
    log.info("Careers  %d employers, %d openings in India, %d in your fields, text read for %d%s", len(todo), total, len(jobs), len(want),
             f"; no answer from {', '.join(failed[:5])}{' and more' if len(failed) > 5 else ''}" if failed else "")
    return jobs
