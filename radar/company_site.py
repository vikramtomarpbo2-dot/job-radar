"""Finds a hiring address (and a mobile number) on a company's own website, for good matches whose posting lists none.
Free: no key needed.

The website is guessed from the company's name (acme.com, acme.in, acme.co.in...) and must name the company on its home page;
when no guess fits, one plain Google search through Serper looks for it, a few times a day (SERPER_API_KEY). Then the contact,
careers and about pages are read for an address: careers@/hr@/jobs@ first, else info@/contact@. Only what the company itself
shows its visitors is used: not an address left in the page's code, one in a warning about fake recruiters, or one on a job board
that lists the company.
"""
import html
import logging
import re
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import unquote, urljoin, urlsplit

import requests

from . import safe_http, usage

log = logging.getLogger("radar")
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
      "Accept-Language": "en"}
HIRING = re.compile(r"^(?:careers?|jobs?|hr[a-z]{0,8}|hiring|recruit\w*|talent\w*|people|resumes?|cv|apply|vacanc\w*|employment|humanresources?|join\w*|work)\d*(?:[._-]\w+)*@|"
                    r"^\w+[._-](?:hr|careers?|recruitment|jobs)@", re.I)
GENERAL = re.compile(r"^(?:info|contact(?:us)?|office|admin|enquir(?:y|ies)|inquir(?:y|ies)|mail|hello|corporate)@", re.I)
_HR = re.compile(r"^(?:\w+[._-])?(?:hr|human)", re.I)
DIRECTORY = re.compile(r"(?:^|\.)(?:linkedin|indeed|naukri\w*|glassdoor|facebook|instagram|twitter|x|youtube|justdial|indiamart|zaubacorp|tofler|ambitionbox|"
                       r"wikipedia|crunchbase|quora|jobaaj|gov|shine|foundit|monster\w*|timesjobs|apna|internshala|bayt|gulftalent|zoominfo|rocketreach|apollo|"
                       r"signalhire|lusha|placementindia|tradeindia|exportersindia|google|bing|jooble|adzuna|simplyhired|iimjobs|freshersworld|sulekha|dnb|"
                       r"moneycontrol|falconebiz|thecompanycheck|instafinancials|yellowpages|bloomberg|github|medium)\.", re.I)
_SUFFIX = {"pvt", "private", "ltd", "limited", "llp", "llc", "inc", "corp", "corporation", "co", "company", "plc", "fzco", "fze", "fzc", "wll", "gmbh", "the",
           "and", "of", "india", "indian", "uae", "oman", "qatar", "group", "opc", "pte", "sa", "ag", "bv"}
_COMMON = {"services", "service", "solutions", "solution", "technologies", "technology", "tech", "industries", "industry", "enterprises", "enterprise",
           "consultants", "consultancy", "consulting", "systems", "global", "international", "engineering", "engineers", "management", "digital", "infotech",
           "trading", "general", "manufacturing", "projects", "associates", "software", "business", "ventures", "products"}
# words that so many companies share that a website or a mailbox with one of them needn't be this company's
_SHARED = _COMMON | set("""academy agro all auto automation automobile automobiles bank builders capital career careers chemical chemicals college computer computers construction
    constructions consultant corporate creative data design designs developers education electric electrical electricals electronics energy exports finance financial fire first
    food foods garments health healthcare hiring hospital hospitals hotel hotels hr impex infra infrastructure institute insurance interior interiors job jobs logistics manpower
    marketing media medical metal metals motors national network networks new packaging pharma pharmaceutical pharmaceuticals placement placements plastics polymers power
    professional realty recruiters recruitment retail safety school security shree shri smart solar sri staffing steel steels stores studio studios talent textiles tours
    transport travels university world""".split())
_BOARD = re.compile(r"jobs|careers|naukri|vacanc|placement|recruit", re.I)
_LINK = re.compile(r"""href\s*=\s*["']([^"'#]+)["'][^>]*>(.*?)</a>""", re.I | re.S)
_PAGE = re.compile(r"career|job|vacanc|join|work.?with|contact|reach|get.?in.?touch|connect|about|recruit|hiring", re.I)
_MAIL = re.compile(r"[a-z0-9._%+-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}", re.I)


def words(company: str) -> list[str]:
    """The words that make a company's name its own: "Moldman Precissions Pvt Ltd" gives moldman, precissions."""
    ws = [w for w in re.findall(r"[a-z0-9]+", re.sub(r"\(.*?\)|'s\b", " ", (company or "").lower())) if w not in _SUFFIX]
    return ws[:5]


