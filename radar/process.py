"""Clean → filter → extract contacts → score → dedupe."""
import html
import logging
import re
from collections import Counter
from urllib.parse import quote_plus

from . import fields

log = logging.getLogger("radar")

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}")
SKIP_EMAIL = re.compile(
    r"^(?:no-?reply|donotreply|do-not-reply|privacy|abuse|unsubscribe|support)@|@(?:example|sentry)\.|"
    r"\.(?:png|jpe?g|gif|webp|svg)$", re.I)
# a pattern and nobody's inbox: "our mails come from accounts formatted as name@acme.com"
PLACEHOLDER = re.compile(r"^(?:your[._-]?)?(?:(?:first|last|full|user|sur)?[._-]?name|e-?mail[._-]?(?:id|address))@|"
                         r"^first(?:[._-]?name)?[._-]?last(?:[._-]?name)?@|^(?:your[._-]?(?:e?mail|id)|someone|somebody|sample|xyz|xxx+)@", re.I)
# +91 India, +968 Oman, +971 UAE, +966 KSA, +974 Qatar, +965 Kuwait, +973 Bahrain
PHONE_INTL_RE = re.compile(r"(?<![\w+])(?:\+|00)(?:91|968|971|966|974|965|973)[\s-]?\d(?:[\s-]?\d){6,10}(?!\d)")
PHONE_IN_RE = re.compile(r"(?<![\d+])[6-9]\d{4}[\s-]?\d{5}(?!\d)")
PHONE_CTX_RE = re.compile(r"(?:call|contact|mobile|mob|phone|ph|tel|whats\s?app)\W{0,12}(\+?\d[\d\s-]{6,16}\d)", re.I)
FREE_MAIL = {"gmail.com", "yahoo.com", "yahoo.co.in", "hotmail.com", "outlook.com",
             "rediffmail.com", "ymail.com", "live.com", "icloud.com"}
FEE_RE = re.compile(r"registration (?:fee|charge|amount)|security (?:deposit|amount|money)|processing (?:fee|charge)|"
                    r"training (?:fee|charge)|(?:kit|uniform|laptop|documentation|verification|interview|joining) "
                    r"(?:fee|charges?|deposit)|refundable (?:amount|deposit|fee)|"
                    r"(?:you (?:have|need) to|candidates? (?:have|need) to|must|kindly) (?:first )?(?:pay|deposit)\b|"
                    r"(?:deposit|pay) (?:of )?(?:rs\.?|inr|₹)\s?\d[\d,]*\s*(?:/-)?\s*(?:as|for|towards)\b", re.I)
# fake "jobs": fee-taking, earn-from-home and chat-only offers. These are dropped, never shown or applied to.
SCAM_RE = re.compile(r"earn (?:rs\.?|inr|₹)?\s?\d[\d,]*\s*(?:/-)?\s*(?:per|a|daily|weekly|every)\s*(?:day|week)|"
                     r"(?:daily|weekly) (?:payment|payout|income)|no interview,? direct joining.*(?:fee|deposit)|"
                     r"(?:contact|apply|message) (?:only )?(?:on|via) (?:whatsapp|telegram) only|"
                     r"part[- ]time .{0,40}(?:like|subscribe|review|rating) task|typing job.{0,40}earn|"
                     r"guaranteed (?:job|placement).{0,60}(?:fee|pay|deposit)", re.I | re.S)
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


# the next word stuck to an address: "hr@acme.comMobile", "hr@acme.co.inor call", "cv@acme.com.Regards". Real endings that begin alike stay.
_REAL_TLD = set("com net org biz edu gov global group tech online services solutions careers jobs work world community company compare computer comsec coach codes coffee college cologne condos construction consulting contact contractors "
                "cooking cool coop corsica country coupon coupons courses inc industries infiniti info ing ink institute insurance insure int "
                "international intuit investments netbank netflix network organic".split())
_STUCK = re.compile(r"\.(com|net|org|co\.in|in)\.?([a-z]{2,})$")


# the word before stuck to it: "share your CV tohr@acme.com"
STUCK_BEFORE = re.compile(r"^(?:mailto|to|e?mail(?:id)?)(?=(?:hr\d*|hrd|careers?|jobs?|info|recruit(?:ment|er|ing)?|resumes?|cvs?|hiring|contact|talent)@)")


def unglue(raw: str) -> str:
    """An address without the words that stuck to its start or end."""
    raw = re.sub(r"(\.(?:com|net|org|in))\.?[A-Z][a-z]\w*$", r"\1", raw).lower().rstrip(".")
    raw = STUCK_BEFORE.sub("", raw)
    m, last = _STUCK.search(raw), raw.rsplit(".", 1)[-1]
    if not m or len(last) == 2 or last in _REAL_TLD:  # acme.com, acme.com.sa, acme.co.in, acme.company
        return raw
    return raw[:m.start()] + "." + m.group(1)


# "our mails come from an @ acme.com address" names a domain, not the inbox an@acme.com
_NOT_A_NAME = re.compile(r"\b(?:an?|the|from|your|our|any|with|in|to|is|are|or|and|by|of|on|for|via|official|valid|corporate)\s@\s", re.I)
# the inbox for people who need help to apply because of a disability; nobody reads applications there. Housing that comes with
# the job ("accommodation provided, CV to ...") is not meant.
_HELP_TO_APPLY = re.compile(r"reasonable accommodation|(?:request|seek)\w*\s(?:\w+\s){0,2}accommodation|"
                            r"accommodations?\s(?:for|during|in|to)\s(?:\w+\s){0,3}(?:appl|interview|recruit|hiring|selection)|"
                            r"(?:due to|because of)\s(?:a|an|any|your)\s(?:\w+\s)?disabilit", re.I)
