"""Your CV in one version per kind of role: business analyst, consultant, operations, MIS and data, project coordinator,
production, graduate trainee.

Each is written from your own CV for what the postings of that role ask for most, counted over the latest jobs in India. It is
written again when your CV changes, and every three weeks because what postings ask for moves. A version goes with an
application when the AI couldn't write a CV for that job, and the Profile page shows them all, to upload on a site's own form.
"""
import datetime as dt
import hashlib
import logging
import re

from . import cv as cvs, db, fields, keywords

log = logging.getLogger("radar")
PER_SCAN = 2  # each takes one AI call
FRESH = dt.timedelta(days=21)
RETRY = dt.timedelta(hours=20)  # a version made without the AI is tried again

# key, name on the page, titles of that kind; the first that fits a title wins
ROLES = [
    ("project", "Project Coordinator", r"\bprojects?\b|\bprogram(?:me)?\b|\bpmo\b"),
    ("data", "MIS, Excel and Data Analyst", r"\bmis\b|\bdata\b|\breports?\b|reporting|\bexcel\b|power ?bi|dashboard|tableau|analytics|business intelligence|google sheets|"
                                            r"power ?point|\bppt\b|documentation|back[- ]?office|\berp\b"),
    ("operations", "Operations and Process Improvement", r"operations?\b|operational|process|excellence|improvement|\blean\b|six sigma|kaizen|\bopex\b"),
    ("consultant", "Business and Management Consultant", r"consult|strateg|transformation|management analyst|founder|chief of staff|change management|executive assistant"),
    ("trainee", "Management and Graduate Trainee", r"\bfreshers?\b|any graduate|\btrainee"),
    ("analyst", "Business Analyst", r"analy"),
]
_RX = [("analyst", re.compile(r"(?:business|functional|product|requirements?) analy", re.I)), ("trainee", re.compile(r"(?:management|graduate) trainee", re.I))] \
    + [(key, re.compile(rx, re.I)) for key, _, rx in ROLES]
NAMES = {**{key: name for key, name, _ in ROLES}, "production": "Production and Mechanical Engineer"}
# used until there are enough postings of a role to count
USUAL = {
    "analyst": ["Requirement gathering", "Business analysis", "Stakeholder management", "Process mapping", "Advanced Excel", "Power BI", "Dashboards", "Data analysis", "Documentation", "Communication"],
    "consultant": ["Process improvement", "Strategy", "Stakeholder management", "Data analysis", "Advanced Excel", "PowerPoint", "Client coordination", "Market research", "Problem solving", "Communication"],
    "operations": ["Operations management", "Process improvement", "KPI tracking", "SOPs", "Lean", "Six Sigma", "MIS reporting", "Advanced Excel", "Root cause analysis", "Cross-functional coordination"],
    "data": ["Advanced Excel", "MIS reporting", "Dashboards", "Power BI", "Data analysis", "Pivot tables", "VLOOKUP", "Data management", "KPI tracking", "PowerPoint"],
    "project": ["Project coordination", "Stakeholder management", "Scheduling", "Documentation", "MS Project", "Risk management", "MIS reporting", "Advanced Excel", "Communication", "Vendor management"],
    "production": ["Production planning", "Production monitoring", "Quality control", "Lean", "5S", "OEE", "Root cause analysis", "Preventive maintenance", "Safety", "Advanced Excel"],
    "trainee": ["Communication", "Advanced Excel", "Problem solving", "Reporting", "Team leadership", "Data analysis", "PowerPoint", "Documentation", "MS Office", "Operations management"],
}


def kind_of(title: str) -> str:
    """Which version suits this title: 'analyst', 'operations'... Titles of the shop floor get 'production'."""
    t = title or ""
    floor = fields.group(t) == "mechanical" and not re.search(r"analy|excellence|improvement|\blean\b|six sigma|kaizen|\bopex\b|\bprojects? (?:co|man|ass)", t, re.I)
    if floor:
        return "production"
    return next((key for key, rx in _RX if rx.search(t)), "analyst" if fields.group(t) else "trainee")


