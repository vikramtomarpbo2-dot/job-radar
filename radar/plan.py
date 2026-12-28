"""One universal search for every source.

Settings → Search holds:
  what      roles, skills and companies (any mix, any number)
  where     locations (countries and/or cities), each with a priority weight
  fresher   max years of experience, and whether any entry-level job is welcome

Every source's queries are built from those: each term x location is one search. A source's daily budget is shared
between locations by weight (e.g. Delhi 4, Mumbai 2, rest of India 1, Gulf 0.5), and each location rotates through
the terms day by day, so a long list is still fully covered. Sources that only cover India (Adzuna, Naukri) get only
the Indian locations; Bayt only the Gulf ones.

Scale mode ("Free max") spreads LinkedIn / Indeed / Naukri searches over 24 hourly runs instead of 8, allows repeat
searches through the day (new postings keep arriving), and raises the per-run Adzuna budget. It also searches every term
once a day across the whole of India, several hundred results deep (WIDE): one such search on Indeed brought 20 new jobs,
one in a single city 1 to 5. LinkedIn, which allows few requests, is asked for India and the places that matter most, and gets
no share of the searches added since (LINKEDIN).
The roles to go for first (fields.focus) get twice as many of the searches by place. CONTACT asks Indeed for the postings
that tell you where to write: half of them show an email address, against one in ten otherwise. More boards (boards.py)
get every term once a day, and employers' own career sites (careers.py) are read once a day.
"""
import re

from . import boards, fields

COUNTRIES = {  # label → JSearch country code, JobSpy/Indeed country, name written in search text
    "Oman": ("om", "oman", "Oman"),
    "UAE": ("ae", "united arab emirates", "United Arab Emirates"),
    "Saudi Arabia": ("sa", "saudi arabia", "Saudi Arabia"),
    "Qatar": ("qa", "qatar", "Qatar"),
    "Kuwait": ("kw", "kuwait", "Kuwait"),
    "Bahrain": ("bh", "bahrain", "Bahrain"),
    "India": ("in", "india", "India"),
}
DEFAULT_BUDGET = {"jsearch": 6, "naukri": 12, "jobspy": 48, "adzuna": 6}  # searches a day (Adzuna: per run)
SCALE_BUDGET = {"jobspy": 1280, "adzuna": 10}  # besides the searches across India
LINKEDIN = 640  # LinkedIn gets no more of the searches by place than when there were this many a day: at that number it began to refuse
WIDE = {"indeed": 1000, "naukri": 400, "linkedin": 100}  # results asked for in a search across India
NEAR = {"naukri": 100}  # and by place, where it isn't the number in the settings (50): half of Naukri's searches had more
CONTACT = ["interested candidates can share", "interested candidates can send", "interested candidates", "interested candidate can",
           "updated resume", "updated cv", "share your updated cv", "share your resume", "share cv", "send resume", "send your cv", "your resume to",
           "resume at", "cv at", "resume on", "email id", "mail id", "contact number", "contact person", "hr contact", "call or whatsapp",
           "whatsapp your", "contact us", "to apply"]  # 24: each phrase in its own hour, and again twelve hours later
INDIA_ONLY_SITES = {"naukri"}
GULF_ONLY_SITES = {"bayt"}
GENERIC = {"engineer", "manager", "specialist", "executive", "analyst", "lead", "officer", "associate", "consultant",
           "coordinator", "supervisor", "senior", "junior", "sr", "jr", "intern", "trainee", "head", "assistant"}
TOO_BROAD = {"business", "process", "operations", "project", "data", "sales", "general", "technical", "office", "assistant",
             "design", "store", "research", "service", "management", "strategy"}
FRESHER_WORDS = ["fresher", "freshers", "graduate trainee", "graduate engineer trainee", "management trainee", "trainee",
                 "entry level", "entry-level", "0-1 year", "0-1 yrs", "0 - 1 year", "0-2 year", "0-2 yrs", "0 years",
                 "no experience", "campus", "apprentice", "get"]


