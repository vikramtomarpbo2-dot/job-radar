"""One application for one job: the email and a one-page CV, both written for that job in a single AI call.

The AI picks and orders what your CV (Profile page) already says. check() then compares its answer with your CV line by line:
an employer, title, date, number, tool or result that the CV doesn't show is taken out, a reworded line that says more than
its original goes back to your own words, and when too little is left the CV you uploaded is attached instead. The opening of
the email and the practical details are fixed sentences. The CV is drawn as a clean PDF with real text and the usual headings,
which applicant tracking systems can read, and it shows the words of the posting that your CV can back (keywords.py).
"""
import json
import logging
import pathlib
import re

from . import ai, availability, keywords

log = logging.getLogger("radar")
FONTS = pathlib.Path(__file__).parent / "fonts"

EMAIL_SPEC = '''"subject": "<max 12 words: 'Application for <job title> - <candidate's name>', or exactly what the posting asks for>",
 "body": "<50-80 words, one paragraph, first person, full sentences, plain English. It follows 'I would like to apply for the ...
 position. I work as a ... with ... years of experience and a degree in ...', so don't repeat any of that. Give the 2-3 facts from
 the CV that matter most for this job, as the CV states them. No greeting, no sign-off, no phone number, no notice period, no
 location, no years: those are added. Say what the candidate did, not how good it was: no 'proven', 'expertise', 'aligns with',
 'passionate', 'I am confident'>"'''
CV_SPEC = '''"cv": {{"headline": "<max 10 words: fields of work and strengths that fit this job; not a job title the candidate hasn't held>",
  "summary": "<1-2 sentences on what in the CV fits this job best. They follow the candidate's own first line, so start with a skill or
   a verb, not with a job title, and give no years of experience>",
  "skills": ["<10-14 skills, worded as in the CV, the ones this job wants first>"],
  "experience": [{{"company": "<exactly as in the CV>",
    "bullets": ["<CV lines of that job, the most relevant for this job first: 4-5 for the current job, 1-3 for older ones. Copy
     them, or shorten them; add nothing>"]}}],
  "projects": [{{"name": "<as in the CV>", "bullets": ["<max 2, copied or shortened>"]}}],
  "education": [{{"degree": "", "school": "", "year": ""}}],
  "certifications": ["<from the CV only>"]}}'''
PROMPT = """You write job applications for one candidate. Everything must be true to the CV below.
Never add an employer, job title, date, number, tool, method, certificate or experience the CV doesn't show, even when the job
asks for it. Never add a result (reduced, improved, increased, achieved...) the CV doesn't state for that same work.
Years of experience are the total over all jobs: never tie them to one job title, field or tool.
Never say that the candidate built or uses something to find jobs or to apply to them. A personal project like that is an
"AI automation app": say what is in it (data collection, AI scoring, dashboards, a messaging bot), only when the job needs it.

CANDIDATE
{profile}

JOB
Title: {title}
Company: {company}
Location: {location}
Description:
{description}

Return JSON:
{{{spec}}}"""

# names that must be in your CV before they may appear in an application
CLAIMS = re.compile(
    r"\b(?:sap(?: \w{2})?|power ?bi|tableau|oracle|primavera|ms project|solidworks|creo|ansys|nx|jira|sql|vba|macros?|minitab|"
    r"iso ?\d{4,5}|iatf|pmp|prince2|black belt|yellow belt|mba|m\.?tech|crm|erp|qlik\w*|looker|salesforce|matlab|plc|scada|cnc|"
    r"haccp|gmp|fmea|ppap|apqp|spc|msa|tally|quickbooks|zoho|hubspot|google analytics|seo|figma|autocad|catia|python|java|"
    r"tensorflow|machine learning|gd&t|osha|nebosh|agile|scrum|kanban|value stream|vsm|smed|8d|jidoka|hoshin)\b", re.I)
# a result: what it did, and to what ("reduced downtime", "improving OEE")
RESULT = re.compile(r"\b(reduc|cut|lower|minimi[sz]|improv|increas|boost|enhanc|sav|eliminat|accelerat|optimi[sz]|streamlin|achiev|exceed|doubl|"
                    r"maximi[sz]|strengthen|rais)\w*\s+((?:[\w&-]+\s*){1,4})", re.I)