def _hash(profile: dict) -> str:
    text = "|".join([str(profile.get(k) or "") for k in ("cv_text", "headline", "summary", "full_name", "phone", "email", "location")] + sorted(map(str, profile.get("skills") or [])))
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def demand(now) -> dict:
    """{role: [(term, percent of its postings)]} over the latest jobs of yours in India."""
    try:
        jobs = db.rows("jobs?select=title,description&status=neq.hidden&ai_score=gte.40&country=eq.India&description=not.is.null"
                       f"&first_seen=gte.{db.iso(now - dt.timedelta(days=30))}&order=first_seen.desc&limit=1000")
    except RuntimeError as ex:
        log.info("What postings ask for can't be counted now: %s", str(ex)[:120])
        jobs = []
    texts = {}
    for j in jobs:
        if len(j.get("description") or "") > 300:
            texts.setdefault(kind_of(j["title"]), []).append(f"{j['title']}\n{j['description'][:6000]}")
    out = {}
    for key in NAMES:
        found = keywords.most_asked(texts.get(key, []), 12) if len(texts.get(key, [])) >= 15 else []
        out[key] = found or [(x, None) for x in USUAL[key]]
    return out


def update(now, cfg, profile):
    """Writes the versions that are missing or out of date, two per scan."""
    if ((cfg or {}).get("apply") or {}).get("cv_mode", "tailored") != "tailored" or not (profile or {}).get("cv_text"):
        return 0
    try:
        have = {r["role"]: r for r in db.rows("cv_versions?select=role,cv_hash,made_by,updated_at")}
    except RuntimeError as ex:
        log.info("CV versions skipped: %s", str(ex)[:120])
        return 0
    mark, due = _hash(profile), []
    for key in NAMES:
        r = have.get(key)
        age = now - dt.datetime.fromisoformat(str(r["updated_at"]).replace("Z", "+00:00")) if r else None
        if not r or r["cv_hash"] != mark or age > FRESH or (r["made_by"] != "ai" and age > RETRY):
            due.append(key)
    if not due:
        return 0
    asked, made = demand(now), 0
    for key in due[:PER_SCAN]:
        ask, by = [x for x, _ in asked[key]], "ai"
        try:
            cv = cvs.for_role(NAMES[key], ask, profile)
        except (RuntimeError, ValueError) as ex:
            log.info("CV version %s without the AI: %s", key, str(ex)[:120])
            cv = None
        if not cv:
            cv, by = cvs.from_your_lines(profile, NAMES[key], ask), "own lines"
        if not cv:
            return made  # the CV text can't be read well enough: the uploaded CV goes
        db.post("cv_versions?on_conflict=role", {"role": key, "name": NAMES[key], "cv": cv, "asked": [{"term": x, "percent": p} for x, p in asked[key]],
                                                 "cv_hash": mark, "made_by": by, "updated_at": db.iso(now)}, "return=minimal,resolution=merge-duplicates")
        made += 1
        log.info("CV version made: %s (%s), %s%% of what its postings ask for", NAMES[key], by, (cv.get("ats") or {}).get("score", "?"))
    return made


def pick(job, profile: dict) -> dict | None:
    """The CV for a job when none could be written for it: your version for that kind of role, with the skills this posting names.
    None when there is no version of your present CV yet: the uploaded one goes."""
    title = getattr(job, "title", "") or ""
    try:
        row = (db.rows(f"cv_versions?role=eq.{kind_of(title)}&select=cv,cv_hash") or [None])[0]
    except RuntimeError:
        return None
    if not row or not row.get("cv") or row.get("cv_hash") != _hash(profile):
        return None
    return cvs.for_posting({k: v for k, v in row["cv"].items() if k != "ats"}, profile,
                           keywords.wanted(f"{title}\n{(getattr(job, 'description', '') or '')[:6000]}"))
