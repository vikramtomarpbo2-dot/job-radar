"""When to scan, so that the free database lasts the whole month.

The database on Amplify's free plan may work 100 hours a month (AWS counts half an hour of "BCU" per hour that it is awake, and it
stays awake for five minutes after the last question). When those are used up AWS pauses it until the next month, and with it the
app and the scans. A scan every hour, day and night, would get there around the 20th. So:

  - five scans in the middle of the night are left out, and the next one runs their searches too (hours_of)
  - scans do as much as they can side by side, to be done sooner (main.py, ai.py, mailer.py)
  - used() keeps count, the Usage page shows it, and thin_out() leaves out more scans when the month's share runs out too fast;
    the next one runs their searches too

Settings → Free max tells it when you are on Amplify's Pro plan (300 hours).
"""
import calendar
import datetime as dt
import logging

from . import db

log = logging.getLogger("radar")
NIGHT_OFF = {20, 21, 23, 0, 2}  # UTC: midnight, 1, 3, 4 and 6 AM in Oman; recruiters are asleep, and so are you
BIG = {1, 4, 7, 10, 13, 16, 19, 22}  # UTC: the bigger scans, which always run (tier_now in infra/aws/scan_trigger/handler.py)
PLAN_HOURS = {"free": 100, "pro": 300}
AWAKE = 0.5     # BCU-hours per hour that the database is awake
TAIL = 4        # minutes it stays awake after a scan, less the ones before the scan's first question
VISITS = 0.7    # BCU-hours a day for you opening the app (AWS's own request counts of 25 and 26 December 2026, less the scans)


def runs(hour: int, every: int = 1) -> bool:
    """A scan runs at this hour: the big ones always, the small ones not at night, and only every second or third when hours are short."""
    return hour in BIG or (hour not in NIGHT_OFF and hour % every == 0)


def hours_of(hour: int, every: int = 1) -> list[int]:
    """The hours whose searches this scan runs: its own, and those left out right before it. So fewer scans don't mean fewer searches."""
    out = [hour]
    while not runs((out[0] - 1) % 24, every) and len(out) < 24:
        out.insert(0, (out[0] - 1) % 24)
    return out


def resting(scan: str, hour: int) -> bool:
    """The small hourly scans pause at these hours. The big one, and "Scan now" in the app, always run."""
    return scan == "quick" and hour in NIGHT_OFF


def next_in(hour: int, every: int = 1) -> int:
    """Hours until the next scan, when the small ones run every hour, or only every second or third (thin_out)."""
    return next(n for n in range(1, 25) if runs((hour + n) % 24, every))


def limit(cfg: dict) -> int:
    return PLAN_HOURS.get(str((cfg.get("scale") or {}).get("aws_plan") or "free"), PLAN_HOURS["free"])


def used(now: dt.datetime) -> float | None:
    """About how many of the month's database hours are gone, from the length of the scans so far. None when it can't be read."""
    try:  # AWS counts by calendar month in UTC; the usage table counts days in Oman, which is close enough
        rows = db.rows(f"api_usage?select=calls,amount&source=eq.scan_time&day=gte.{now:%Y-%m}-01")
    except RuntimeError as ex:
        log.info("Database hours can't be counted now: %s", str(ex)[:120])
        return None
    minutes = sum(float(r.get("amount") or 0) + TAIL * int(r.get("calls") or 0) for r in rows)
    return round(minutes / 60 * AWAKE + VISITS * min(now.day, len(rows)), 1)


def thin_out(now: dt.datetime, spent: float | None, hours: int) -> int:
    """1: scan every hour. 2 or 3: only every second or third, because at this rate the month's hours would run out early."""
    if spent is None:
        return 1
    days = calendar.monthrange(now.year, now.month)[1]
    share = hours * 0.96 * (now.day - 1 + now.hour / 24) / days
    ahead = spent - share
    return 3 if ahead > 0.10 * hours else 2 if ahead > 0.04 * hours else 1
