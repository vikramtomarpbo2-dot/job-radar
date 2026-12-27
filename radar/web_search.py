"""Google search through Serper.dev (SERPER_API_KEY; 2,500 free searches, then about $1 per 1,000) for what job boards miss:

- LinkedIn hiring posts by HRs ("#hiring freshers, share your CV at hr@..."). Only posts that show an email are kept,
  so they can go straight into auto-apply. About one search per daytime scan (~13 a day), Delhi NCR twice as often.
- Fresher programmes and government/PSU notices (GET, management trainee, PSU recruitment). Two searches a day,
  sent as one WhatsApp list; links already sent are remembered in web_seen.
"""
import logging
import os
import re

import requests

from . import db, usage
from .models import Job
from .process import FREE_MAIL, emails

log = logging.getLogger("radar")
API = "https://google.serper.dev/search"
CITIES = [("Delhi NCR", "Delhi OR Noida OR Gurgaon OR Gurugram OR Faridabad OR Ghaziabad"),
          ("Mumbai", "Mumbai OR \"Navi Mumbai\" OR Thane"),
          ("Delhi NCR", "Delhi OR Noida OR Gurgaon OR Gurugram"),
          ("India", "Pune OR Bangalore OR Hyderabad OR Chennai OR Ahmedabad")]
PROGRAMME_QUERIES = [
    '"graduate engineer trainee" recruitment 2026 mechanical apply online',
    'PSU recruitment 2026 mechanical engineer freshers notification apply',
    '"management trainee" recruitment 2026 engineering graduates apply online',
    '"graduate engineer trainee" 2026 (Tata OR Maruti OR Mahindra OR "Hero MotoCorp" OR "L&T" OR JSW OR Bosch) freshers',
    'apprentice OR trainee recruitment 2026 mechanical engineering graduates (BHEL OR NTPC OR IOCL OR ONGC OR SAIL OR GAIL)',
]


def enabled() -> bool:
    return bool(os.getenv("SERPER_API_KEY"))


PLAIN = {"on": False}  # Serper's free accounts now refuse site:, quotes and OR: plain words from then on


def _plain(q: str) -> str:
    """The query without search operators."""
    q = re.sub(r"site:(\S+)", lambda m: "linkedin post" if "linkedin" in m.group(1) else m.group(1), q)
    q = re.sub(r"\(([^()]*)\)", lambda m: " ".join(re.split(r"\s+OR\s+", m.group(1))[:2]), q)
    return re.sub(r"\s+", " ", re.sub(r'["()]|\bOR\b', " ", q)).strip()


def search(q: str, tbs: str = "qdr:w", num: int = 20) -> list:
    q = _plain(q) if PLAIN["on"] else q
    body = {"q": q, "gl": "in", "hl": "en", "num": num}
    if tbs:
        body["tbs"] = tbs
    try:
        r = requests.post(API, json=body, timeout=30,
                          headers={"X-API-KEY": os.getenv("SERPER_API_KEY", ""), "Content-Type": "application/json"})
    except requests.RequestException as ex:
        usage.hit("serper", error=True)
        log.warning("Web search failed (%s)", type(ex).__name__)
        return []
    if r.status_code == 400 and "not allowed" in r.text.lower() and not PLAIN["on"]:
        PLAIN["on"] = True
        log.info("Web search: this account can't use search operators, using plain words")
        return search(q, tbs, num)
    if r.status_code != 200:
        usage.hit("serper", error=True)
        log.warning("Web search failed: HTTP %s %s", r.status_code, r.text[:150])
        return []
    rows = (r.json() or {}).get("organic") or []
    usage.hit("serper", len(rows))
    return rows


def _company(addr: str, text: str) -> str:
    """Company from the post title ("... Production Engineer at Kumars Global"), else from a company email domain."""
    first = text.split("\n", 1)[0]
    m = re.search(r"\bat\s+([A-Z][\w&.\- ]{2,40}?)\s*(?:[,.!|#(]|$| in | for | is )", first)
    if m:
        return m.group(1).strip()
    dom = addr.split("@")[-1].lower()
    if dom not in FREE_MAIL:
        name = re.sub(r"\.(co|com|in|net|org|biz|info|io|co\.in|org\.in|net\.in)$", "", dom)
        name = re.sub(r"\.(co|com|org|net)$", "", name).split(".")[-1]
        if len(name) > 2:
            return name.replace("-", " ").title()
    m = re.search(r"\b(?:at|@|join|with)\s+([A-Z][\w&.\- ]{2,40}?)(?:\s+(?:is|are|in|for|as)\b|[,.!|#]|$)", text)
    return m.group(1).strip() if m else ""


def hiring_posts(cfg: dict, run_index: int, per_run: int = 1) -> list:
    """Jobs from LinkedIn hiring posts that show an HR email. run_index rotates through role × city."""
    s = cfg.get("search") or {}
    roles = [r for r in (s.get("roles") or []) if r][:16] or ["Mechanical Engineer", "Graduate Engineer Trainee"]
    combos = [(r, c) for c in CITIES for r in roles]
    jobs, seen = [], set()
    for k in range(per_run):
        role, (city, city_q) = combos[(run_index * per_run + k) % len(combos)]
        q = (f'site:linkedin.com/posts ("hiring" OR "vacancy" OR "opening" OR "urgent requirement") "{role}" '
             f'(fresher OR freshers OR trainee OR "0-1 year" OR "0-2 years") ({city_q}) '
             f'("share your cv" OR "send your resume" OR "send your cv" OR "mail your" OR "drop your cv" OR "email")')
        for row in search(q):
            if "linkedin.com" not in (row.get("link") or ""):
                continue
            text = f"{row.get('title', '')}\n{row.get('snippet', '')}"
            found = [e for e in emails(text) if e not in seen]
            if not found:
                continue
            seen.update(found)
            j = Job(title=f"{role} · LinkedIn hiring post", company=_company(found[0], text),
                    location=city if city != "India" else "India", url=row.get("link", ""), source="LinkedIn post",
                    origin="serper", description=f"{row.get('snippet', '')}\n\n{row.get('title', '')}\n\nPosted: {row.get('date', 'recently')}",
                    emails=found[:3])
            j.country = "India"
            jobs.append(j)
        log.info("LinkedIn hiring posts: \"%s\" in %s → %d with an email", role, city, len(jobs))
    return jobs


def programmes(day_index: int, per_day: int = 2) -> list:
    """New fresher-programme / government notices this week: [{title, link, snippet, date}], skipping ones already sent."""
    items = []
    for k in range(per_day):
        q = PROGRAMME_QUERIES[(day_index * per_day + k) % len(PROGRAMME_QUERIES)]
        for row in search(q, num=10):
            link = row.get("link") or ""
            if link and not any(i["link"] == link for i in items):
                items.append({"title": row.get("title", ""), "link": link, "snippet": row.get("snippet", ""), "date": row.get("date", "")})
    if not items or not db.enabled():
        return items
    try:
        known = {r["url"] for r in db.rows("web_seen?select=url&url=in.(" + ",".join(
            '"' + i["link"].replace('"', "") + '"' for i in items) + ")")}
        fresh = [i for i in items if i["link"] not in known]
        if fresh:
            db.post("web_seen?on_conflict=url", [{"url": i["link"], "kind": "programme", "title": i["title"][:300]} for i in fresh],
                    "return=minimal,resolution=ignore-duplicates")
        return fresh
    except RuntimeError as ex:
        log.warning("Programme dedupe unavailable: %s", ex)
        return items