# what a recruiter shouldn't read in an application: that a tool finds and sends them
SENT_BY_TOOL = re.compile(r"auto[- ]?appl|\bappl(?:y|ies|ying) to\b.{0,20}\b(?:jobs|roles|matches|openings)|job[- ]?(?:search|hunt|application|posting|listing|alert|portal)|recruiter repl|"
                          r"application (?:submission|status)|track\w* (?:every |all |each |my )?applications?|"
                          r"\bCV per job|tailored .{0,20}\bCV|found to interview|cover[- ]?letter|form[- ]?fill|auto[- ]?fill", re.I)


def _neutral(s: str) -> str:
    """What the candidate's own app handles, without saying that it is jobs: "scores jobs" is "scores records"."""
    return re.sub(r"\b((?:scor|rank|collect|gather|scrap|filter|match|track|process)\w*) jobs?\b", r"\1 records", s, flags=re.I)


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


def _nums(s: str) -> set:
    return set(re.findall(r"\d+(?:\.\d+)?", s or ""))


def _clean(s, n: int = 400) -> str:
    return re.sub(r"\s+", " ", ai.tidy(s)).strip()[:n]


def jobs_held(cv_text: str) -> list[dict]:
    """The "Role – Company | Period" lines of the CV."""
    out = []
    for line in (cv_text or "").split("\n"):
        m = re.match(r"^\s*(.{4,80}?)\s+[–-]\s+(.{3,80}?)\s*\|\s*([^|]*\d{4}[^|]*)$", line)
        if m:
            out.append({"role": m.group(1).strip(), "company": m.group(2).strip(), "period": m.group(3).strip()})
    return out


def honest(text: str, source: str, extra: str = "") -> bool:
    """No number, tool or certificate that the CV doesn't show (numbers may also come from the job itself: extra)."""
    if _nums(text) - _nums(source) - _nums(extra):
        return False
    src = " " + _norm(source) + " "
    return all(" " + _norm(c) + " " in src for c in CLAIMS.findall(text or ""))


def _lines(cv_text: str) -> list[str]:
    """The CV's own lines and sentences, without bullet marks."""
    out = []
    for line in (cv_text or "").split("\n"):
        line = _clean(re.sub(r"^\s*[-•*–]\s*", "", line), 600)
        if len(line) > 20:
            out.append(line)
    return out


_SMALL = {"with", "that", "from", "into", "this", "their", "them", "have", "been", "were", "also", "more", "such", "using", "used", "across", "including",
          "through", "within", "both", "each", "other", "over", "under", "while", "where", "which", "these", "those", "based", "role", "work", "working",
          "experience", "position", "company", "team", "would", "like", "currently", "daily"}


def _titles(s: str) -> set:
    """The job titles in a text, two words each: "MIS Analyst with Excel" has {"mis analyst"}."""
    return {_norm(m) for m in re.findall(r"(?:[\w&/-]+\s+)?(?:analyst|manager|engineer|consultant|co-?ordinator|executive|specialist|expert|officer|developer|scientist|supervisor|leader)\b",
                                         _norm(s))}


def _words(s: str) -> set:
    return {w[:5] for w in _norm(s).split() if len(w) > 3 and w not in _SMALL}


def results_true(text: str, lines: list[str]) -> bool:
    """Every result it claims is claimed by one line of the CV, for the same thing."""
    for verb, what in RESULT.findall(text or ""):
        things = _words(what) or {w[:5] for w in _norm(what).split()}
        if not any(re.search(r"\b" + verb[:4], x, re.I) and things & (_words(x) | {w[:5] for w in _norm(x).split()}) for x in lines):
            return False
    return True


def as_written(bullet: str, lines: list[str]) -> str | None:
    """The bullet if it only shortens or lightly rewords one line of the CV, else that line itself. None when it is from nowhere."""
    said = _words(bullet)
    if not said or not lines:
        return None
    best = max(lines, key=lambda x: len(said & _words(x)) / (len(said) + 2) + (0.2 if _norm(x).startswith(_norm(bullet)[:25]) else 0))
    new = said - _words(best)
    if len(new) <= 2 and len(new) <= len(said) / 4 and results_true(bullet, [best]):
        return bullet
    if len(said & _words(best)) >= max(2, len(said) * 0.35):
        return best if len(best) <= 230 else _whole(best, 230)
    return None