def enabled(cfg) -> bool:
    s = cfg.get("search") or {}
    return bool(terms(s) and locations(s))


def scale_on(cfg) -> bool:
    return bool((cfg.get("scale") or {}).get("enabled"))


def terms(s) -> list[str]:
    out, seen = [], set()
    for t in (s.get("roles") or []) + (s.get("skills") or []) + (s.get("companies") or []):
        t = re.sub(r"\s+", " ", str(t)).strip()
        if t and t.lower() not in seen:
            seen.add(t.lower())
            out.append(t)
    return out


def locations(s) -> list[dict]:
    out, seen = [], set()
    for loc in s.get("locations") or []:
        country = loc.get("country")
        if country not in COUNTRIES:
            continue
        city = (loc.get("city") or "").strip()
        key = (country, city.lower())
        if key not in seen:
            seen.add(key)
            try:
                w = float(loc.get("weight") or 1)
            except (TypeError, ValueError):
                w = 1.0
            out.append({"country": country, "city": city, "weight": min(10.0, max(0.1, w))})
    return out


def keep_words(s) -> list[str]:
    """Title words that mark a posting as yours: each role and skill, plus the role without its job-level word
    ("Continuous Improvement Engineer" also keeps "continuous improvement")."""
    out = []
    for t in (s.get("roles") or []) + (s.get("skills") or []):
        t = re.sub(r"\s+", " ", str(t)).strip().lower()
        if not t:
            continue
        out.append(t)
        words = t.split()
        while words and words[-1] in GENERIC:
            words = words[:-1]
        core = " ".join(words)
        if core and core != t and (len(words) >= 2 or (len(core) >= 4 and core not in TOO_BROAD)):
            out.append(core)
    return list(dict.fromkeys(out))


def _place(loc) -> str:
    full = COUNTRIES[loc["country"]][2]
    return f'{loc["city"]}, {full}' if loc["city"] else full


def rotate(items, n, index):
    """n items starting at a different offset each `index` (day or run), wrapping around."""
    if n <= 0:
        return []
    if len(items) <= n:
        return list(items)
    start = (index * n) % len(items)
    return (items + items)[start:start + n]


