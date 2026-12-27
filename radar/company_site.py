"""Finds a hiring address (and a mobile number) on a company's own website, for good matches whose posting lists none.
Free: no key needed.

The website is guessed from the company's name (acme.com, acme.in, acme.co.in...) and must name the company on its home page;
when no guess fits, one plain Google search through Serper looks for it, a few times a day (SERPER_API_KEY). Then the contact,
careers and about pages are read for an address: careers@/hr@/jobs@ first, else info@/contact@. Only what the company itself
publishes on its site is used.
"""
import html
import logging
import re
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urljoin, urlsplit

import requests

from . import safe_http, usage

log = logging.getLogger("radar")
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
      "Accept-Language": "en"}
HIRING = re.compile(r"^(?:careers?|jobs?|hr[a-z]{0,8}|hiring|recruit\w*|talent\w*|people|resumes?|cv|apply|vacanc\w*|employment|humanresources?|join\w*|work)\d*(?:[._-]\w+)*@|"
                    r"^\w+[._-](?:hr|careers?|recruitment|jobs)@", re.I)
GENERAL = re.compile(r"^(?:info|contact(?:us)?|office|admin|enquir(?:y|ies)|inquir(?:y|ies)|mail|hello|corporate)@", re.I)
DIRECTORY = re.compile(r"(?:^|\.)(?:linkedin|indeed|naukri\w*|glassdoor|facebook|instagram|twitter|x|youtube|justdial|indiamart|zaubacorp|tofler|ambitionbox|"
                       r"wikipedia|crunchbase|quora|jobaaj|gov|shine|foundit|monster\w*|timesjobs|apna|internshala|bayt|gulftalent|zoominfo|rocketreach|apollo|"
                       r"signalhire|lusha|tradeindia|exportersindia|google|bing|jooble|adzuna|simplyhired|iimjobs|freshersworld|sulekha|dnb|"
                       r"moneycontrol|falconebiz|thecompanycheck|instafinancials|yellowpages|bloomberg|github|medium)\.", re.I)
_SUFFIX = {"pvt", "private", "ltd", "limited", "llp", "llc", "inc", "corp", "corporation", "co", "company", "plc", "fzco", "fze", "fzc", "wll", "gmbh", "the",
           "and", "of", "india", "indian", "uae", "oman", "qatar", "group", "opc", "pte", "sa", "ag", "bv"}
_COMMON = {"services", "service", "solutions", "solution", "technologies", "technology", "tech", "industries", "industry", "enterprises", "enterprise",
           "consultants", "consultancy", "consulting", "systems", "global", "international", "engineering", "engineers", "management", "digital", "infotech",
           "trading", "general", "manufacturing", "projects", "associates", "software", "business", "ventures", "products"}
_LINK = re.compile(r"""href\s*=\s*["']([^"'#]+)["'][^>]*>(.*?)</a>""", re.I | re.S)
_PAGE = re.compile(r"career|job|vacanc|join|work.?with|contact|reach|get.?in.?touch|connect|about|recruit|hiring", re.I)
_MAIL = re.compile(r"[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}", re.I)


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


_NO_NAME = re.compile(r"\b(?:leading|confidential|reputed|undisclosed|anonymous|client|mnc|hiring|company founded|jobs?\.com)\b", re.I)


def host_fits(company: str, host: str) -> bool:
    """The address carries the company's name or its initials ("hriindia.com" for Hygienic Research Institute): needed for
    a site found by searching, where a directory or a namesake can turn up."""
    h, ws = re.sub(r"[^a-z0-9]", "", host.lower()), words(company)
    initials = "".join(w[0] for w in re.findall(r"[a-z0-9]+", company.lower()) if w not in _SUFFIX)
    return any(w[:6] in h for w in ws if len(w) >= 4 and w not in _COMMON) or (len(initials) >= 3 and h.startswith(initials[:4]))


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