def _whole(text: str, n: int) -> str:
    """As many whole sentences as fit in n characters; a first sentence that is longer is cut at a comma or a word."""
    out = ""
    for x in re.split(r"(?<=[.!?])\s+", _clean(text, 3000)):
        if len(out) + len(x) + 1 > n:
            break
        out = f"{out} {x}".strip()
    if out:
        return out
    cut = _clean(text, n)
    cut = cut[:cut.rfind(", ")] if cut.rfind(", ") > n * 0.5 else cut[:cut.rfind(" ")]
    return cut.rstrip(" ,;:-") + "."


def role_name(job) -> str:
    """The role in plain words: "URGENT HIRING – ROBOTICS SIMULATION ENGINEER" is "Robotics Simulation Engineer"."""
    t = re.sub(r"\s+", " ", (job.get("title") if isinstance(job, dict) else getattr(job, "title", "")) or "").strip()
    t = re.sub(r"\s+", " ", re.sub(r"[*~^_`\"<>]+|(?<![CF])#(?!\d)|^[\s'!.,;]+|[\s'!,;]+$", " ", t)).strip()
    while _HIRING.match(t):
        t = _HIRING.sub("", t, count=1)
    t = re.split(r"\s*[|·•]\s*|\s*[–-]\s", t)[0].strip(" -–:")
    inside = re.search(r"\(([^)]{5,60})\)", t)
    t = re.sub(r"\s*\((?!.*\b(?:AI|MIS|PPC|QA|QC|IE)\b)[^)]*\)?\s*$", "", t).strip(" -–:")  # "(Fresher)", "(Pune)"
    t = re.sub(r"\s+[A-Z]{0,3}\d{4,}$", "", t)  # a job number
    if len(t) < 5 and inside:  # "GET (Graduate Engineer Trainee)"
        t = inside.group(1)
    if t.isupper() and len(t) > 5:
        t = t.title()
    return t if 3 <= len(t) <= 70 else ""


_HIRING = re.compile(r"^(?:urgent(?:ly)?|immediate|hiring|wanted|required|requirement|vacancy|jd|job (?:description|title|opening)|walk[- ]?in|openings? for|"
                     r"we(?:'re| are) hiring|for)\b[\s|:!–-]*", re.I)


def _known(skill: str, source: str) -> bool:
    """Every real word of the skill is in the CV (by its first letters, so "reporting" covers "reports")."""
    src = _norm(source)
    words = [w for w in _norm(skill).split() if len(w) > 2 and w not in ("and", "the", "for", "with", "advanced")]
    return bool(words or _norm(skill)) and all(re.search(r"\b" + re.escape(w[:6]), src) for w in words or _norm(skill).split())


def _section(cv_text: str, job: dict, held: list[dict]) -> list[str]:
    """The CV's lines under one job, so a line never moves to another employer."""
    on, out = False, []
    for row in cv_text.split("\n"):
        if any(h["company"] in row and h["period"] in row for h in held):
            on = job["company"] in row and job["period"] in row
            continue
        if on and re.match(r"^[A-Z][A-Z &/]{5,}$", row.strip()):
            break  # the next heading: PROJECTS, EDUCATION...
        if on:
            out.append(row)
    return _lines("\n".join([r for r in out if re.match(r"\s*[-•*]", r)] or out))  # the bullets, not a client's name above them


def _project(cv_text: str, name: str) -> list[str]:
    """The CV's lines under one project."""
    on, out = False, []
    for row in cv_text.split("\n"):
        if re.match(r"\s*[-•*]", row):
            if on:
                out.append(row)
        elif on and out:
            break
        elif _norm(name) and _norm(name)[:18] in _norm(row):
            on = True
    return _lines("\n".join(out))


def _sums_up(bullet: str, section: list[str]) -> str | None:
    """The bullet when one project's own lines together say all of it, else the line closest to it."""
    every = set().union(*(_words(x) for x in section)) if section else set()
    if section and len(_words(bullet) - every) <= 1 and results_true(bullet, section):
        return bullet
    return as_written(bullet, section)


def _own_skills(cv_text: str) -> list[str]:
    """The skills your CV lists under its skills heading: "Tools: Excel, AutoCAD" gives Excel, AutoCAD."""
    out, on = [], False
    for row in cv_text.split("\n"):
        head = row.strip()
        if re.match(r"^(?:key |core |technical )?skills\b.{0,20}$", head, re.I):
            on = True
        elif on and re.match(r"^[A-Z][A-Z &/]{5,}$", head):
            break
        elif on and head:
            out += [x.strip(" .-•") for x in re.split(r",(?![^(]*\))", re.sub(r"^[^:,]{3,50}:\s*", "", head))]
    return [x for x in dict.fromkeys(out) if 1 < len(x) <= 45]