def allocate(ts, locs, budget, index, repeat=False):
    """Shares `budget` searches between locations by weight; each location rotates through the terms.
    Without `repeat`, no term is searched twice for the same place in one day. Round-robin order, so every
    time slot gets a mix of places."""
    if not ts or not locs or budget <= 0:
        return []
    if not repeat and budget >= len(ts) * len(locs):
        quota = [len(ts)] * len(locs)
    else:
        total = sum(l["weight"] for l in locs)
        raw = [budget * l["weight"] / total for l in locs]
        quota = [int(x) for x in raw]
        for i in sorted(range(len(locs)), key=lambda i: raw[i] - quota[i], reverse=True)[: budget - sum(quota)]:
            quota[i] += 1
        if not repeat:  # hand what a place can't use (it ran out of terms) to the others, by weight
            spare = sum(max(0, q - len(ts)) for q in quota)
            quota = [min(q, len(ts)) for q in quota]
            for i in sorted(range(len(locs)), key=lambda i: -locs[i]["weight"]):
                give = min(spare, len(ts) - quota[i])
                quota[i] += give
                spare -= give
    lists = []
    for pos, (l, q) in enumerate(zip(locs, quota)):
        seq = list(ts) * (q // len(ts)) + rotate(ts, q % len(ts), index + pos * 3) if q > len(ts) else rotate(ts, q, index + pos * 3)
        lists.append([(t, l) for t in seq])
    out = []
    for k in range(max((len(x) for x in lists), default=0)):
        for x in lists:
            if k < len(x):
                out.append(x[k])
    return out


def _once_an_hour(searches: list[dict], slots: int) -> list[dict]:
    """A role you go for first is searched twice a day in the same place: not both in the same hour, as far as that can be avoided."""
    out, asked = list(searches), [set() for _ in range(slots)]
    near = [i for i, s in enumerate(out) if not s.get("want")]  # the searches across India stay where they are

    def what(i):
        return out[i]["term"], out[i]["location"]["name"]
    for n, i in enumerate(near):
        had, me = asked[i % slots], what(i)
        if me in had:  # changes places with a later search, or with an earlier one that may move here
            j = next((j for j in near[n + 1:] if what(j) not in had), None)
            if j is None:
                j = next((j for j in near[:n] if what(j) not in had and me not in asked[j % slots]), None)
                if j is not None:
                    asked[j % slots] -= {what(j)}
                    asked[j % slots].add(me)
            if j is not None:
                out[i], out[j] = out[j], out[i]
        had.add(what(i))
    return out


def _spare_linkedin(searches: list[dict], slots: int, budget: int, day_index: int) -> None:
    """Takes LinkedIn off so many searches by place that it gets as many a day as with a budget of LINKEDIN, the same number every
    hour. The others get it on another day."""
    hours = [[s for s in searches[h::slots] if "linkedin" in s["sites"] and not s.get("want")] for h in range(slots)]
    total = sum(map(len, hours))
    if budget <= LINKEDIN:
        return
    keep = round(total * LINKEDIN / budget)
    for h, mine in enumerate(hours):
        n = keep // slots + (h < keep % slots)
        for i, s in enumerate(mine):
            if (i - day_index * n - h) % len(mine) >= n:
                s["sites"] = [x for x in s["sites"] if x != "linkedin"]


def build(cfg, day_index: int, run_index: int = 0, scale: bool = False) -> dict:
    """Returns a copy of cfg whose per-source query lists come from the universal search."""
    s = cfg.get("search") or {}
    ts, locs = terms(s), locations(s)
    if not ts or not locs:
        return cfg
    out = dict(cfg)
    days = int(s.get("posted_days") or 1)
    india = [l for l in locs if l["country"] == "India"]

    def budget(name):
        own = (cfg.get(name) or {}).get("daily")
        if own:
            return int(own)
        return SCALE_BUDGET.get(name, DEFAULT_BUDGET[name]) if scale else DEFAULT_BUDGET[name]

    js = dict(cfg.get("jsearch") or {})
    js["queries"] = [{"q": f"{t} jobs in {_place(l)}", "country": COUNTRIES[l["country"]][0]}
                     for t, l in allocate(ts, locs, budget("jsearch"), day_index)]
    js["date_posted"] = "3days" if days <= 3 else "week"
    out["jsearch"] = js

    az = dict(cfg.get("adzuna") or {})
    az["queries"] = [dict({"what": t, "country": "in"}, **({"where": l["city"]} if l["city"] else {}))
                     for t, l in allocate(ts, india, budget("adzuna"), run_index)]
    az["max_days_old"] = max(2, days)
    out["adzuna"] = az

    nk = dict(cfg.get("naukri") or {})
    nk["queries"] = [dict({"keywords": t}, **({"location": l["city"].lower()} if l["city"] else {}))
                     for t, l in allocate(ts, india, budget("naukri"), day_index)]
    nk["freshness"] = 1 if days <= 1 else 3 if days <= 3 else 7
    if s.get("max_experience") is not None:
        nk["experience"] = int(s["max_experience"])
    out["naukri"] = nk

    jp = dict(cfg.get("jobspy") or {})
    sites = [x for x in (jp.get("sites") or ["indeed", "linkedin"])]

    def sites_for(l):
        return [x for x in sites if (x not in INDIA_ONLY_SITES or l["country"] == "India")
                and (x not in GULF_ONLY_SITES or l["country"] != "India")
                and not (scale and x == "linkedin" and l["country"] == "India" and l["city"] and l["weight"] < 1)]

    def search(t, l, **kw):
        return {"term": t, "sites": sites_for(l), "location": {"name": _place(l), "country": COUNTRIES[l["country"]][1], "label": l["country"]}, **kw}

    fresh = jp["hours_old"] = max(36, days * 24 + 12)
    wide = [l for l in india if not l["city"]] if scale else []
    near = [l for l in locs if l not in wide]
    turn = ts + [t for t in ts if fields.focus(t)] if scale else ts
    pairs = allocate(turn, near, budget("jobspy"), day_index, repeat=scale)
    turns = {(l["country"], l["city"]): sum(x is l for _, x in pairs) for l in near}

    def since(l):  # a place whose turn for a term comes every few days looks back that far, a week at most
        return min(168, max(fresh, round(24 * len(turn) / max(1, turns[l["country"], l["city"]])) + 24))
    asks = [dict(search(f'"{p}"', l, want=WIDE), sites=["indeed"]) for l in wide[:1] if "indeed" in sites for p in CONTACT + CONTACT[12:] + CONTACT[:12]]
    jp["searches"] = asks + [search(t, l, want=WIDE) for l in wide for t in rotate(ts, len(ts), day_index)] + [search(t, l, hours=since(l), **({"near": NEAR} if scale else {})) for t, l in pairs]
    jp["slots"] = 24 if scale else 8
    if scale:
        jp["searches"] = _once_an_hour(jp["searches"], jp["slots"])
        _spare_linkedin(jp["searches"], jp["slots"], budget("jobspy"), day_index)
        jp["workers"] = max(5, int(jp.get("workers") or 0))
        jp.setdefault("results_per_search", 50)
    out["jobspy"] = jp

    if india:
        out["boards"] = dict(cfg.get("boards") or {}, searches=boards.searches(ts), slots=jp["slots"], max_experience=int(s.get("max_experience") or 3))
        out["careers"] = dict(cfg.get("careers") or {}, slots=jp["slots"])

    f = dict(cfg.get("filters") or {})
    f["title_include"] = list(dict.fromkeys(keep_words(s) + [w.lower() for w in f.get("title_include") or []]))
    f["companies"] = [c for c in (s.get("companies") or []) if str(c).strip()]
    if s.get("max_experience") is not None:
        f["max_experience_years"] = int(s["max_experience"])
    if s.get("any_fresher"):
        f["fresher_words"] = FRESHER_WORDS
    weights = {}
    for c in f["companies"]:
        weights[c.lower()] = 5
    for t in s.get("roles") or []:
        weights.setdefault(str(t).lower(), 4)
    for t in s.get("skills") or []:
        weights.setdefault(str(t).lower(), 3)
    for l in locs:  # higher-priority places rank higher
        weights.setdefault((l["city"] or l["country"]).lower(), max(1, round(l["weight"] * (1.5 if l["city"] else 1))))
    if s.get("any_fresher"):
        for w in ("fresher", "graduate trainee", "trainee", "entry level"):
            weights.setdefault(w, 2)
    weights.update(f.get("priority_keywords") or {})
    f["priority_keywords"] = weights
    out["filters"] = f
    return out


def coverage(cfg, scale: bool = False) -> dict:
    """How many searches each source has and runs a day (for the logs and the Usage page)."""
    s = cfg.get("search") or {}
    ts, locs = terms(s), locations(s)
    n_all = len(ts) * len(locs)
    n_india = len(ts) * sum(1 for l in locs if l["country"] == "India")
    res = {}
    for name, n in (("jsearch", n_all), ("jobspy", n_all), ("naukri", n_india), ("adzuna", n_india)):
        own = (cfg.get(name) or {}).get("daily")
        b = int(own) if own else (SCALE_BUDGET.get(name, DEFAULT_BUDGET[name]) if scale else DEFAULT_BUDGET[name])
        runs = (24 if scale else 8) if name == "adzuna" else 1
        wide = len(ts) + 2 * len(CONTACT) if any(l["country"] == "India" and not l["city"] for l in locs) else 0
        per_day = b * runs + wide if (scale and name == "jobspy") else min(n, b) * runs
        res[name] = {"searches": n, "per_day": per_day, "days_to_cover": -(-n // max(1, min(n, b * runs))) if n else 0}
    if n_india:
        k = sum(len(v) for v in boards.searches(ts).values())
        res["boards"] = {"searches": k, "per_day": k, "days_to_cover": 1}
    return res
