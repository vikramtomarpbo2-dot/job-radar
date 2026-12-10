"""Clean → filter → extract contacts → score → dedupe."""
import html
import logging
import re
from collections import Counter
from urllib.parse import quote_plus

log = logging.getLogger("radar")

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}")
SKIP_EMAIL = re.compile(
    r"^(?:no-?reply|donotreply|do-not-reply|privacy|abuse|unsubscribe|support)@|@(?:example|sentry)\.|"
    r"\.(?:png|jpe?g|gif|webp|svg)$", re.I)
# +91 India, +968 Oman, +971 UAE, +966 KSA, +974 Qatar, +965 Kuwait, +973 Bahrain
PHONE_INTL_RE = re.compile(r"(?<![\w+])(?:\+|00)(?:91|968|971|966|974|965|973)[\s-]?\d(?:[\s-]?\d){6,10}(?!\d)")
PHONE_IN_RE = re.compile(r"(?<![\d+])[6-9]\d{4}[\s-]?\d{5}(?!\d)")
PHONE_CTX_RE = re.compile(r"(?:call|contact|mobile|mob|phone|ph|tel|whats\s?app)\W{0,12}(\+?\d[\d\s-]{6,16}\d)", re.I)
FREE_MAIL = {"gmail.com", "yahoo.com", "yahoo.co.in", "hotmail.com", "outlook.com",
             "rediffmail.com", "ymail.com", "live.com", "icloud.com"}
FEE_RE = re.compile(r"registration (?:fee|charge)|security deposit|processing fee|training fee|"
                    r"refundable (?:amount|deposit)|pay (?:rs\.?|inr|₹)\s?\d", re.I)
EXP_RE = re.compile(r"(\d{1,2})\s*(?:\+|plus)?\s*(?:(?:-|–|to)\s*\d{1,2}\s*)?\+?\s*(?:years?|yrs?)\b", re.I)


def clean(s: str) -> str:
    s = re.sub(r"<[^>]+>", " ", s or "")
    return re.sub(r"\s+", " ", html.unescape(s)).strip()


def _kw_re(words):
    words = [w for w in (words or []) if w]
    if not words:
        return None
    return re.compile(r"\b(?:" + "|".join(re.escape(w) for w in words) + r")\b", re.I)


def min_years(text: str):
    vals = [int(m.group(1)) for m in EXP_RE.finditer(text[:5000])]
    vals = [v for v in vals if v <= 20]
    return min(vals) if vals else None


_AT = re.compile(r"\s*(?:\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\}|\s@\s)\s*", re.I)
_DOT = re.compile(r"\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\})\s*", re.I)


def emails(text: str) -> list[str]:
    """Emails in a posting, including disguised ones like "hr [at] acme [dot] com" or "hr @ acme.com"."""
    out = []
    text = _DOT.sub(".", _AT.sub("@", text or ""))
    for m in EMAIL_RE.findall(text):
        m = m.lower().rstrip(".")
        if not SKIP_EMAIL.search(m) and m not in out:
            out.append(m)
    return out[:3]


def phones(text: str) -> list[str]:
    out, tails = [], set()
    for c in PHONE_INTL_RE.findall(text) + PHONE_IN_RE.findall(text) + PHONE_CTX_RE.findall(text):
        digits = re.sub(r"\D", "", c)
        if not 8 <= len(digits) <= 15 or digits[-8:] in tails:
            continue
        tails.add(digits[-8:])
        out.append(re.sub(r"\s+", " ", c.strip()))
    return out[:3]


_COUNTRY_CODES = {"om": "Oman", "in": "India", "ae": "UAE", "sa": "Saudi Arabia", "qa": "Qatar",
                  "kw": "Kuwait", "bh": "Bahrain"}