def check(cv: dict, profile: dict, about: str = "") -> dict | None:
    """The AI's CV with everything your real CV doesn't support taken out, and what it left out put back from your own CV:
    your skills this job (about) mentions, your lines, your degree. None only when your CV can't be read."""
    source = "\n".join(str(profile.get(k) or "") for k in ("cv_text", "headline", "summary")) + "\n" + ", ".join(profile.get("skills") or [])
    held = jobs_held(profile.get("cv_text") or "")
    rows = lambda k: [x for x in (cv.get(k) or []) if isinstance(x, dict)] if isinstance(cv.get(k), list) else []  # noqa: E731
    texts = lambda v: [_clean(x) for x in v if _clean(x)] if isinstance(v, list) else []  # noqa: E731
    out = {"name": profile.get("full_name") or "", "contact": {k: profile.get(k) or "" for k in ("email", "phone", "location", "linkedin")}}
    lines = _lines(profile.get("cv_text") or "") + [x for x in re.split(r"(?<=[.!?])\s+", _clean(profile.get("summary"), 3000)) if len(x) > 20]
    head, summary = _clean(cv.get("headline"), 110), _neutral(_clean(cv.get("summary"), 700))
    out["headline"] = head if head and honest(head, source) and _titles(head) <= _titles(source) else _clean(profile.get("headline"), 110)
    own = re.split(r"(?<=[.!?])\s+", _clean(profile.get("summary"), 3000))
    first = next((x for x in own if re.search(r"\d\+?\s*years", x)), own[0] if own else "")  # your own line about your years
    fit = [x for x in re.split(r"(?<=[.!?])\s+(?=[A-Z])", summary) if len(x) > 25 and not re.search(r"\byears?\b", x, re.I)
           and honest(x, source) and results_true(x, lines) and not SENT_BY_TOOL.search(x)]
    out["summary"] = _whole(f"{first} {' '.join(fit)}" if fit else profile.get("summary") or "", 560)
    fine = lambda b: honest(b, source) and not SENT_BY_TOOL.search(b)  # noqa: E731
    out["skills"] = [s for s in dict.fromkeys(texts(cv.get("skills"))) if _known(s, source) and fine(s)][:14]
    exp = []
    for e in rows("experience"):
        company = _norm(e.get("company") or e.get("org") or "")
        real = next((h for h in held if company and (company in _norm(h["company"]) or _norm(h["company"]) in company)), None)
        if held and not real:
            continue  # an employer the CV doesn't have, or a client shown as one
        real = real or {"role": _clean(e.get("role")), "company": _clean(e.get("company")), "period": _clean(e.get("period"))}
        if any(x["company"] == real["company"] for x in exp):
            continue
        role = _clean(e.get("role"))
        mine = _section(profile.get("cv_text") or "", real, held) or lines
        bullets = [x for x in dict.fromkeys(as_written(b, mine) for b in texts(e.get("bullets"))) if x and fine(x)][:5]
        least = 4 if held and real == held[0] else 1  # your current job carries the CV
        bullets += [x for x in mine if x not in bullets and fine(x) and len(x) <= 230 and mine is not lines][:max(0, least - len(bullets))]
        exp.append({"role": role if role and _norm(role) in _norm(real["role"]) else real["role"], "company": real["company"],
                    "period": real["period"], "bullets": bullets})
    exp += [dict(h, bullets=[x for x in _section(profile.get("cv_text") or "", h, held) if fine(x) and len(x) <= 230][:4 if h == held[0] else 1])
            for h in held if not any(x["company"] == h["company"] for x in exp)]  # no gaps in the history
    order = {h["company"]: i for i, h in enumerate(held)}
    out["experience"] = sorted(exp, key=lambda x: order.get(x["company"], 99))
    out["projects"] = [{"name": _clean(re.sub(r"\bjob[- ]?(?:search|hunt\w*|application)\s*", "", _clean(p.get("name")), flags=re.I), 90),
                        "bullets": [x for x in dict.fromkeys(_sums_up(b, _project(profile.get("cv_text") or "", _clean(p.get("name")))) for b in texts(p.get("bullets")))
                                    if x and fine(_neutral(x))][:2]}
                       for p in rows("projects") if _known(_clean(p.get("name")), source)][:2]
    out["projects"] = [dict(p, bullets=[_neutral(b) for b in p["bullets"]]) for p in out["projects"] if p["bullets"]]
    out["education"] = [{k: _clean(e.get(k), 120) for k in ("degree", "school", "year")} for e in rows("education")
                        if _known(_clean(e.get("degree")), source) and not _nums(_clean(e.get("year"))) - _nums(source)][:3]
    out["certifications"] = [c for c in texts(cv.get("certifications")) if _known(c, source)][:5]
    if len(out["skills"]) < 9:
        have, wanted = {_norm(s) for s in out["skills"]}, _words(about)
        mine = [s for s in _own_skills(profile.get("cv_text") or "") + list(profile.get("skills") or []) if _norm(s) not in have and fine(s)]
        mine.sort(key=lambda s: -len(_words(s) & wanted))  # the ones this job mentions first, else in your CV's order
        out["skills"] += list(dict.fromkeys(mine))[:10 - len(out["skills"])]
    a = profile.get("autofill") or {}
    if not out["education"] and a.get("degree"):
        out["education"] = [{"degree": ", ".join(x for x in (re.split(r"\s*/\s*", str(a["degree"]))[0], a.get("branch")) if x),
                             "school": str(a.get("college") or ""), "year": str(a.get("grad_year") or "")}]
    if len(out["skills"]) < 5 or sum(len(e["bullets"]) for e in out["experience"]) < 3 or not out["education"]:
        return None
    return out