def guesses(company: str) -> list[str]:
    ws = words(company)
    own = [w for w in ws if w not in _COMMON]
    if not own or len("".join(own)) < 4:
        return []
    names = ["".join(ws[:2]), "".join(ws), "".join(own[:2]), own[0] if len(own[0]) >= 6 else "", "-".join(ws[:2])]
    names = [n for n in dict.fromkeys(names) if 4 <= len(n) <= 40]
    return [f"{n}.{t}" for n in names[:4] for t in ("com", "in", "co.in")]


SURE = (90, 65)          # confidence of a hiring address and of a general one
OLD_SURE = (80, 50, 60)  # found under weaker rules: 80 and 50 when a page's code counted too, 60 before LOCAL (contacts.recheck reads them again)
# a place where you look for work, on the website or in its address: without one, the general inbox may be a namesake's abroad
LOCAL = re.compile(r"\b(?:india|bharat|pvt|oman|uae|emirates|qatar|kuwait|bahrain|gcc|middle east|saudi arabia|ksa|muscat|sohar|dubai|abu dhabi|sharjah|riyadh|jeddah|dammam|doha|manama|"
                   r"mumbai|delhi|noida|gurgaon|gurugram|faridabad|ghaziabad|bengaluru|bangalore|hyderabad|secunderabad|chennai|pune|kolkata|ahmedabad|jaipur|indore|kochi|cochin|coimbatore|"
                   r"surat|vadodara|rajkot|nagpur|nashik|lucknow|kanpur|chandigarh|mohali|bhopal|thane|visakhapatnam|bhubaneswar|goa|gujarat|maharashtra|telangana|karnataka|tamil ?nadu|"
                   r"kerala|haryana|rajasthan|punjab|uttar pradesh|madhya pradesh|west bengal|odisha|andhra pradesh)\b|\+\s?(?:91|968|971|966|974|965|973)\b", re.I)
_LOCAL_HOST = re.compile(r"\.(?:in|om|ae|sa|qa|kw|bh)$|india", re.I)
_NO_NAME = re.compile(r"\b(?:leading|confidential|reputed|undisclosed|anonymous|client|mnc|hiring|company founded|jobs?\.com)\b", re.I)


def _own(company: str) -> list[str]:
    """What an address must carry to be this company's: a word of its name that others don't share, else the name itself ("sunpharma")."""
    ws = words(company)
    return [w for w in ws if len(w) >= 4 and w not in _SHARED] or [n for n in ["".join(ws[:2])] if len(n) >= 6]


def _base(host: str) -> str:
    """The part of a host that a company registers: "acme.co.in" of "careers.acme.co.in"."""
    return ".".join(host.split(".")[-(3 if re.search(r"\.(?:co|com|org|net)\.[a-z]{2}$", host) else 2):])


def host_fits(company: str, host: str) -> bool:
    """The address carries the company's name or its initials ("hriindia.com" for Hygienic Research Institute): needed for
    a site found by searching, where a directory, a job board or a namesake can turn up."""
    h = re.sub(r"[^a-z0-9]", "", _base(host.lower()))
    if _BOARD.search(h) and not _BOARD.search(company):
        return False
    initials = "".join(w[0] for w in re.findall(r"[a-z0-9]+", company.lower()) if w not in _SUFFIX)
    return any(w[:6] in h if w not in _SHARED else w in h for w in _own(company)) or (len(initials) >= 3 and h.startswith(initials[:4]))


def _get(url: str, timeout: float = 7) -> tuple[str, str]:
    """(final address, page text) or ('', '')."""
    try:
        with safe_http.get(url, headers=UA, timeout=timeout, stream=True, allow_redirects=True) as r:
            if r.status_code != 200 or "html" not in r.headers.get("content-type", "html"):
                return "", ""
            raw = r.raw.read(400_000, decode_content=True) or b""
            return r.url, raw.decode(r.encoding or "utf-8", errors="replace")
    except (requests.RequestException, OSError, ValueError, LookupError):
        return "", ""


def _host(url: str) -> str:
    return re.sub(r"^www\.", "", (urlsplit(url).hostname or "").lower())


