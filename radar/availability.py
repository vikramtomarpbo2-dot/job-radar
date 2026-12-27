"""Where you are, when you can be interviewed online, and the saved details recruiters ask for.

Settings → Automatic replies (config "replies"):
  auto        answer recruiters automatically (default on)
  based_in    the country you are in now (default Oman). Interviews in that country are yours to decide on.
  utc_offset  its hours ahead of UTC (default 4)
  from, to    when you can join an online interview, in that country's time (default 09:00 to 17:30)
The details come from Profile → Autofill: salary, notice period, qualification, languages...
"""
import datetime as dt
import re

DEFAULTS = {"auto": True, "based_in": "Oman", "utc_offset": 4, "from": "09:00", "to": "17:30"}
ZONES = {  # country -> hours ahead of UTC, its name in a sentence, days off (Monday is 1)
    "India": (5.5, "India time", {7}), "UAE": (4, "UAE time", {6, 7}), "Oman": (4, "Oman time", {5, 6}),
    "Saudi Arabia": (3, "Saudi time", {5, 6}), "Qatar": (3, "Qatar time", {5, 6}), "Kuwait": (3, "Kuwait time", {5, 6}),
    "Bahrain": (3, "Bahrain time", {5, 6}),
}


def settings(cfg: dict | None) -> dict:
    out = dict(DEFAULTS)
    out.update({k: v for k, v in ((cfg or {}).get("replies") or {}).items() if v not in (None, "")})
    return out


def _hm(s: str, fallback: tuple) -> tuple:
    m = re.match(r"^\s*(\d{1,2}):(\d{2})\s*$", str(s))
    return (int(m.group(1)), int(m.group(2))) if m and int(m.group(1)) < 24 and int(m.group(2)) < 60 else fallback


def clock(t: dt.datetime) -> str:
    return t.strftime("%I:%M %p").lstrip("0")


def day_name(d: dt.datetime | dt.date) -> str:
    return f"{d:%A}, {d.day} {d:%B}"


def zone(country: str) -> tuple:
    """(hours ahead of UTC, name, days off) for a job's country; India when it isn't known."""
    return ZONES.get(country or "", ZONES["India"])


def window(day: dt.date, country: str, s: dict) -> tuple[dt.datetime, dt.datetime]:
    """Your interview hours on that day, in the recruiter's local time."""
    shift = dt.timedelta(hours=zone(country)[0] - float(s["utc_offset"]))
    a, b = _hm(s["from"], (9, 0)), _hm(s["to"], (17, 30))
    return dt.datetime.combine(day, dt.time(*a)) + shift, dt.datetime.combine(day, dt.time(*b)) + shift


def next_day(now: dt.datetime, country: str, s: dict) -> dt.date:
    """Tomorrow where you are (now is UTC), or the next day the recruiter's country works."""
    d = (now + dt.timedelta(hours=float(s["utc_offset"]))).date() + dt.timedelta(days=1)
    while d.isoweekday() in zone(country)[2]:
        d += dt.timedelta(days=1)
    return d


def hours(day: dt.date, country: str, s: dict) -> str:
    """'10:30 AM to 7:00 PM India time (9:00 AM to 5:30 PM in Oman)'"""
    a, b = window(day, country, s)
    text = f"{clock(a)} to {clock(b)} {zone(country)[1]}"
    if zone(country)[0] != float(s["utc_offset"]):
        shift = dt.timedelta(hours=zone(country)[0] - float(s["utc_offset"]))
        text += f" ({clock(a - shift)} to {clock(b - shift)} in {s['based_in']})"
    return text


def slot(now: dt.datetime, country: str, s: dict) -> str:
    """'Monday, 28 December, at any time from 10:30 AM to 7:00 PM India time (9:00 AM to 5:30 PM in Oman)'"""
    d = next_day(now, country, s)
    return f"{day_name(d)}, at any time from {hours(d, country, s)}"


def office_open(now: dt.datetime, country: str) -> bool:
    """A recruiter there is at work: 9 AM to 6 PM on a working day (Saturday too in India). now is UTC."""
    local = now + dt.timedelta(hours=zone(country)[0])
    return 9 <= local.hour < 18 and local.isoweekday() not in zone(country)[2]