def who(profile: dict) -> str:
    """'I work as a Business Consultant at Acme, and have 3+ years of work experience and a B.Tech in Mechanical Engineering.'"""
    a = profile.get("autofill") or {}
    try:
        years = int(float(a.get("total_exp_years") or profile.get("experience_years") or 0))
    except (TypeError, ValueError):
        years = 0
    degree = re.split(r"\s*/\s*", str(a.get("degree") or ""))[0].strip()
    have = [f"{years}+ years of work experience"] if years else []
    have += [f"a {degree}" + (f" in {a['branch']}" if a.get("branch") else "")] if degree else []
    job = f"I work as a {a['current_title']} at {a['current_company']}" if a.get("current_title") and a.get("current_company") else ""
    if job and have:
        return f"{job}, and have {' and '.join(have)}."
    return f"{job}." if job else f"I have {' and '.join(have)}." if have else ""


def joining(job, profile: dict, s: dict) -> str:
    """' can join within 15 days', or '' when you haven't saved a notice period."""
    notice = next((v for _, label, v in availability.facts(profile, {"country": getattr(job, "country", "") or "India"}, s) if label == "Notice period"), "")
    return " can join immediately" if notice.startswith("Can") else f" can join within {notice}" if notice else ""


def closing(job, profile: dict, s: dict) -> str:
    """Where you are, how soon you can start and how to interview you: from your saved details, never from the AI."""
    country = getattr(job, "country", "") or "India"
    join = joining(job, profile, s)
    join = f" and{join}" if join else ""
    if not availability.away(country, s):
        return f"I am based in {re.sub(r' *[(].*?[)]', '', profile.get('location') or s['based_in'])}{join}. My CV is attached."
    import datetime as dt
    a, b = availability.window(dt.date.today(), country, s)
    return (f"I am currently working in {s['based_in']}{join}. I am free for an online interview on any working day from "
            f"{availability.clock(a)} to {availability.clock(b)} {availability.zone(country)[1]}. My CV is attached.")


