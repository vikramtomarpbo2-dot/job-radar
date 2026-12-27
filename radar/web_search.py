"""Google search through Serper.dev (SERPER_API_KEY; 2,500 free searches, then about $1 per 1,000) for what job boards miss:

- Public hiring posts by HRs ("we are hiring, share your CV at hr@...", "WhatsApp your CV to 98..."). Only posts that name the
  role and show an email or a mobile number are kept, for auto-apply and the WhatsApp list of HR numbers. Two searches a
  scan by day, Delhi NCR twice as often.
- Fresher programmes and government/PSU notices (GET, management trainee, PSU recruitment). Two searches a day,
  sent as one WhatsApp list; links already sent are remembered in web_seen.
"""
import logging
import os
import re

import requests

from . import db, fields, usage
from .models import Job
from .process import FREE_MAIL, emails, mobile, phones

log = logging.getLogger("radar")
API = "https://google.serper.dev/search"
CITIES = [("Delhi NCR", ["Delhi", "Noida", "Gurgaon", "Faridabad"]), ("Mumbai", ["Mumbai", "Navi Mumbai", "Thane"]),
          ("Delhi NCR", ["Gurugram", "Ghaziabad", "Greater Noida"]), ("India", ["Pune", "Bangalore", "Hyderabad", "Ahmedabad", "Chennai", "Indore", "Bhopal"])]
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


_HIRING = re.compile(r"hiring|vacanc|opening|requirement|required|walk[- ]?in|we need|looking for|apply", re.I)


def _about(role: str, text: str) -> bool:
    """The post is for this role: every word of it is there."""
    t = text.lower()
    return all(re.search(r"\b" + re.escape(w[:7]), t) for w in re.findall(r"[a-z]{3,}", role.lower()))


ASK = ("we are hiring {role} {place} interested candidates share cv at", "hiring {role} {place} whatsapp your cv hr contact number")


def hiring_posts(cfg: dict, run_index: int, per_run: int = 2) -> list:
    """Jobs from public hiring posts (LinkedIn, Facebook, Instagram, job blogs) that show an HR email or mobile number.
    run_index rotates through role × city; every second search asks for posts with a WhatsApp number."""
    s = cfg.get("search") or {}
    roles = [r for r in (s.get("roles") or []) if r]
    first = [r for r in roles if fields.focus(r)][:10]
    roles = first + [r for r in roles if r not in first][:16 - len(first)] or ["Business Analyst", "Mechanical Engineer"]
    combos = [(r, c) for c in CITIES for r in roles]
    jobs, seen = [], set()
    for k in range(per_run):
        role, (city, places) = combos[(run_index * per_run + k) % len(combos)]
        place = places[(run_index // len(combos)) % len(places)]
        for row in search(ASK[k % len(ASK)].format(role=role, place=place)):
            text = f"{row.get('title', '')}\n{row.get('snippet', '')}"
            found = [e for e in emails(text) if e not in seen]
            calls = [n for n in map(mobile, phones(text)) if n and n not in seen]
            if not (found or calls) or not _about(role, text) or not _HIRING.search(text):
                continue
            seen.update(found + calls)
            link = row.get("link", "")
            j = Job(title=f"{role} · hiring post", company=_company(found[0] if found else "", text), location=city, url=link,
                    source="LinkedIn post" if "linkedin.com" in link else "Hiring post", origin="serper",
                    description=f"{row.get('snippet', '')}\n\n{row.get('title', '')}\n\nPosted: {row.get('date', 'recently')}", emails=found[:3])
            j.country = "India"
            jobs.append(j)
        log.info("Hiring posts: \"%s\" in %s → %d with an email or a number", role, place, len(jobs))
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
