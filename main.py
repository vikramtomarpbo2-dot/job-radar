"""Job Radar: fetch jobs → filter → dedupe → Telegram digest.

python main.py                      # normal run (sends + remembers what was sent)
python main.py --mode dry-run       # print digest, send nothing, save nothing
python main.py --mode test-telegram # send one test message
python main.py --mode debug-gmail   # list links found in your alert emails
python main.py --only adzuna        # run one source
"""
import argparse
import csv
import datetime as dt
import json
import logging
import pathlib
import sys
from collections import Counter

import yaml
from dotenv import load_dotenv

from radar import process, sources, telegram

ROOT = pathlib.Path(__file__).parent
SEEN = ROOT / "seen.json"
CSV = ROOT / "jobs.csv"
log = logging.getLogger("radar")
SOURCES = {"jsearch": sources.fetch_jsearch, "adzuna": sources.fetch_adzuna, "gmail": sources.fetch_gmail}
LABEL = {"jsearch": "Google Jobs", "adzuna": "Adzuna", "gmail": "Alerts"}


def load_seen() -> dict:
    try:
        return json.loads(SEEN.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return {}


def save(new, seen, today, retention_days):
    for j in new:
        seen[j.key] = today
    cutoff = (dt.date.fromisoformat(today) - dt.timedelta(days=retention_days)).isoformat()
    seen = {k: v for k, v in seen.items() if v >= cutoff}
    SEEN.write_text(json.dumps(seen, indent=0, sort_keys=True), encoding="utf-8")

    first = not CSV.exists()
    with CSV.open("a", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        if first:
            w.writerow(["date", "score", "title", "company", "location", "source", "url", "emails", "phones", "flags"])
        for j in new:
            w.writerow([today, j.score, j.title, j.company, j.location, j.source, j.url,
                        " ".join(j.emails), " ".join(j.phones), " | ".join(j.flags)])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", default="run", choices=["run", "dry-run", "test-telegram", "debug-gmail"])
    ap.add_argument("--only", choices=list(SOURCES))
    args = ap.parse_args()

    load_dotenv(ROOT / ".env")
    logging.basicConfig(level=logging.INFO, format="%(levelname)-7s %(message)s")
    cfg = yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))
    today = dt.date.today().isoformat()

    if args.mode == "test-telegram":
        telegram.send(["✅ Job Radar is connected. Daily digest will arrive here."])
        return
    if args.mode == "debug-gmail":
        sources.debug_gmail(cfg.get("gmail", {}))
        return

    jobs = []
    for name, fetch in SOURCES.items():
        sc = cfg.get(name) or {}
        if (args.only and args.only != name) or not sc.get("enabled", True):
            continue
        jobs += fetch(sc)

    matched = process.run(jobs, cfg.get("filters", {}))
    seen = load_seen()
    new = [j for j in matched if j.key not in seen]
    log.info("Fetched %d → matched %d → new %d", len(jobs), len(matched), len(new))

    dcfg = cfg.get("digest", {})
    shown = new[: dcfg.get("max_jobs", 40)]
    stats = Counter(LABEL.get(j.origin, j.origin) for j in new)
    date_str = dt.date.today().strftime("%d %b %Y")
    msgs = telegram.format_digest(shown, len(new), dict(stats), sources.ERRORS, date_str)

    if args.mode == "dry-run":
        for m in msgs:
            print("\n" + "-" * 60 + "\n" + m)
        return

    if new or sources.ERRORS or dcfg.get("notify_when_empty", True):
        telegram.send(msgs)
    save(new, seen, today, dcfg.get("seen_retention_days", 30))

    if not jobs and sources.ERRORS:
        sys.exit("All sources failed: " + "; ".join(sources.ERRORS))


if __name__ == "__main__":
    main()