def email_text(body: str, job, profile: dict, s: dict) -> str:
    """Greeting, the AI's paragraphs without claims the CV doesn't support, your practical details, sign-off."""
    source, lines = ai._profile_text(profile, 9000), _lines(profile.get("cv_text") or "")
    about = f"{getattr(job, 'title', '')} {getattr(job, 'company', '')} {(getattr(job, 'description', '') or '')[:5000]}"
    paras = []
    for p in re.split(r"\n\s*\n", str(body or "").strip()):
        p = _neutral(_clean(p, 1500))
        if not p or re.match(r"^(?:dear|hi|hello|sincerely|best regards|kind regards|regards|warm regards|yours|thank you[.,]?$)\b", p, re.I):
            continue
        keep = [x for x in re.split(r"(?<=[.!?])\s+(?=[A-Z])", p)
                if not re.search(r"^I (?:would like to|am writing to|want to|wish to|am) apply|^I (?:currently )?(?:work|am working|am employed) as|"
                                 r"^I (?:have|hold) an? (?:b\.? ?(?:tech|e)\b|bachelor|degree)|\byears?\b", x, re.I)
                and (not re.search(r"\b(?:I|my|me)\b", x, re.I) or honest(x, source, about) and results_true(x, lines) and not SENT_BY_TOOL.search(x))]
        if keep:
            paras.append(" ".join(keep))
    text = "\n\n".join(paras)
    if len(text) < 60:
        raise ValueError("empty draft")
    name, phone, role, company = profile.get("full_name") or "", profile.get("phone") or "", role_name(job), _clean(getattr(job, "company", ""), 60)
    text = (f"I would like to apply for {f'the {role} position' if role else 'the position you advertised'}{f' at {company}' if company else ''}. "
            f"{who(profile)}").strip() + f"\n\n{text}"
    return f"Dear Hiring Team,\n\n{text}\n\n{closing(job, profile, s)}\n\nBest regards,\n{name}{chr(10) + phone if phone else ''}"


def subject_line(subject: str, name: str) -> str:
    """'Application for Quality Engineer Asha Example' gets its dash back."""
    s = _clean(subject, 200)
    s = re.sub(r"\[[^\]]*\bname\]", lambda m: name, s, flags=re.I)  # "[Candidate Name]", from a model that wasn't sure
    return re.sub(r"[\s,:|–-]*\s" + re.escape(name) + r"\W*$", f" - {name}", s) if name and s.lower().rstrip(" .").endswith(name.lower()) else s


def for_posting(cv: dict | None, profile: dict, ask: list[str]) -> dict | None:
    """The checked CV with the asked-for words that your own CV can back, and how well it covers them (cv["ats"])."""
    if not cv:
        return cv
    source = "\n".join([str(profile.get("cv_text") or ""), str(profile.get("summary") or ""), ", ".join(profile.get("skills") or [])])
    cv = keywords.strengthen(cv, source, ask)
    result = keywords.report(cv, ask)
    return dict(cv, ats=result) if result else cv


def from_your_lines(profile: dict, about: str, ask: list[str]) -> dict | None:
    """A CV for a job or a kind of role without the AI: your own lines and skills, the ones it asks for first."""
    text = profile.get("cv_text") or ""
    held, words = jobs_held(text), _words(about)
    rank = lambda x: (-sum(keywords.shows(x, a) for a in ask), -len(_words(x) & words))  # noqa: E731
    exp = [{"company": h["company"], "bullets": sorted(_section(text, h, held), key=rank)[:5 if h is held[0] else 2]} for h in held]
    return for_posting(check({"experience": exp}, profile, f"{about} {', '.join(ask)}"), profile, ask)


_DID = re.compile(r"^(?:[A-Z][a-z]+ed|Built|Led|Ran|Wrote|Made|Set|Drove|Held|Kept|Won|Cut|Grew|Taught|Took|Oversaw|Brought|Found)\b")


_NAME = re.compile(r"[A-Z0-9][A-Z0-9]|\bExcel|Power|Lean|Six Sigma|Kaizen|Tableau|Python|Google|Visio|Jira|Minitab|Primavera|Word\b")  # keeps its capitals


def without_ai(job, profile: dict, cfg: dict | None, version: dict | None) -> dict:
    """The same as write() on a day when no AI has any free quota left: the lines of your CV that fit this posting best, as
    sentences, and your ready CV for this kind of role (version). ValueError when your CV has no line that can be used so."""
    title, about = getattr(job, "title", "") or "", f"{getattr(job, 'title', '')}\n{(getattr(job, 'description', '') or '')[:6000]}"
    ask = keywords.wanted(about)
    cv = version or from_your_lines(profile, about[:4000], ask)
    words = _words(about)
    lines = [b for e in (cv or {}).get("experience") or [] for b in e.get("bullets") or [] if _DID.match(b) and len(b.split()) <= 32]
    lines.sort(key=lambda x: (-sum(keywords.shows(x, a) for a in ask), -len(_words(x) & words)))
    if not lines:
        raise ValueError("no line of the CV can be used as a sentence")
    did = [x[0].lower() + x[1:].rstrip(" .") for x in lines[:2]]
    text = f"In my work I {did[0]}." + (f" I also {did[1]}." if len(did) > 1 else "")
    shown = [x if _NAME.search(x) else x.lower() for x in ask if keywords.shows(keywords.cv_words(cv), x)][:4]
    if len(shown) >= 2:
        text += f" Your posting asks for {', '.join(shown[:-1])} and {shown[-1]}, which my CV shows."
    return {"subject": subject_line(f"Application for {role_name(job) or _clean(title, 70)} - {profile.get('full_name') or ''}", profile.get("full_name") or "").rstrip(" -"),
            "body": email_text(text, job, profile, availability.settings(cfg)), "cv": cv}


