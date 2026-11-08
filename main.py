"""Job Finder pipeline: fetch jobs → filter → dedupe → AI score → save → Telegram digest.

python main.py                      # normal run (saves + sends)
python main.py --mode dry-run       # print digest, send nothing, save nothing
python main.py --mode test-telegram # send one test message
python main.py --mode debug-gmail   # list links found in your alert emails
python main.py --only adzuna        # run one source

With SUPABASE_URL + SUPABASE_SERVICE_KEY set, settings/profile come from the Job Finder app and jobs are
saved there. Without them it falls back to config.yaml + seen.json/jobs.csv.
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

from radar import ai, db, process, sources, telegram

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


def save_local(new, seen, today, retention_days):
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
            w.writerow([today, j.rank, j.title, j.company, j.location, j.source, j.url,
                        " ".join(j.emails), " ".join(j.phones), " | ".join(j.flags)])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", default="run", choices=["run", "dry-run", "test-telegram", "debug-gmail"])
    ap.add_argument("--only", choices=list(SOURCES))
    args = ap.parse_args()

    load_dotenv(ROOT / ".env")
    logging.basicConfig(level=logging.INFO, format="%(levelname)-7s %(message)s")
    today = dt.date.today().isoformat()

    use_db = db.enabled()
    cfg, min_alert, profile = None, 0, {}
    if use_db:
        try:
            row = db.get_settings()
            if row and row.get("config"):
                cfg, min_alert = row["config"], row.get("min_alert_score") or 0
            profile = db.get_profile()
            log.info("Using settings and profile from Job Finder")
        except RuntimeError as ex:
            sources.ERRORS.append(f"Database: {ex}")
            log.error("%s (falling back to config.yaml)", ex)
            use_db = False
    if not cfg:
        cfg = yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))

    if args.mode == "test-telegram":
        telegram.send(["✅ Job Finder is connected. Your daily digest will arrive here."])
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
    if use_db:
        try:
            known = db.existing_keys(j.key for j in matched)
        except RuntimeError as ex:
            sources.ERRORS.append(f"Database: {ex}")
            known, use_db = set(load_seen()), False
    else:
        known = set(load_seen())
    new = [j for j in matched if j.key not in known]
    log.info("Fetched %d → matched %d → new %d", len(jobs), len(matched), len(new))

    scored = 0
    if new and ai.enabled() and args.mode != "dry-run":
        new.sort(key=lambda j: j.score, reverse=True)
        scored = ai.score(new, profile)
    new.sort(key=lambda j: j.rank, reverse=True)

    dcfg = cfg.get("digest", {})
    alert = [j for j in new if j.ai_score is None or j.ai_score >= min_alert]
    shown = alert[: dcfg.get("max_jobs", 40)]
    stats = Counter(LABEL.get(j.origin, j.origin) for j in new)
    date_str = dt.date.today().strftime("%d %b %Y")
    msgs = telegram.format_digest(shown, len(new), dict(stats), sources.ERRORS, date_str)

    if args.mode == "dry-run":
        for m in msgs:
            print("\n" + "-" * 60 + "\n" + m)
        return

    if use_db:
        try:
            db.insert_jobs([j.to_row() for j in new])
            log.info("Saved %d jobs to Job Finder", len(new))
        except RuntimeError as ex:
            sources.ERRORS.append(f"Database: {ex}")
            log.error("%s", ex)
            msgs = telegram.format_digest(shown, len(new), dict(stats), sources.ERRORS, date_str)
    else:
        save_local(new, load_seen(), today, dcfg.get("seen_retention_days", 30))

    if new or sources.ERRORS or dcfg.get("notify_when_empty", True):
        telegram.send(msgs)

    if use_db:
        db.log_run({"fetched": len(jobs), "matched": len(matched), "new_jobs": len(new), "scored": scored,
                    "by_source": dict(stats), "errors": sources.ERRORS})

    if not jobs and sources.ERRORS:
        sys.exit("All sources failed: " + "; ".join(sources.ERRORS))


if __name__ == "__main__":
    main()
