"""One universal search for every source.

Settings → Search holds just two things:
  what   roles, skills and companies (any mix, any number)
  where  locations (countries and/or cities)

Every source's queries are built from those: each term x location is one search. Sources with paid or capped
quotas get a daily budget and rotate through the combinations day by day, so a long list is still fully covered
over a few days without going over any limit. Sources that only cover India (Adzuna, Naukri) get only the
Indian locations.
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
GENERIC = {"engineer", "manager", "specialist", "executive", "analyst", "lead", "officer", "associate", "consultant",
           "coordinator", "supervisor", "senior", "junior", "sr", "jr", "intern", "trainee", "head", "assistant"}
TOO_BROAD = {"business", "process", "operations", "project", "data", "sales", "general", "technical", "office"}


def enabled(cfg) -> bool:
    s = cfg.get("search") or {}
    return bool(terms(s) and locations(s))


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
            out.append({"country": country, "city": city})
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


def build(cfg, day_index: int, run_index: int = 0) -> dict:
    """Returns a copy of cfg whose per-source query lists come from the universal search."""
    s = cfg.get("search") or {}
    ts, locs = terms(s), locations(s)
    if not ts or not locs:
        return cfg
    out = dict(cfg)
    days = int(s.get("posted_days") or 1)
    combos = [(t, l) for l in locs for t in ts]
    india = [(t, l) for t, l in combos if l["country"] == "India"]

    def budget(name):
        return int((cfg.get(name) or {}).get("daily") or DEFAULT_BUDGET[name])

    js = dict(cfg.get("jsearch") or {})
    js["queries"] = [{"q": f"{t} jobs in {_place(l)}", "country": COUNTRIES[l["country"]][0]}
                     for t, l in rotate(combos, budget("jsearch"), day_index)]
    js["date_posted"] = "3days" if days <= 3 else "week"
    out["jsearch"] = js

    az = dict(cfg.get("adzuna") or {})
    az["queries"] = [dict({"what": t, "country": "in"}, **({"where": l["city"]} if l["city"] else {}))
                     for t, l in rotate(india, budget("adzuna"), run_index)]
    az["max_days_old"] = max(2, days)
    out["adzuna"] = az

    nk = dict(cfg.get("naukri") or {})
    nk["queries"] = [dict({"keywords": t}, **({"location": l["city"].lower()} if l["city"] else {}))
                     for t, l in rotate(india, budget("naukri"), day_index)]
    nk["freshness"] = 1 if days <= 1 else 3 if days <= 3 else 7
    out["naukri"] = nk

    jp = dict(cfg.get("jobspy") or {})
    jp["searches"] = [{"term": t, "location": {"name": _place(l), "country": COUNTRIES[l["country"]][1],
                                               "label": l["country"]}}
                      for t, l in rotate(combos, budget("jobspy"), day_index)]
    jp["hours_old"] = max(36, days * 24 + 12)
    out["jobspy"] = jp

    f = dict(cfg.get("filters") or {})
    f["title_include"] = list(dict.fromkeys(keep_words(s) + [w.lower() for w in f.get("title_include") or []]))
    f["companies"] = [c for c in (s.get("companies") or []) if str(c).strip()]
    weights = {}
    for c in f["companies"]:
        weights[c.lower()] = 5
    for t in s.get("roles") or []:
        weights.setdefault(str(t).lower(), 4)
    for t in s.get("skills") or []:
        weights.setdefault(str(t).lower(), 3)
    for l in locs:
        weights.setdefault((l["city"] or l["country"]).lower(), 3 if l["city"] else 2)
    weights.update(f.get("priority_keywords") or {})
    f["priority_keywords"] = weights
    out["filters"] = f
    return out


def coverage(cfg) -> dict:
    """How many searches each source has and runs a day (for the logs and the Usage page)."""
    s = cfg.get("search") or {}
    ts, locs = terms(s), locations(s)
    n_all = len(ts) * len(locs)
    n_india = len(ts) * sum(1 for l in locs if l["country"] == "India")
    res = {}
    for name, n in (("jsearch", n_all), ("jobspy", n_all), ("naukri", n_india), ("adzuna", n_india)):
        b = int((cfg.get(name) or {}).get("daily") or DEFAULT_BUDGET[name])
        per_day = min(n, b) if name != "adzuna" else min(n, b) * 8
        res[name] = {"searches": n, "per_day": per_day, "days_to_cover": -(-n // max(1, min(n, b))) if n else 0}
    return res
