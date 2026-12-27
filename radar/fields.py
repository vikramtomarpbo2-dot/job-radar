"""Which jobs are worth applying to.

  own    your fields: business analysis, consulting, operations, process improvement, project coordination, strategy, data / MIS /
         Excel / PowerPoint (these are your focus and come first), then mechanical / production
  open   entry-level jobs that take a graduate of any discipline

Everything else is skipped: jobs that need another degree, a licence or a trade (dentist, nurse, teacher, CA, lawyer,
civil engineer, chef...), lines of work you leave out (sales, telecalling, freight and logistics, stores), and postings limited
to women or to nationals of a country.

The rules read the title and the posting. The AI's own reading, stored as the two flags below when it scores a job,
counts on top: it can rule a job out, and it can mark one as open to any graduate.

The word lists live in web/src/lib/fields.json, which the website reads too (web/src/lib/fields.ts has the same logic).
"""
import json
import pathlib
import re

NOT_YOURS = "Needs another field or degree"
OPEN = "Open to any graduate"

_F = json.loads((pathlib.Path(__file__).resolve().parents[1] / "web/src/lib/fields.json").read_text(encoding="utf-8"))
_RX = {k: re.compile("|".join(v), re.I) for k, v in _F.items() if isinstance(v, list)}
STRONG, MIN_OWN, MIN_OPEN = _F["strong"], _F["min_own"], _F["min_open"]


def group(title: str) -> str:
    """'data', 'mechanical' or 'business' when the title is one of your fields, else ''."""
    t = title or ""
    if _RX["data"].search(t):
        return "data"
    if _RX["mechanical"].search(t):
        return "mechanical"
    # "Associate Consultant - Real Estate" sells houses; "Business Analyst - Insurance" and "Insurance Operations Executive" are your work
    if _RX["business"].search(t) and not ("consult" in t.lower() and _RX["not_consulting"].search(t) and not _RX["analyst"].search(t)):
        return "business"
    return ""


def focus(title: str) -> bool:
    """One of the roles to go for first: business analyst, consultant, operations, process improvement, project coordinator..."""
    t = title or ""
    return bool(_RX["focus"].search(t)) and group(t) in ("business", "data", "mechanical") and not needs_other(t) and not unwanted(t)


def unwanted(title: str) -> bool:
    """A line of work you leave out: sales, telecalling, freight, logistics, stores. "Logistics Analyst" and "Sales MIS" are fine."""
    t = title or ""
    return bool(_RX["unwanted"].search(t)) or (bool(_RX["unwanted_unless_analyst"].search(t)) and not _RX["analyst"].search(t))


def restricted(title: str, description: str = "") -> str:
    """'women' or 'nationals' when the posting is limited to them, else ''."""
    t, d = title or "", (description or "")[:3000]
    if _RX["female_title"].search(t) and not _RX["male"].search(t):
        return "women"
    if _RX["female_text"].search(d):
        return "women"
    if _RX["nationals_title"].search(t) or _RX["nationals_text"].search(d):
        return "nationals"
    return ""


def needs_other(title: str) -> bool:
    """The title is a job for another degree, a licence or a trade. "Mechanical / Electrical Engineer" and "Purchase,
    Front Office & Data Entry" are still yours; "Production Pharmacist" is not."""
    t = title or ""
    mechanical, yours = "mechanical" in t.lower(), bool(group(t))
    for m in _RX["needs_other"].finditer(t):
        if yours and _RX["ok_with_yours"].search(m.group(0)):
            continue
        if mechanical and _RX["ok_with_mechanical"].search(m.group(0)):
            continue
        return True
    return False


def open_to_any(title: str, description: str) -> bool:
    """An entry-level posting that takes a graduate of any discipline."""
    text = f"{title}\n{(description or '')[:3500]}"
    if _RX["any_graduate"].search(text):
        return True
    return bool(_RX["freshers_ok"].search(text)) and not (_RX["other_degree"].search(text) and not _RX["your_degree"].search(text))


def verdict(j) -> tuple[str, str]:
    """('own' | 'open' | '', why not) for a job with title, description, flags, ai_score and nationality_restricted."""
    title, desc = getattr(j, "title", "") or "", getattr(j, "description", "") or ""
    flags = getattr(j, "flags", None) or []
    who = restricted(title, desc)
    if who or getattr(j, "nationality_restricted", False):
        return "", "only for women" if who == "women" else "only for nationals"
    if NOT_YOURS in flags or needs_other(title):
        return "", "needs another field or degree"
    if unwanted(title):
        return "", "sales, logistics or another line you leave out"
    if group(title) or (getattr(j, "ai_score", None) or 0) >= STRONG:  # a strong match is yours, whatever the title says
        return "own", ""
    if OPEN in flags or open_to_any(title, desc):
        return "open", ""
    return "", "not your field"


def priority(j) -> float:
    """For sorting jobs of yours: the AI's score, with the roles to go for first ahead of the others and India ahead of abroad."""
    away = (getattr(j, "country", "") or "India") != "India"
    return (getattr(j, "ai_score", None) or 0) + (15 if focus(getattr(j, "title", "")) else 0) - (20 if away else 0)


def worth_applying(j) -> str:
    """'own' or 'open' when the job is yours to apply to and the AI rated it high enough, else ''. Unscored jobs wait."""
    kind, _ = verdict(j)
    score = getattr(j, "ai_score", None)
    if not kind or score is None:
        return ""
    return kind if score >= (MIN_OWN if kind == "own" else MIN_OPEN) else ""