def for_role(role: str, ask: list[str], profile: dict) -> dict | None:
    """The CV for a kind of role, written for what its postings ask for most. RuntimeError when no AI answers."""
    about = "Postings for this kind of role ask most for: " + ", ".join(ask)
    raw = ai._generate(PROMPT.format(profile=ai._profile_text(profile, 8000), title=role, company="any company in India", location="India",
                                     description=about, spec=CV_SPEC.replace("{{", "{").replace("}}", "}")), deadline_s=130, kind="write")
    try:
        d = json.loads(re.sub(r"^```(?:json)?|```$", "", raw.strip()))
    except ValueError:
        return None
    d = d.get("cv") if isinstance(d, dict) else None
    return for_posting(check(d, profile, f"{role} {about}"), profile, ask) if isinstance(d, dict) else None


def write(job, profile: dict, cfg: dict | None = None, with_cv: bool = True) -> dict:
    """{'subject', 'body', 'cv': checked CV or None}. RuntimeError when no AI answers, ValueError when the answer is unusable."""
    with_cv = with_cv and bool(profile.get("cv_text"))
    raw = ai._generate(PROMPT.format(profile=ai._profile_text(profile, 8000), title=job.title, company=job.company or "the company",
                                     location=job.location, description=(job.description or "")[:3500] or "(none: go by the title)",
                                     spec=(EMAIL_SPEC + (",\n " + CV_SPEC if with_cv else "")).replace("{{", "{").replace("}}", "}")),
                       deadline_s=130, kind="write")
    try:
        d = json.loads(re.sub(r"^```(?:json)?|```$", "", raw.strip()))
    except ValueError:
        raise ValueError("draft wasn't valid JSON") from None
    if isinstance(d, list):
        d = next((x for x in d if isinstance(x, dict)), {})
    subject = subject_line(d.get("subject"), profile.get("full_name") or "") if isinstance(d, dict) else ""
    if not subject:
        raise ValueError("empty draft")
    if re.search(r"\[[A-Za-z][^\]\n]{2,40}\]", f"{subject} {d.get('body')}"):
        raise ValueError("a placeholder was left in the draft")
    posting = f"{job.title}\n{(job.description or '')[:6000]}"
    cv = for_posting(check(d["cv"] if isinstance(d.get("cv"), dict) else {}, profile, posting[:4000]), profile, keywords.wanted(posting)) if with_cv else None
    if with_cv and not cv:
        log.info("No CV made for %s: your CV text can't be read well enough, so the uploaded one goes", job.title)
    return {"subject": subject, "body": email_text(d.get("body"), job, profile, availability.settings(cfg)), "cv": cv}


# ------------------------------------------------------------------ the PDF
ACCENT, INK, MUTED = (14, 86, 140), (28, 32, 40), (88, 96, 110)