_SEND_CV = re.compile(r"\b(?:cvs?|resumes?|résumés?|curriculum|portfolio)\b", re.I)
_HIRING_BOX = re.compile(r"hr|career|job|recruit|talent|hiring|resume|cv|apply|people", re.I)


def emails(text: str) -> list[str]:
    """Emails in a posting, including disguised ones like "hr [at] acme [dot] com" or "hr @ acme.com"."""
    out = []
    text = _DOT.sub(".", _AT.sub("@", _NOT_A_NAME.sub("; ", text or "")))
    for hit in EMAIL_RE.finditer(text):
        m = unglue(hit.group())
        if SKIP_EMAIL.search(m) or PLACEHOLDER.search(m) or m in out:
            continue
        before = text[max(0, hit.start() - 160):hit.start()]
        if _HELP_TO_APPLY.search(before) and not _SEND_CV.search(before[-80:]) and not _HIRING_BOX.search(m.split("@")[0]):
            continue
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


_MOBILE = {"India": ("91", r"[6-9]\d{9}"), "Oman": ("968", r"[79]\d{7}"), "UAE": ("971", r"5\d{8}"), "Saudi Arabia": ("966", r"5\d{8}"),
           "Qatar": ("974", r"[3567]\d{7}"), "Kuwait": ("965", r"[569]\d{7}"), "Bahrain": ("973", r"[36]\d{7}")}


def mobile(raw, country: str = "India") -> str:
    """The number with its country code, digits only, when it is a mobile (so it can be on WhatsApp); '' for anything else."""
    n = re.sub(r"\D", "", str(raw or "")).lstrip("0")
    full = n if any(re.fullmatch(code + rx, n) for code, rx in _MOBILE.values()) else ""
    if not full:
        for name in dict.fromkeys((country or "India", "India")):
            code, rx = _MOBILE.get(name, _MOBILE["India"])
            if re.fullmatch(rx, n):
                full = code + n
                break
    return "" if len(set(full[-8:])) < 3 or full[-10:] == "9876543210" else full  # 9999999999 and the like


def pretty_phone(n: str) -> str:
    """917000012345 is +91 70000 12345."""
    code = next((c for c, rx in _MOBILE.values() if re.fullmatch(c + rx, n)), "")
    rest = n[len(code):]
    half = 5 if len(rest) == 10 else 4
    return f"+{code} {rest[:-half]} {rest[-half:]}" if code else n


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
    j.title = re.sub(r"\s{2,}", " ", re.sub(r"[*~^]+|(?<![CF])#(?!\d)|^[\s\"'!.,:;|_-]+|[\s\"'!,:;|_-]+$", " ", j.title)).strip() or j.title
    text = f"{j.description}\n{j.company}"
    j.emails, j.phones = emails(text), phones(text)
    if any(e.split("@")[1] in FREE_MAIL for e in j.emails):
        j.flags.append("Personal email as contact: verify before sharing documents")
    if WALKIN_RE.search(f"{j.title}\n{j.description[:3000]}"):
        j.flags.append("Walk-in interview")
    if FEE_RE.search(j.description) or SCAM_RE.search(f"{j.title}\n{j.description}"):
        j.flags.append("Mentions a fee/deposit: likely scam")


WALKIN_RE = re.compile(r"walk[\s-]?ins?\s*(?:interview|drive|recruitment)|\bwalkin\b|walk[\s-]?in\s*(?:date|venue|timing|on\b)", re.I)
_MON = {m: i + 1 for i, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split())}


def find_datetime(text: str, now=None):
    """First date (and time) mentioned in text, e.g. '15th Dec at 11 AM', 'Dec 15', '15/12/2026', 'tomorrow'.
    Returns a naive local datetime (10:00 when no time is given) or None."""
    import datetime as _dt
    now = now or _dt.datetime.now()
    t = text or ""
    day = month = year = None
    m = re.search(r"\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s*(\d{4})?", t, re.I) \
        or re.search(r"\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(\d{4})?", t, re.I)
    if m:
        a, b, y = m.groups()
        day, month = (int(a), _MON[b[:3].lower()]) if a.isdigit() else (int(b), _MON[a[:3].lower()])
        year = int(y) if y else None
    else:
        m = re.search(r"\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b", t)  # Indian order: day/month/year
        if m:
            day, month, year = int(m.group(1)), int(m.group(2)), int(m.group(3))
            year += 2000 if year < 100 else 0
        elif re.search(r"\btomorrow\b", t, re.I):
            d = now + _dt.timedelta(days=1)
            day, month, year = d.day, d.month, d.year
        elif re.search(r"\btoday\b", t, re.I):
            day, month, year = now.day, now.month, now.year
    if not day or not month or not 1 <= month <= 12:
        return None
    hour, minute = 10, 0
    tm = re.search(r"\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)", t, re.I)
    if tm:
        hour, minute = int(tm.group(1)) % 12, int(tm.group(2) or 0)
        hour += 12 if tm.group(3).lower().startswith("p") else 0
    try:
        when = _dt.datetime(year or now.year, month, day, hour, minute)
    except ValueError:
        return None
    if not year and when < now - _dt.timedelta(days=30):  # "5 Jan" in December means next year
        when = when.replace(year=when.year + 1)
    return when


def is_scam(j) -> bool:
    return any("scam" in f for f in (j.flags or []))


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
        if fields.needs_other(j.title) or fields.restricted(j.title, j.description):
            dropped["another field, degree or group"] += 1  # dentist, teacher, women only, nationals only...
            continue
        if fields.unwanted(j.title):
            dropped["sales, logistics or another line you leave out"] += 1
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
        if is_scam(j):  # asks for money or is an earn-from-home offer: drop it
            dropped["likely scam"] += 1
            continue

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
