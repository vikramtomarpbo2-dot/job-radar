import hashlib
import re
import uuid
from dataclasses import dataclass, field
from urllib.parse import urlsplit

from .fields import MIN_OWN as WEAK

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
    country: str = ""
    ai_score: int | None = None
    ai_reason: str = ""
    ai_summary: str = ""
    matched_skills: list = field(default_factory=list)
    missing_skills: list = field(default_factory=list)
    nationality_restricted: bool = False
    min_experience: int | None = None
    ai_salary: str = ""
    uid: str = field(default_factory=lambda: str(uuid.uuid4()))

    @property
    def rank(self) -> int:
        return self.ai_score if self.ai_score is not None else min(self.score * 2, 60)

    @property
    def weak(self) -> bool:
        """The AI read it and it isn't for you: kept so that it isn't read again, but out of your list."""
        return self.ai_score is not None and self.ai_score < WEAK

    def to_row(self) -> dict:
        return {
            "status": "hidden" if self.weak else "new",
            "id": self.uid, "key": self.key, "title": self.title[:300], "company": self.company[:200],
            "location": self.location[:200], "country": self.country, "url": self.url,
            "source": self.source, "origin": self.origin, "description": self.description[:300 if self.weak else 8000],
            "posted": self.posted or None, "salary": self.salary, "emails": self.emails,
            "phones": self.phones, "flags": self.flags, "keyword_score": self.score,
            "ai_score": self.ai_score, "ai_reason": self.ai_reason or None,
            "ai_summary": self.ai_summary or None, "matched_skills": self.matched_skills,
            "missing_skills": self.missing_skills, "nationality_restricted": self.nationality_restricted,
            "min_experience": self.min_experience, "ai_salary": self.ai_salary or None,
        }

    @property
    def key(self) -> str:
        if self.company:
            base = f"{norm(self.title)}|{norm(self.company)}"
        else:
            base = f"{norm(self.title)}|{canonical_url(self.url)}"
        return hashlib.sha1(base.encode()).hexdigest()[:16]
