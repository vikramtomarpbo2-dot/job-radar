"""How a CV does in an applicant tracking system: which of the words the posting asks for it contains.

These systems search the CV's text for the skills, tools and methods named in the posting. wanted() finds those in the posting,
report() says which the CV shows, and strengthen() adds the ones your own CV shows but the version for this job left out.
Nothing is added that your CV doesn't show: what is missing is listed, so you know what they will ask.

The words live in web/src/lib/keywords.json, which the website reads too (web/src/lib/keywords.ts has the same logic).
"""
import collections
import json
import pathlib
import re

_A = json.loads((pathlib.Path(__file__).resolve().parents[1] / "web/src/lib/keywords.json").read_text(encoding="utf-8"))
_RX = {k: re.compile(v, re.I) for k, v in _A["terms"].items()}
MOST = 14  # terms compared per posting


def cv_words(cv: dict) -> str:
    """The CV's text, as such a system reads it."""
    parts = [cv.get("headline") or "", cv.get("summary") or "", ", ".join(cv.get("skills") or []), "\n".join(cv.get("certifications") or [])]
    for x in (cv.get("experience") or []) + (cv.get("projects") or []):
        parts += [x.get("role") or x.get("name") or ""] + list(x.get("bullets") or [])
    return "\n".join(parts)


def shows(text: str, term: str) -> bool:
    return bool(_RX[term].search(text or "")) if term in _RX else term.lower() in (text or "").lower()


def _plain(names: list[str]) -> list[str]:
    """Without "Excel" where "Advanced Excel" is there too."""
    drop = {plain for better, plain in _A["says_it_all"] if better in names}
    return [x for x in names if x not in drop]


def wanted(posting: str, most: int = MOST) -> list[str]:
    """What the posting asks for, the words it repeats first."""
    found = [(len(rx.findall(posting)), -m.start(), name) for name, rx in _RX.items() if (m := rx.search(posting or ""))]
    return _plain([name for _, _, name in sorted(found, reverse=True)])[:most]


def most_asked(postings: list[str], most: int = MOST) -> list[tuple[str, int]]:
    """What many postings ask for: (term, percent of the postings that name it), the most frequent first."""
    seen = collections.Counter(x for p in postings for x in wanted(p, 99))
    keep = set(_plain([x for x, n in seen.items() if n >= max(1, len(postings) * 0.05)]))
    return [(x, round(100 * n / len(postings))) for x, n in seen.most_common() if x in keep][:most]


def report(cv: dict, ask: list[str]) -> dict | None:
    """{"score": 75, "have": [...], "missing": [...]} for the asked-for terms. None when there is too little to compare."""
    if len(ask) < 3:
        return None
    text = cv_words(cv)
    have = [x for x in ask if shows(text, x)]
    return {"score": round(100 * len(have) / len(ask)), "have": have, "missing": [x for x in ask if x not in have]}


def strengthen(cv: dict, source: str, ask: list[str], most: int = 16) -> dict:
    """The CV with the asked-for skills that your own CV shows (source) and this version left out."""
    text, skills = cv_words(cv), list(cv.get("skills") or [])
    add = [x for x in ask if not shows(text, x) and shows(source, x)]
    if not add:
        return cv
    room = most - len(add)
    if len(skills) > room:  # the skills nobody asked for make room
        asked_for = [s for s in skills if any(shows(s, x) for x in ask)]
        skills = (asked_for + [s for s in skills if s not in asked_for])[:max(room, 6)]
    return dict(cv, skills=skills + add[:most - min(len(skills), most)])