def is_theirs(company: str, page: str, known: bool = False) -> bool:
    """The home page names the company: its own words close together in the title or the text. For the site known to be theirs, whose
    address carries the name, one word of it is enough ("Fabrikam Gases" for Fabrikam Specialty Gases)."""
    text = re.sub(r"[^a-z0-9]+", " ", re.sub(r"(?is)<(script|style)\b.*?</\1>|<[^>]+>", " ", page[:200_000]).lower())
    if len(text) < 200 or re.search(r"domain (?:is )?(?:for sale|may be for sale|parked)|buy this domain", text):
        return False
    if known and any(w in text for w in _own(company)):
        return True
    ws = words(company)
    own = [w for w in ws if w not in _COMMON] or ws
    first = ws[:2] if any(w not in _SHARED for w in ws[:2]) else ws  # "National Institute" could be anybody: the whole name then
    return " ".join(first) in text if len(ws) > 1 else bool(own) and len(own[0]) >= 6 and own[0] in text


def not_theirs(company: str, host: str) -> bool:
    """This website answers and is somebody else's: a job board, a directory, a namesake. False when it can't be read now."""
    fits = host_fits(company, host)
    if DIRECTORY.search(host) or not (fits or host in guesses(company)):
        return True
    page = _get(f"https://{host}", 6)[1] or _get(f"https://www.{host}", 6)[1]
    return len(page) > 2000 and not is_theirs(company, page, fits)


def _uncloak(page: str) -> str:
    """Cloudflare hides addresses as data-cfemail="hex" and in links to /cdn-cgi/l/email-protection#hex; a browser shows them."""
    def one(m):
        h = m.group(1)
        try:
            k = int(h[:2], 16)
            return "".join(chr(int(h[i:i + 2], 16) ^ k) for i in range(2, len(h) - 1, 2))
        except ValueError:
            return ""
    page = re.sub(r'<[^<>]*data-cfemail="([0-9a-f]{6,})"[^<>]*>', lambda m: f" {one(m)} ", page, flags=re.I)
    return re.sub(r"(?:https?://[\w.-]{1,100})?/cdn-cgi/l/email-protection#([0-9a-f]{6,})", lambda m: "mailto:" + one(m), page, flags=re.I)


# what a visitor doesn't see: the page's code, comments, and elements that are switched off (often a trap for robots)
_UNSEEN = re.compile(r"<!--.*?(?:-->|\Z)|<(script|style|template|noscript)\b.*?(?:</\1\s*>|\Z)|<(\w+)\b[^<>]*\bdisplay\s*:\s*none[^<>]*>[^<]*</\2\s*>", re.I | re.S)
_MAILTO = re.compile(r"""href\s*=\s*["']?\s*mailto:([^"'<>?\s]+)""", re.I)
_WARNING = re.compile(r"fraud|\bfake|scam|impersonat|phishing|look-?\s?alike|beware|not (?:affiliated|associated) with|unauthori[sz]ed", re.I)


def addresses(page: str) -> list[str]:
    """The addresses a page shows or links to. An address that is only in its code (an old form's, a template's) mostly bounces. A free
    mailbox next to words like "fraud" is one the company warns about."""
    from .process import _AT, _DOT, FREE_MAIL
    page = _UNSEEN.sub(" ", _uncloak(page))
    text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^<>]+>", " ", page)).replace("%40", "@")).lower()
    links = " ".join(unquote(m) for m in _MAILTO.findall(html.unescape(page)))
    found = [m.strip(".") for m in _MAIL.findall(f"{links} {text} {_DOT.sub('.', _AT.sub('@', text))}".lower())]

    def warned(a):
        return a.split("@")[1] in FREE_MAIL and any(_WARNING.search(text[max(0, m.start() - 300):m.end() + 300]) for m in re.finditer(re.escape(a), text))
    return [a for a in dict.fromkeys(found) if not re.search(r"\.(?:png|jpe?g|gif|webp|svg|js|css)$", a) and not warned(a)]


