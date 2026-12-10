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
searches through the day (new postings keep arriving), and raises the per-run Adzuna budget.
"""
import re

COUNTRIES = {  # label → JSearch country code, JobSpy/Indeed country, name written in search text
    "Oman": ("om", "oman", "Oman"),
    "UAE": ("ae", "united arab emirates", "United Arab Emirates"),
    "Saudi Arabia": ("sa", "saudi arabia", "Saudi Arabia"),
    "Qatar": ("qa", "qatar", "Qatar"),
    "Kuwait": ("kw", "kuwait", "Kuwait"),
    "Bahrain": ("bh", "bahrain", "Bahrain"),
    "India": ("in", "india", "India"),
}
DEFAULT_BUDGET = {"jsearch": 6, "naukri": 6, "jobspy": 48, "adzuna": 6}  # searches a day (Adzuna: per run)
SCALE_BUDGET = {"jobspy": 320, "adzuna": 10}
INDIA_ONLY_SITES = {"naukri"}
GULF_ONLY_SITES = {"bayt"}
GENERIC = {"engineer", "manager", "specialist", "executive", "analyst", "lead", "officer", "associate", "consultant",
           "coordinator", "supervisor", "senior", "junior", "sr", "jr", "intern", "trainee", "head", "assistant"}
TOO_BROAD = {"business", "process", "operations", "project", "data", "sales", "general", "technical", "office", "assistant"}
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
                and (x not in GULF_ONLY_SITES or l["country"] != "India")]

    jp["searches"] = [{"term": t, "sites": sites_for(l),
                       "location": {"name": _place(l), "country": COUNTRIES[l["country"]][1], "label": l["country"]}}
                      for t, l in allocate(ts, locs, budget("jobspy"), day_index, repeat=scale)]
    jp["hours_old"] = max(36, days * 24 + 12)
    jp["slots"] = 24 if scale else 8
    if scale:
        jp.setdefault("workers", 3)
        jp.setdefault("results_per_search", 50)
    out["jobspy"] = jp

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
        per_day = b * runs if (scale and name == "jobspy") else min(n, b) * runs
        res[name] = {"searches": n, "per_day": per_day, "days_to_cover": -(-n // max(1, min(n, b * runs))) if n else 0}
    return res