_COUNTRY_WORDS = [
    ("Oman", r"\boman\b|muscat|sohar|salalah|duqm|nizwa|sur\b|barka|rusayl"),
    ("UAE", r"\buae\b|united arab emirates|dubai|abu dhabi|sharjah|ajman|ras al khaimah|fujairah"),
    ("Saudi Arabia", r"saudi|riyadh|jeddah|dammam|al khobar|jubail"),
    ("Qatar", r"qatar|doha"),
    ("Kuwait", r"kuwait"),
    ("Bahrain", r"bahrain|manama"),
    ("India", r"\bindia\b|delhi|gurgaon|gurugram|noida|mumbai|bangalore|bengaluru|pune|hyderabad|chennai|kolkata|"
              r"ahmedabad|bhopal|indore|jaipur|haryana|maharashtra|karnataka|uttar pradesh|gujarat|tamil nadu"),
]


def country_of(location: str) -> str:
    loc = (location or "").lower()
    for code, name in _COUNTRY_CODES.items():
        if re.search(rf"(^|,\s*){code}$", loc):
            return name
    for name, rx in _COUNTRY_WORDS:
        if re.search(rx, loc):
            return name
    return ""


def recruiter_search_url(company: str) -> str:
    return "https://www.linkedin.com/search/results/people/?keywords=" + quote_plus(f"{company} HR recruiter")


def enrich(j):
    text = f"{j.description}\n{j.company}"
    j.emails, j.phones = emails(text), phones(text)
    if any(e.split("@")[1] in FREE_MAIL for e in j.emails):
        j.flags.append("Personal email as contact: verify before sharing documents")
    if FEE_RE.search(j.description):
        j.flags.append("Mentions a fee/deposit: likely scam")


def run(jobs, f):
    inc, exc = _kw_re(f.get("title_include")), _kw_re(f.get("title_exclude"))
    companies = _kw_re(f.get("companies"))  # postings from companies you search for always count as your field
    fresher = _kw_re(f.get("fresher_words"))  # "any entry-level job is welcome": fresher postings count too
    desc_fallback = f.get("include_description_match", True)
    max_y = f.get("max_experience_years")
    pri = [(re.compile(rf"\b{re.escape(k)}\b", re.I), w) for k, w in (f.get("priority_keywords") or {}).items()]

    out, dropped = {}, Counter()
    for j in jobs:
        j.title, j.company, j.location = clean(j.title), clean(j.company), clean(j.location)
        j.description = clean(j.description)
        if not j.title:
            continue
        if exc and exc.search(j.title):
            dropped["excluded title"] += 1
            continue
        if inc and not inc.search(j.title) and not (companies and companies.search(j.company)) \
                and not (fresher and fresher.search(f"{j.title} {j.description[:3000]}")):
            hits = {m.lower() for m in inc.findall(j.description[:3000])} if desc_fallback else set()
            if len(hits) < 2:
                dropped["not your field"] += 1
                continue
        if max_y is not None:
            if j.exp_months and j.exp_months > max_y * 12:
                dropped["too much experience"] += 1
                continue
            y = min_years(j.description)
            if y is not None and y > max_y:
                dropped["too much experience"] += 1
                continue

        enrich(j)
        j.country = j.country or country_of(j.location)
        body = f"{j.description} {j.location}"
        j.score = sum(3 * w if rx.search(j.title) else (w if rx.search(body) else 0) for rx, w in pri)
        j.score += 2 if (j.emails or j.phones) else 0
        if j.flags and "scam" in " ".join(j.flags):
            j.score -= 10

        k = j.key
        if k in out:  # same job from two sources: keep the richer one, merge contacts
            prev = out[k]
            best, other = (j, prev) if len(j.description) > len(prev.description) else (prev, j)
            best.emails = list(dict.fromkeys(best.emails + other.emails))[:3]
            best.phones = list(dict.fromkeys(best.phones + other.phones))[:3]
            best.score = max(best.score, other.score)
            out[k] = best
            dropped["duplicate"] += 1
        else:
            out[k] = j

    if dropped:
        log.info("Dropped: %s", ", ".join(f"{v} {k}" for k, v in dropped.items()))
    return sorted(out.values(), key=lambda j: j.score, reverse=True)