def away(country: str, s: dict) -> bool:
    """The job is in another country than the one you are in, so an interview has to be online."""
    return (country or "India") != s["based_in"]


# ------------------------------------------------------------------ details recruiters ask for
def _notice(a: dict) -> str:
    n = a.get("notice_days")
    if n in (None, ""):
        return ""
    return "Can join immediately" if float(n) == 0 else f"{int(float(n))} days"


def _lpa(v) -> str:
    try:
        return f"{float(v):g} LPA" if v not in (None, "") else ""
    except (TypeError, ValueError):
        return ""


def facts(profile: dict, job: dict, s: dict) -> list[tuple]:
    """(pattern of the question, label, answer) for everything you have saved. The first pattern that fits wins."""
    a = (profile or {}).get("autofill") or {}
    india = (job.get("country") or "India") == "India"
    exp = a.get("total_exp_years") or (profile or {}).get("experience_years")
    degree = ", ".join(x for x in (a.get("degree"), a.get("branch")) if x) + (f" ({a['grad_year']})" if a.get("grad_year") else "")
    here = (profile or {}).get("location") or s["based_in"]
    here = re.sub(r"\s*\(.*?\)", "", here).strip() or s["based_in"]
    move = bool(a.get("relocate", True))
    rows = [
        (r"(?:return|come back|coming back|move|shift|travel|relocat)\w*\b.{0,25}\b(?:india|uae|dubai|abu dhabi|saudi|qatar|kuwait|bahrain)", "Moving",
         f"I can relocate and join after my notice period of {_notice(a)}" if _notice(a)[:1].isdigit() else "I can relocate and join immediately" if _notice(a) else ""),
        (r"expect\w*\W*(?:ctc|salary|remuneration|compensation|package|pay\b|annual|monthly|in hand|$)|(?:ctc|salary|package|remuneration) expect", "Expected salary",
         _lpa(a.get("expected_ctc_lpa")) if india else ""),
        (r"notice|how soon|when (?:can|could|will) you join|join(?:ing)? (?:date|time)|earliest|available to join|availability to join", "Notice period", _notice(a)),
        (r"\bctc\b|salary|remuneration|compensation|\bpackage\b|\bpay\b", "Current salary", _lpa(a.get("current_ctc_lpa"))),
        (r"relocat|open (?:to|for)\b.*\b(?:location|work|shift)|willing to (?:move|work|travel)|comfortable (?:with|to|in|working)", "Relocation",
         "Yes, I can relocate" if move else ""),
        (r"location|residen|where are you|living|\bcity\b|\baddress\b", "Current location",
         here + (", ready to relocate" if move and away(job.get("country") or "India", s) else "")),
        (r"qualification|education|degree|graduat", "Qualification", degree),
        (r"^\W*(?:your |total |overall |work(?:ing)? |full |years? of |yrs of |no\.? of )*exp(?:erience)?\.?\s*(?:\(?(?:in )?(?:years?|yrs?)\)?)?\W*$", "Total experience",
         f"{float(exp):g} years" if exp not in (None, "") else ""),
        (r"\b(?:post|position|role|job|profile)\b.*\bappl", "Position applied for", job.get("title") or ""),
        (r"(?:current|present|previous|last) (?:company|employer|organi[sz]ation)", "Current company", a.get("current_company") or ""),
        (r"designation|current (?:role|title|position|profile)", "Current role", a.get("current_title") or ""),
        (r"\bname\b", "Name", (profile or {}).get("full_name") or ""),
        (r"phone|mobile|contact (?:no|num|detail)|whats\s?app", "Phone", (profile or {}).get("phone") or a.get("phone") or ""),
        (r"e-?mail", "Email", (profile or {}).get("email") or ""),
        (r"where did you|how did you|\bsource\b|\bhear\b", "Where I found the job", a.get("heard_from") or ""),
        (r"language", "Languages", a.get("languages") or ""),
        (r"linked\s?in", "LinkedIn", (profile or {}).get("linkedin") or ""),
    ]
    return [(re.compile(p, re.I), label, str(v).strip()) for p, label, v in rows]