def numbers(page: str) -> list[str]:
    """Mobile numbers a page shows, with country code: WhatsApp and call links first, then the text."""
    from .process import mobile, phones
    text = html.unescape(page)
    links = re.findall(r"(?:wa\.me/|whatsapp\.com/send/?\?phone=)\+?(\d{10,15})", text) + re.findall(r"""href\s*=\s*["']tel:([^"']{7,24})["']""", text, re.I)
    body = re.sub(r"<[^>]+>", " ", re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", text))
    return [n for n in dict.fromkeys(mobile(x) for x in links + phones(body)) if n]


def pick(found: list[str], host: str, company: str) -> dict | None:
    """The best address of theirs: a hiring one, else a general one. On their own domain, or a free mailbox that names them (small firms
    use one for everything: acme2015@gmail.com), which comes after one of the same sort on their domain."""
    from .mailer import usable
    from .process import FREE_MAIL
    base, own = _base(host), _own(company)
    best = None
    for a in found:
        dom = a.split("@")[1]
        free = dom in FREE_MAIL
        if not (dom == base or dom.endswith("." + base) or (free and any(w in a for w in own))) or not usable(a):
            continue
        hiring = HIRING.search(a) or free and re.search(r"hr|career|jobs?|recruit", a.split("@")[0])
        rank = 2 * bool(hiring) + (1 if free else 2) if hiring or free or GENERAL.search(a) else 0
        if rank and (best is None or rank > best[0]):
            best = (rank, a)
    return {"email": best[1], "name": None, "position": None, "confidence": SURE[0] if best[0] > 2 else SURE[1]} if best else None


def unproven(address: str) -> bool:
    """For an address read off a website: careers@ and the like, or a free mailbox. Sites show them long after, or before, anybody has set
    them up: of the first 34 such mails 6 bounced, of 37 to hr@ or info@ there 1, of 369 to addresses in postings 12."""
    from .process import FREE_MAIL
    return address.rsplit("@", 1)[-1] in FREE_MAIL or bool(HIRING.search(address)) and not _HR.search(address)


def find(company: str, search=None, known: str | None = None) -> tuple[str | None, dict | None, str | None]:
    """(website, contact or None, mobile number or None) for a company name. search(query) returns Google results, or None
    to do without. known: the website found for it earlier, tried first."""
    site = page = ""
    if _NO_NAME.search(company or ""):
        return None, None, None
    names, fits = guesses(company), bool(known) and host_fits(company, known)
    if known and (fits or known in names):
        names = [known, f"www.{known}"] + names
    for dom in dict.fromkeys(names):
        url, text = _get(f"https://{dom}", 6)
        if url and not DIRECTORY.search(_host(url)) and is_theirs(company, text, fits and dom.endswith(known)):
            site, page = url, text
            break
    if not site and search:
        for row in (search(f"{company} official website contact email careers") or [])[:5]:
            link = row.get("link") or ""
            if not link or DIRECTORY.search(_host(link)):
                continue
            url, text = _get(link, 7)
            if url and host_fits(company, _host(url)) and is_theirs(company, text):
                site, page = url, text
                break
    if not site:
        return None, None, None
    host, found, calls = _host(site), addresses(page), numbers(page)
    local = bool(_LOCAL_HOST.search(host) or LOCAL.search(page))
    best = pick(found, host, company)
    if not best or best["confidence"] < SURE[0]:
        links = []
        for href, label in _LINK.findall(page):
            u = urljoin(site, href.strip())
            if u.startswith("http") and _host(u).endswith(host) and _PAGE.search(href + " " + re.sub(r"<[^>]+>", " ", label)) and u not in links:
                links.append(u)
        links.sort(key=lambda u: 0 if re.search(r"career|job|vacanc|join|recruit|hiring", u, re.I) else 1 if re.search(r"contact|reach", u, re.I) else 2)
        for u in (links or [urljoin(site, "/contact-us"), urljoin(site, "/contact"), urljoin(site, "/careers")])[:4]:
            _, text = _get(u, 7)
            found += addresses(text)
            calls += numbers(text)
            local = local or bool(LOCAL.search(text))
            best = pick(found, host, company)
            if best and best["confidence"] >= SURE[0]:
                break
    if best and best["confidence"] < SURE[0] and not local:  # "Matrix USA" hiring in Hyderabad isn't the Matrix USA of matrixusa.com
        best = None
    usage.hit("company_site", 1 if best else 0)
    return host, best, calls[0] if calls else None


def find_many(companies: list[str], search=None, workers: int = 16, known: dict | None = None) -> dict:
    """{company: (website, contact, mobile number)}, several at a time. known: {company: its website}, where one was found before."""
    def one(c):
        try:
            return c, find(c, search, (known or {}).get(c))
        except Exception as ex:  # noqa: BLE001 - one odd website must not stop the others
            log.info("Company site for %s skipped (%s)", c, type(ex).__name__)
            return c, (None, None, None)
    with ThreadPoolExecutor(workers) as pool:
        return dict(pool.map(one, companies))
