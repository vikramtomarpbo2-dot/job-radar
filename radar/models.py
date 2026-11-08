import hashlib
import re
from dataclasses import dataclass, field
from urllib.parse import urlsplit

# Stable job IDs inside common job-board URLs (tracking params differ per email, IDs don't)
_ID_PATTERNS = [
    (re.compile(r"linkedin\.com/(?:comm/)?jobs/view/(?:[^/?]*-)?(\d+)"), "li"),
    (re.compile(r"naukri\.com/job-listings-[^?#]*?-(\d{9,})"), "nk"),
    (re.compile(r"-jid-(\d+)"), "ng"),
    (re.compile(r"bayt\.com/[^?#]*-(\d{6,})/?"), "bt"),
    (re.compile(r"[?&]jk=([0-9a-f]{8,})"), "in"),
]


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def canonical_url(url: str) -> str:
    if not url:
        return ""
    for rx, tag in _ID_PATTERNS:
        m = rx.search(url)
        if m:
            return f"{tag}:{m.group(1)}"
    p = urlsplit(url)
    return f"{p.netloc}{p.path}".rstrip("/").lower()


@dataclass
class Job:
    title: str
    company: str = ""
    location: str = ""
    url: str = ""
    source: str = ""       # publisher shown to you: LinkedIn, Naukri, Adzuna...
    origin: str = ""       # jsearch | adzuna | gmail
    description: str = ""
    posted: str = ""
    salary: str = ""
    exp_months: int | None = None
    emails: list = field(default_factory=list)
    phones: list = field(default_factory=list)
    flags: list = field(default_factory=list)
    score: int = 0

    @property
    def key(self) -> str:
        if self.company:
            base = f"{norm(self.title)}|{norm(self.company)}"
        else:
            base = f"{norm(self.title)}|{canonical_url(self.url)}"
        return hashlib.sha1(base.encode()).hexdigest()[:16]