def _draw(d: dict) -> bytes | None:
    """The CV as an A4 PDF, or None when it doesn't fit on one page."""
    from fpdf import FPDF
    logging.getLogger("fontTools").setLevel(logging.WARNING)  # it logs every step of embedding a font
    pdf = FPDF(format="A4", unit="mm")
    pdf.set_auto_page_break(True, margin=12)
    pdf.set_margins(16, 14, 16)
    pdf.add_font("CV", "", str(FONTS / "Carlito-Regular.ttf"))
    pdf.add_font("CV", "B", str(FONTS / "Carlito-Bold.ttf"))
    pdf.add_page()
    w = pdf.w - pdf.l_margin - pdf.r_margin
    pdf.set_title(f"{d.get('name') or 'CV'} - CV")

    def line(text, size=10.5, style="", color=INK, h=4.9):
        pdf.set_font("CV", style, size)
        pdf.set_text_color(*color)
        pdf.multi_cell(w, h, text, align="L", new_x="LMARGIN", new_y="NEXT")

    def section(title):
        pdf.ln(2.2)
        pdf.set_font("CV", "B", 11)
        pdf.set_text_color(*ACCENT)
        pdf.cell(w, 5.6, title, new_x="LMARGIN", new_y="NEXT")
        pdf.set_draw_color(*ACCENT)
        pdf.set_line_width(0.25)
        pdf.line(pdf.l_margin, pdf.get_y(), pdf.l_margin + w, pdf.get_y())
        pdf.ln(1.3)

    def row(left, right, bold=True):
        pdf.set_font("CV", "", 10)
        rw = pdf.get_string_width(right) + 3 if right else 0
        y = pdf.get_y()
        pdf.set_font("CV", "B" if bold else "", 10.5)
        pdf.set_text_color(*INK)
        pdf.multi_cell(w - rw, 5, left, align="L", new_x="LMARGIN", new_y="NEXT")
        end = pdf.get_y()
        if right:
            pdf.set_xy(pdf.l_margin + w - rw, y)
            pdf.set_font("CV", "", 10)
            pdf.set_text_color(*MUTED)
            pdf.cell(rw, 5, right, align="R")
            pdf.set_xy(pdf.l_margin, end)

    def bullets(items):
        pdf.set_font("CV", "", 10.5)
        pdf.set_text_color(*INK)
        for b in items:
            pdf.set_x(pdf.l_margin + 1.5)
            pdf.cell(3.5, 4.8, "•")
            pdf.multi_cell(w - 5, 4.8, b, align="L", new_x="LMARGIN", new_y="NEXT")

    line(d.get("name") or "", 21, "B", INK, 8.6)
    if d.get("headline"):
        line(d["headline"], 11.5, "", ACCENT, 5.4)
    c = d.get("contact") or {}
    contact = [re.sub(r"\s*\(.*?\)", "", c.get("location") or ""), c.get("phone"), c.get("email"), re.sub(r"^https?://(?:www\.)?", "", c.get("linkedin") or "")]
    line("   |   ".join(x for x in contact if x), 10, "", MUTED, 5)
    if d.get("summary"):
        section("Professional Summary")
        line(d["summary"])
    if d.get("skills"):
        section("Skills")
        line(", ".join(d["skills"]))
    if d.get("experience"):
        section("Work Experience")
        for i, e in enumerate(d["experience"]):
            if i:
                pdf.ln(1.2)
            row(", ".join(x for x in (e.get("role"), e.get("company")) if x), e.get("period") or "")
            bullets(e.get("bullets") or [])
    if d.get("projects"):
        section("Projects")
        for p in d["projects"]:
            row(p.get("name") or "", "")
            bullets(p.get("bullets") or [])
    if d.get("education"):
        section("Education")
        for e in d["education"]:
            row(", ".join(x for x in (e.get("degree"), e.get("school")) if x), e.get("year") or "", bold=False)
    if d.get("certifications"):
        section("Certifications")
        line(", ".join(d["certifications"]))
    return bytes(pdf.output()) if pdf.page_no() == 1 else None


def render(d: dict) -> bytes | None:
    """One page: the least relevant lines (the AI put the best first) go until it fits; the type never shrinks."""
    d = json.loads(json.dumps(d))
    for _ in range(14):
        pdf = _draw(d)
        if pdf:
            return pdf
        exp, projects = d.get("experience") or [], d.get("projects") or []
        longest = max(exp, key=lambda e: len(e["bullets"]), default=None)
        if projects:
            projects.pop() if not projects[-1]["bullets"] or len(projects[-1]["bullets"]) == 1 else projects[-1]["bullets"].pop()
        elif len(d.get("skills") or []) > 11:
            d["skills"] = d["skills"][:11]
        elif longest and len(longest["bullets"]) > 2:
            longest["bullets"].pop()
        else:
            return None
    return None


def tailored_pdf(cv: dict | None) -> bytes | None:
    if not cv:
        return None
    projects = [dict(p, bullets=[b for b in p.get("bullets") or [] if not SENT_BY_TOOL.search(str(b))]) for p in cv.get("projects") or [] if isinstance(p, dict)]
    cv = dict(cv, projects=[p for p in projects if p["bullets"]])  # also for CVs written on the website
    try:
        return render(cv)
    except Exception as ex:  # noqa: BLE001 - never block an application: the uploaded CV goes instead
        log.warning("Tailored CV not drawn: %s", type(ex).__name__ + ": " + str(ex)[:120])
        return None
