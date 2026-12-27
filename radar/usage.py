"""Counts what each run asks of every API (calls, jobs returned, errors) and what quota the APIs report back,
then adds it to today's row per source in the `api_usage` table (shown on the app's Usage page)."""
import datetime as dt
import logging
import threading
from collections import defaultdict

log = logging.getLogger("radar")
_counts = defaultdict(lambda: {"calls": 0, "results": 0, "errors": 0, "amount": 0.0})
_quota: dict = {}
_lock = threading.Lock()  # sources and AI calls run side by side


def hit(source: str, results: int = 0, error: bool = False, calls: int = 1, amount: float = 0.0):
    with _lock:
        c = _counts[source]
        c["calls"] += calls
        c["results"] += int(results or 0)
        c["errors"] += 1 if error else 0
        c["amount"] += float(amount or 0)


def quota(source: str, remaining=None, limit=None, unit: str = "", note: str = ""):
    """What the API itself says is left (e.g. RapidAPI headers, Apify credit, Hunter account)."""
    def num(v):
        try:
            return None if v in (None, "") else float(v)
        except (TypeError, ValueError):
            return None
    _quota[source] = {"remaining": num(remaining), "limit": num(limit), "unit": unit or None, "note": note or None}
    _counts[source]  # make sure the source gets a row even with no calls


def rows(now: dt.datetime) -> list[dict]:
    day = (now + dt.timedelta(hours=4)).date().isoformat()  # Oman date
    out = []
    for src, c in _counts.items():
        q = _quota.get(src, {})
        out.append({"day": day, "source": src, "calls": c["calls"], "results": c["results"], "errors": c["errors"],
                    "amount": round(c["amount"], 4), "quota_remaining": q.get("remaining"), "quota_limit": q.get("limit"),
                    "quota_unit": q.get("unit"), "note": q.get("note")})
    return out


def save(db, now: dt.datetime):
    data = rows(now)
    if not data:
        return
    try:
        db.rpc("bump_usage", {"p_rows": data})
    except RuntimeError as ex:
        log.warning("Could not save API usage: %s", ex)