def is_theirs(company: str, page: str) -> bool:
    """The home page names the company: its own words close together in the title or the text."""
    text = re.sub(r"[^a-z0-9]+", " ", re.sub(r"(?is)<(script|style)\b.*?</\1>|<[^>]+>", " ", page[:200_000]).lower())
    if len(text) < 200 or re.search(r"domain (?:is )?(?:for sale|may be for sale|parked)|buy this domain", text):
        return False
    ws = words(company)
    own = [w for w in ws if w not in _COMMON] or ws
    return " ".join(ws[:2]) in text if len(ws) > 1 else bool(own) and len(own[0]) >= 6 and own[0] in text


def _uncloak(page: str) -> str:
    """Cloudflare hides addresses as data-cfemail="hex"."""
    def one(m):
        h = m.group(1)
        try:
            k = int(h[:2], 16)
            return " " + "".join(chr(int(h[i:i + 2], 16) ^ k) for i in range(2, len(h) - 1, 2)) + " "
        except ValueError:
            return " "
    return re.sub(r'data-cfemail="([0-9a-f]{6,})"', one, page, flags=re.I)


def addresses(page: str) -> list[str]:
    from .process import _AT, _DOT
    text = html.unescape(_uncloak(page)).replace("%40", "@")
    text = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", text)
    text += " " + _DOT.sub(".", _AT.sub("@", re.sub(r"<[^>]+>", " ", text)))
    return list(dict.fromkeys(m.lower().strip(".") for m in _MAIL.findall(text) if not re.search(r"\.(?:png|jpe?g|gif|webp|svg|js|css)$", m, re.I)))


def numbers(page: str) -> list[str]:
    """Mobile numbers a page shows, with country code: WhatsApp and call links first, then the text."""
    from .process import mobile, phones
    text = html.unescape(page)
    links = re.findall(r"(?:wa\.me/|whatsapp\.com/send/?\?phone=)\+?(\d{10,15})", text) + re.findall(r"""href\s*=\s*["']tel:([^"']{7,24})["']""", text, re.I)
    body = re.sub(r"<[^>]+>", " ", re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", text))
    return [n for n in dict.fromkeys(mobile(x) for x in links + phones(body)) if n]


def pick(found: list[str], host: str, company: str) -> dict | None:
    """The best address of theirs: a hiring one, else a general one. On their own domain, or a free mailbox that names them."""
    from .mailer import usable
    from .process import FREE_MAIL
    base = ".".join(host.split(".")[-(3 if re.search(r"\.(?:co|com|org|net)\.[a-z]{2}$", host) else 2):])
    own = [w for w in words(company) if len(w) >= 4]
    best = None
    for a in found:
        dom = a.split("@")[1]
        theirs = dom == base or dom.endswith("." + base) or (dom in FREE_MAIL and any(w in a for w in own))
        if not theirs or not usable(a):
            continue
        free = dom in FREE_MAIL  # small firms use one mailbox for everything: acme2015@gmail.com
        rank = 2 if HIRING.search(a) or free and re.search(r"hr|career|jobs?|recruit", a.split("@")[0]) else 1 if free or GENERAL.search(a) else 0
        if rank and (best is None or rank > best[0]):
            best = (rank, a)
    return {"email": best[1], "name": None, "position": None, "confidence": 80 if best[0] == 2 else 50} if best else None


def find(company: str, search=None) -> tuple[str | None, dict | None, str | None]:
    """(website, contact or None, mobile number or None) for a company name. search(query) returns Google results, or None
    to do without."""
    site = page = ""
    if _NO_NAME.search(company or ""):
        return None, None, None
    for dom in guesses(company):
        url, text = _get(f"https://{dom}", 6)
        if url and not DIRECTORY.search(_host(url)) and is_theirs(company, text):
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
    best = pick(found, host, company)
    if not best or best["confidence"] < 80:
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
            best = pick(found, host, company)
            if best and best["confidence"] >= 80:
                break
    usage.hit("company_site", 1 if best else 0)
    return host, best, calls[0] if calls else None


def find_many(companies: list[str], search=None, workers: int = 16) -> dict:
    """{company: (website, contact, mobile number)}, several at a time."""
    def one(c):
        try:
            return c, find(c, search)
        except Exception as ex:  # noqa: BLE001 - one odd website must not stop the others
            log.info("Company site for %s skipped (%s)", c, type(ex).__name__)
            return c, (None, None, None)
    with ThreadPoolExecutor(workers) as pool:
        return dict(pool.map(one, companies))
