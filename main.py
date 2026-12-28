"""Seeker’s Rest scanner: fetch jobs → filter → dedupe → AI score → save → Telegram / WhatsApp.

python main.py                      # normal run (saves + sends)
python main.py --mode dry-run       # print digest, send nothing, save nothing
python main.py --mode test-telegram # send one test message
python main.py --mode debug-gmail   # list links found in your alert emails (not on GitHub: its logs are public)
python main.py --mode test-replies  # read recruiter replies and print the answers it would send; sends and saves nothing
python main.py --mode test-apply    # write 3 applications with their CVs and print them; sends and saves nothing
python main.py --mode test-contacts # read 12 company websites for a hiring address and print them; saves nothing
python main.py --mode test-ai       # ask every AI service and model about an invented candidate and compare them; saves nothing
python main.py --only adzuna        # run one source

SCAN picks how much to fetch (set by the workflow schedule):
  morning  08:00 Oman: every source + cleanup, follow-ups, interview reminders, Sunday weekly report
  full     manual runs: every source, no reminders
  regular  every 3 hours: Adzuna + Naukri + Gmail alerts + watchlist (Google Jobs has a small monthly quota)
Naukri keywords and Indeed/LinkedIn/Bayt searches are spread over the eight 3-hour slots so each runs once a day.
  quick    every other hour: Gmail alerts + watchlist only
Hourly scans message you only when they find new jobs; between 23:00 and 07:00 Oman they arrive silently.
At night five of the small ones are left out, and the next one runs their searches too (radar/pace.py: the free database has
only so many hours a month). All sources are asked side by side.
With SUPABASE_URL + SUPABASE_SERVICE_KEY set, settings/profile/watchlist come from the Seeker’s Rest app and jobs are
saved there; without them it falls back to config.yaml + seen.json/jobs.csv.
"""
import argparse
import csv
import datetime as dt
import json
import logging
import os
import pathlib
import re
import math
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import yaml
from dotenv import load_dotenv

from radar import ai, ai_check, boards, bounces, careers, contacts, cv_versions, db, fields, hr_book, hr_numbers, mailer, notify, pace, plan, privacy, process, push, replies, sources, telegram, usage, wati, web_search, whatsapp

ROOT = pathlib.Path(__file__).parent
SEEN = ROOT / "seen.json"
CSV = ROOT / "jobs.csv"
log = logging.getLogger("radar")
SOURCES = {"jsearch": sources.fetch_jsearch, "adzuna": sources.fetch_adzuna, "naukri": sources.fetch_naukri,
           "jobspy": sources.fetch_jobspy, "boards": boards.fetch, "careers": careers.fetch, "gmail": sources.fetch_gmail}
LABEL = {"jsearch": "Google Jobs", "adzuna": "Adzuna", "naukri": "Naukri", "jobspy": "Indeed · LinkedIn · Bayt",
         "boards": "More job boards", "careers": "Company career sites", "gmail": "Alerts", "watchlist": "Watchlist", "serper": "Hiring posts"}
STALE_DAYS, FOLLOW_UP_DAYS = 30, 7
TIER_SOURCES = {"morning": {"jsearch", "adzuna", "naukri", "jobspy", "boards", "careers", "gmail"},
                "full": {"jsearch", "adzuna", "naukri", "jobspy", "boards", "careers", "gmail"},
                "regular": {"adzuna", "naukri", "jobspy", "boards", "careers", "gmail"}, "quick": {"gmail"}}
QUIET_HOURS = (23, 7)  # Oman time: notifications arrive silently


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
                        *(("", "") if privacy.public_log() else (" ".join(j.emails), " ".join(j.phones))), " | ".join(j.flags)])


def morning_extras(now: dt.datetime):
    """Housekeeping and reminders that run once a day (morning scan only)."""
    app = telegram.app_url()
    msgs = []
    try:
        hidden = db.hide_stale(db.iso(now - dt.timedelta(days=STALE_DAYS)))
        if hidden:
            log.info("Auto-hid %d postings older than %d days", hidden, STALE_DAYS)
    except RuntimeError as ex:
        log.warning("Cleanup failed: %s", ex)

    try:  # AWS pauses the free database when it reaches 1 GB
        res = db.rpc("cleanup_jobs", {}) or {}
        log.info("Cleanup: %s hidden, %s slimmed, %s deleted, database %s MB", res.get("hidden"), res.get("slimmed"), res.get("deleted"), res.get("db_mb"))
        if res.get("db_mb") is not None:
            usage.quota("database", round(1024 - float(res["db_mb"]), 1), 1024, "MB")
    except RuntimeError as ex:
        log.warning("Database cleanup failed: %s", ex)

    try:  # follow-up reminders
        due = db.due_followups(db.iso(now - dt.timedelta(days=FOLLOW_UP_DAYS)))
        for j in due:
            days = (now - dt.datetime.fromisoformat(j["applied_at"].replace("Z", "+00:00")).replace(tzinfo=None)).days
            text = (f"⏰ <b>Follow up?</b> You applied to <b>{telegram._e(j['title'])}</b>"
                    f"{' at ' + telegram._e(j['company']) if j['company'] else ''} {days} days ago with no update.")
            markup = {"inline_keyboard": [[{"text": "✍️ Write follow-up", "url": f"{app}/jobs/{j['id']}?tab=followup"}]]} if app else None
            msgs.append((text, markup) if markup else text)
            notify.add("applications", "follow_up", f"Follow up with {j['company'] or 'the recruiter'}?",
                       f"You applied to {j['title']} {days} days ago with no update.", f"/jobs/{j['id']}?tab=followup")
        db.mark_reminded([j["id"] for j in due], db.iso(now))
    except RuntimeError as ex:
        log.warning("Follow-up check failed: %s", ex)

    try:  # interviews in the next 24 hours
        for j in db.interviews_between(db.iso(now), db.iso(now + dt.timedelta(days=1))):
            when = dt.datetime.fromisoformat(j["interview_at"].replace("Z", "+00:00")) + dt.timedelta(hours=4)
            text = (f"📅 <b>Interview today:</b> {telegram._e(j['title'])}"
                    f"{' at ' + telegram._e(j['company']) if j['company'] else ''}, {when:%H:%M} Oman time."
                    f"{chr(10) + telegram._e(j['interview_note']) if j.get('interview_note') else ''}")
            markup = {"inline_keyboard": [[{"text": "🎤 Practise now", "url": f"{app}/jobs/{j['id']}/interview"}]]} if app else None
            msgs.append((text, markup) if markup else text)
            notify.add("interviews", "interview", f"Interview today at {when:%H:%M}", f"{j['title']}{' at ' + j['company'] if j['company'] else ''}"
                       f"{'. ' + j['interview_note'] if j.get('interview_note') else ''}", f"/jobs/{j['id']}/interview", "high")
    except RuntimeError as ex:
        log.warning("Interview check failed: %s", ex)

    if (now + dt.timedelta(hours=4)).isoweekday() == 7:  # Sunday in Oman: weekly report
        try:
            week = db.iso(now - dt.timedelta(days=7))
            found = db.count(f"found_at=gte.{week}")
            applied = db.count(f"applied_at=gte.{week}")
            interviews = db.count(f"status=in.(interview,offer)&status_updated_at=gte.{week}")
            strong = db.count(f"found_at=gte.{week}&ai_score=gte.75")
            src = Counter(r["source"] for r in db.rows(f"jobs?select=source&found_at=gte.{week}&limit=1000"))
            top = ", ".join(f"{k} {v}" for k, v in src.most_common(3)) or "none"
            text = (f"📊 <b>Your week in Seeker’s Rest</b>\n"
                    f"New roles: <b>{found}</b> ({strong} strong matches)\nApplications sent: <b>{applied}</b>\n"
                    f"Moved to interview: <b>{interviews}</b>\nTop sources: {telegram._e(top)}")
            if app:
                text += f'\n<a href="{app}/insights">Open insights</a>'
            msgs.append(text)
        except RuntimeError as ex:
            log.warning("Weekly report failed: %s", ex)
    return msgs


def naukri_quick_apply(now: dt.datetime, morning: bool) -> None:
    """Strong Naukri matches not listed before, sent to WhatsApp to apply in the Naukri app ("done 3" marks them applied)."""
    try:
        rows = db.rows("jobs?select=id,title,company,location,ai_score,url&source=ilike.*naukri*&status=eq.new&ai_score=gte.70"
                       f"&found_at=gte.{db.iso(now - dt.timedelta(days=3))}&order=ai_score.desc&limit=40")
        listed = {x for r in db.rows(f"wa_outbox?select=refs&kind=eq.naukri&created_at=gte.{db.iso(now - dt.timedelta(days=7))}")
                  for x in (r.get("refs") or [])}
    except RuntimeError as ex:
        log.warning("Naukri quick-apply: %s", ex)
        return
    jobs = [SimpleNamespace(uid=r["id"], title=r["title"], company=r.get("company") or "", location=r.get("location") or "",
                            ai_score=r.get("ai_score"), url=r.get("url") or "") for r in rows if r["id"] not in listed][:10]
    if jobs or morning:
        whatsapp.send(whatsapp.naukri_list(jobs, telegram.app_url(), morning) if jobs else
                      "🟦 *Naukri quick-apply*: no new 70%+ Naukri matches right now.\n🔄 Still worth a 30-sec profile edit today: "
                      + whatsapp.NAUKRI_PROFILE, refs=[j.uid for j in jobs] or None, kind="naukri")


def weekly_stats(now: dt.datetime) -> dict:
    week = db.iso(now - dt.timedelta(days=7))
    out = {"found": db.count(f"found_at=gte.{week}"), "strong": db.count(f"found_at=gte.{week}&ai_score=gte.80"),
           "interviews": db.count(f"status=in.(interview,offer)&status_updated_at=gte.{week}")}
    try:
        sent = db.rows(f"outbox?select=job_id,jobs(title,location)&state=eq.sent&sent_at=gte.{week}&limit=500")
        out["sent"] = len(sent)
        out["replies"] = len(db.rows(f"outbox?select=job_id&replied_at=gte.{week}&limit=500"))
        out["followups"] = len(db.rows(f"outbox?select=job_id&followup_at=gte.{week}&limit=500"))
        roles = Counter(re.sub(r"\s*[-–(|].*", "", (r.get("jobs") or {}).get("title", "")).strip() for r in sent)
        cities = Counter(((r.get("jobs") or {}).get("location") or "").split(",")[0].strip() for r in sent)
        out["top_roles"] = [k for k, _ in roles.most_common(3) if k]
        out["top_cities"] = [k for k, _ in cities.most_common(3) if k]
    except RuntimeError as ex:
        log.warning("Weekly stats: %s", ex)
    return out


def settings_and_profile(now: dt.datetime, mode: str) -> tuple[dict | None, dict]:
    """From the app's database. Without it there is no scan: it couldn't tell which jobs are new, nor save any, and you'd get the
    same ones again and again. The likely reason is that AWS paused it (radar/pace.py), so you are told, three times a day."""
    for wait in (15, 45, 0):
        try:
            return db.get_settings(), db.get_profile()
        except RuntimeError as ex:
            why = str(ex)
            log.warning("The app's database doesn't answer: %s", why)
            time.sleep(wait)
    if mode == "run" and now.hour in (4, 10, 16):
        text = ("Your job scans have stopped: the app's database doesn't answer. AWS pauses it when the free plan's hours of the month are used up. "
                "Move the app to the Pro plan in the Amplify console (your AWS credits can pay for it), or ask Claude to look.")
        try:
            telegram.send(["⚠️ <b>No scans.</b> " + telegram._e(text)])
        except (RuntimeError, SystemExit) as ex:
            log.warning("Telegram: %s", ex)
        if wati.enabled():
            log.info("WhatsApp: %s", wati.send("⚠️ *No scans*\n" + text)[1])
    sys.exit("No database, no scan: " + why[:200])


T0 = time.monotonic()


def daily_notifications(now: dt.datetime, min_alert: int):
    """Morning: today's top picks, plus a CV tip on Mondays."""
    try:
        since = db.iso(now - dt.timedelta(hours=24))
        picks = db.rows(f"jobs?select=id,title,company,ai_score&found_at=gte.{since}&status=neq.hidden"
                        f"&ai_score=gte.{max(min_alert, 60)}&order=ai_score.desc.nullslast&limit=3")
        if picks:
            notify.add("jobs", "daily_picks", "Your top picks for today",
                       " · ".join(f"{p['title']}{' (' + p['company'] + ')' if p.get('company') else ''} {p['ai_score']}%" for p in picks), "/")
        if (now + dt.timedelta(hours=4)).isoweekday() == 1:
            rows = db.rows(f"jobs?select=missing_skills&ai_score=gte.70&found_at=gte.{db.iso(now - dt.timedelta(days=30))}&limit=400")
            gaps = Counter(s.strip().lower() for r in rows for s in (r.get("missing_skills") or []) if s.strip())
            if gaps:
                skill, n = gaps.most_common(1)[0]
                notify.add("assistant", "resume_tip", f"CV tip: {skill.title()} keeps coming up",
                           f"{n} strong matches this month ask for it. If you have it, add it to your profile and CV; if not, see your learning plan.",
                           "/profile")
    except RuntimeError as ex:
        log.warning("Daily notifications failed: %s", ex)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", default="run", choices=["run", "dry-run", "test-telegram", "test-wati", "debug-gmail", "test-replies", "test-apply", "test-contacts", "test-ai"])
    ap.add_argument("--only", choices=list(SOURCES) + ["watchlist", "posts"])
    args = ap.parse_args()

    load_dotenv(ROOT / ".env")
    privacy.setup()
    if privacy.public_log():
        sys.excepthook = privacy.excepthook
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0, tzinfo=None)
    today = dt.date.today().isoformat()
    scan = os.getenv("SCAN", "morning").lower()
    scan = {"evening": "regular"}.get(scan, scan if scan in TIER_SOURCES else "morning")
    oman = now + dt.timedelta(hours=4)
    silent = oman.hour >= QUIET_HOURS[0] or oman.hour < QUIET_HOURS[1]
    log.info("Scan tier: %s%s", scan, " (silent)" if silent else "")
    if args.mode == "run" and pace.resting(scan, now.hour):
        log.info("Night pause: the next scan runs this hour's searches too")
        return

    use_db = db.enabled()
    cfg, min_alert, profile, apply_mode = None, 0, {}, "approve"
    if use_db:
        row, profile = settings_and_profile(now, args.mode)
        if row and row.get("config"):
            cfg, min_alert = row["config"], row.get("min_alert_score") or 0
            apply_mode = row.get("apply_mode") or "approve"
        log.info("Using settings and profile from Seeker’s Rest")
    spent = pace.used(now) if use_db and args.mode == "run" else None
    every = pace.thin_out(now, spent, pace.limit(cfg or {}))
    if scan == "quick" and now.hour % every:
        log.info("Pause: about %.0f of this month's %d database hours are used, so only every second or third scan runs", spent, pace.limit(cfg or {}))
        return
    if use_db and args.mode == "run" and os.getenv("GITHUB_EVENT_NAME") == "schedule":
        # The database starts a scan every hour (Settings → Hourly scans); GitHub's own schedule is only a fallback.
        try:
            recent = db.rows(f"runs?select=started_at&started_at=gte.{db.iso(now - dt.timedelta(minutes=40))}&limit=1")
        except RuntimeError:
            recent = []
        if recent:
            log.info("A scan finished in the last 40 minutes; skipping this GitHub-scheduled run")
            return
    if not cfg:
        cfg = yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))
    # "Free max": many more searches, spread over every hourly run. It needs unlimited Actions minutes, so on
    # GitHub's own machines it only runs when you've said the repository is public.
    scale = plan.enabled(cfg) and plan.scale_on(cfg)
    scale_blocked = False
    if scale and os.getenv("RUNNER_ENVIRONMENT") == "github-hosted" and not (cfg.get("scale") or {}).get("github_ok"):
        scale, scale_blocked = False, True
        log.warning("Free max is on, but this run is on GitHub's machines: using normal limits (see docs/RUNNER.md)")
    hours, day_index = pace.hours_of(now.hour), oman.date().toordinal()
    if plan.enabled(cfg):  # one universal search (roles/skills/companies x locations) drives every source
        asked = cfg
        cfg = plan.build(cfg, day_index, day_index * 24 + now.hour if scale else day_index * 8 + now.hour // 3, scale=scale)
        if scale:  # Adzuna's searches of the hours left out before this one
            for h in hours[:-1]:
                cfg["adzuna"]["queries"] += plan.build(asked, day_index, day_index * 24 + h, scale=scale)["adzuna"]["queries"]
        log.info("Universal search%s: %s", " (Free max)" if scale else "", ", ".join(
            f"{k} {v['per_day']}/{v['searches']} a day" for k, v in plan.coverage(cfg, scale).items()))
    tiers = {k: set(v) | ({"jobspy", "adzuna", "boards", "careers"} if scale else set()) for k, v in TIER_SOURCES.items()}

    if args.mode == "test-wati":  # one WhatsApp test message through WAHA or WATI, nothing else
        ok, detail = wati.test(telegram.app_url())
        (log.info if ok else log.error)("WhatsApp test: %s", detail)
        sys.exit(0 if ok else 1)

    if args.mode in ("test-replies", "test-apply", "test-contacts", "debug-gmail") and privacy.public_log():
        sys.exit("This mode prints recruiters' emails or your own mail, and this repo's GitHub logs are public. Run it on AWS.")
    if args.mode == "test-replies":
        n = replies.run(now, profile, cfg, send=False)
        log.info("%d new recruiter message(s); nothing was sent or saved", n)
        return
    if args.mode == "test-apply":
        mailer.preview(cfg, profile, now)
        return
    if args.mode == "test-ai":
        ai_check.run(now)
        return
    if args.mode == "test-contacts":
        contacts.preview(cfg, now)
        return

    if args.mode == "test-telegram":
        msg = "✅ Seeker’s Rest is connected. Your job alerts will arrive here 🚀"
        if whatsapp.enabled():  # waits for the delivery result so the report below is real
            whatsapp.send("✅ *Seeker’s Rest is connected*\nYour job alerts will arrive here 🚀", verify=True)
        telegram.send([msg + "\n\n" + telegram._e(whatsapp.report())])
        return
    if args.mode == "debug-gmail":
        sources.debug_gmail(cfg.get("gmail", {}))
        return

    jobs, asks = [], {}
    for name, fetch in SOURCES.items():
        sc = cfg.get(name) or {}
        if (args.only and args.only != name) or not sc.get("enabled", True):
            continue
        if name not in tiers[scan]:
            continue
        if name == "jobspy" and scale:  # 24 hourly slots (a manual full scan also runs just this hour's share)
            asks[name] = [(fetch, sc, h) for h in hours]
        elif name in ("boards", "careers"):  # their share of this hour, or of this 3-hour slot
            asks[name] = [(fetch, sc, h, db.existing_keys if use_db else None) for h in (hours if scale else [now.hour // 3])]
        elif name in ("naukri", "jobspy"):  # spread over the eight 3-hour slots: each search runs once a day
            asks[name] = [(fetch, sc, None if scan == "full" else now.hour // 3)]
        else:
            asks[name] = [(fetch, sc)]
    with ThreadPoolExecutor(max(1, len(asks))) as pool:  # all sources side by side
        running = {name: pool.submit(lambda calls: [j for f, *a in calls for j in f(*a)], calls) for name, calls in asks.items()}
        for name, answer in running.items():
            try:
                jobs += answer.result()
            except Exception as ex:  # noqa: BLE001 - one source must never cost the whole scan
                sources.ERRORS.append(f"{LABEL.get(name, name)}: {type(ex).__name__}")
                log.exception("%s failed", name)
    if use_db and (not args.only or args.only == "watchlist"):
        try:
            entries = db.get_watchlist()
            jobs += sources.fetch_watchlist(entries, on_result=lambda wid, n, err: db.update_watchlist(
                wid, {"last_checked": db.iso(now), "last_count": n, "last_error": err}))
        except RuntimeError as ex:
            log.warning("Watchlist unavailable: %s", ex)

    ist_hour = (now + dt.timedelta(hours=5, minutes=30)).hour
    if web_search.enabled() and (not args.only or args.only == "posts") and 8 <= ist_hour <= 22:
        jobs += web_search.hiring_posts(cfg, day_index * 24 + now.hour)  # HR posts with an email: ~1 search a scan

    matched = process.run(jobs, cfg.get("filters", {}))
    if use_db:
        try:
            known = db.existing_keys(j.key for j in matched)
        except RuntimeError as ex:  # not known which are new: none this time, the next scan finds them again
            sources.ERRORS.append(f"Database: {ex}")
            log.error("Can't look up which jobs are new: %s", ex)
            known = {j.key for j in matched}
    else:
        known = set(load_seen())
    new = [j for j in matched if j.key not in known]
    log.info("Fetched %d → matched %d → new %d", len(jobs), len(matched), len(new))

    scored = 0
    if new and ai.enabled() and args.mode != "dry-run":
        kinds = {j.uid: fields.verdict(j)[0] for j in new}  # your fields first, so the free AI quota goes to them
        new.sort(key=lambda j: (kinds[j.uid] == "own", fields.focus(j.title), kinds[j.uid] == "open", j.score), reverse=True)
        scored = ai.score(new, profile, limit=1200 if scale else 160, budget_s=600 if scale else 360)
        if scored:  # the AI sometimes finds a job for you behind an odd title; one it had no time for is only kept when it is your field
            new = [j for j in new if j.ai_score is not None or kinds[j.uid]]
    found, new = new, [j for j in new if not j.weak]  # weak ones are saved out of sight, so they aren't read again
    new.sort(key=lambda j: j.rank, reverse=True)

    dcfg = cfg.get("digest", {})
    alert = [j for j in new if j.ai_score is None or j.ai_score >= min_alert]
    shown = alert[: dcfg.get("max_jobs", 40)]
    stats = Counter(LABEL.get(j.origin, j.origin) for j in new)
    date_str = oman.strftime("%d %b %Y") + ("" if scan == "morning" else oman.strftime(", %I:%M %p").replace(" 0", " "))
    interactive = use_db and bool(telegram.app_url())

    if args.mode == "dry-run":
        for m in telegram.format_digest(shown, len(new), dict(stats), sources.ERRORS, date_str, interactive):
            print(privacy.hide("\n" + "-" * 60 + "\n" + (m[0] if isinstance(m, tuple) else m)))
        return

    if use_db:
        try:
            db.insert_jobs([j.to_row() for j in found])
            log.info("Saved %d jobs to Seeker’s Rest, and %d weak ones out of sight", len(new), len(found) - len(new))
            if new:
                strong = [j for j in new if (j.ai_score or 0) >= max(min_alert, 70)]
                top = max(new, key=lambda j: j.ai_score or 0)
                best = f"Best: {top.title}{' at ' + top.company if top.company else ''}" + (f" ({top.ai_score}%)" if top.ai_score is not None else "")
                notify.add("jobs", "new_jobs", f"{len(new)} new job{'s' if len(new) != 1 else ''} found",
                           f"{len(strong)} strong match{'es' if len(strong) != 1 else ''}. {best}.", "/jobs?status=new&sort=new",
                           "high" if (top.ai_score or 0) >= 85 else "normal" if strong else "low")
        except RuntimeError as ex:
            sources.ERRORS.append(f"Database: {ex}")
            log.error("%s", ex)
            interactive = False
    else:
        save_local(new, load_seen(), today, dcfg.get("seen_retention_days", 30))

    if interactive:  # route Telegram button presses to the dashboard
        try:
            token, chat = telegram.creds()
            secret = db.rpc("register_telegram", {"p_token": token, "p_chat": str(chat)})
            if not telegram.set_webhook(f"{telegram.app_url()}/api/telegram", secret):
                interactive = False
        except (RuntimeError, SystemExit) as ex:
            log.warning("Telegram buttons unavailable: %s", ex)
            interactive = False

    # hourly scans stay quiet unless something new turns up; source hiccups are reported by the morning scan
    big = scan in ("morning", "full")
    msgs = []
    if shown and not big and interactive:
        msgs.append(telegram.brief(shown, len(new), dict(stats), date_str))
    elif shown or (big and (new or sources.ERRORS or dcfg.get("notify_when_empty", True))):
        msgs += telegram.format_digest(shown, len(new), dict(stats), sources.ERRORS if big else [], date_str, interactive)
    if use_db and scan == "morning":
        msgs += morning_extras(now)
    if use_db and args.mode == "run":  # every scan, so a recruiter gets an answer and you get the news within the hour
        try:
            replies.run(now, profile, cfg)
        except Exception as ex:  # noqa: BLE001 — a strange email must never stop the scan
            log.exception("Recruiter replies failed: %s", type(ex).__name__)
        msgs += telegram.replies(replies.news())
    if use_db and big and sources.ERRORS:
        notify.add("system", "source_error", f"{len(sources.ERRORS)} source problem{'s' if len(sources.ERRORS) != 1 else ''} in today's scan",
                   "; ".join(sources.ERRORS)[:500], "/usage")
    mailer.UNTIL = T0 + 50 * 60  # the next scan starts an hour after this one: stop sending before that
    if use_db and args.mode == "run":  # blocklist addresses that bounced, before anything is sent to them again
        bounces.check(now, days=30 if scan == "morning" else 4)
    if use_db:  # applications from your Gmail: find missing recruiter emails, draft for strong matches, send approved
        found_mails = contacts.find(cfg.get("apply") or {}, now)
        msgs += found_mails if big else []  # hourly ones are in the app's notifications
        if args.mode == "run" and wati.provider() == "waha":  # replies to the WhatsApp alerts: "apply 3", "skip 3"
            try:
                wati.handle_commands(now, telegram.app_url())
            except Exception as ex:  # noqa: BLE001 — never fail the scan
                log.warning("WhatsApp commands failed: %s", type(ex).__name__)
        mailer.prepare_requested(profile, now, cfg)  # "apply 2" from WhatsApp: whatever the score or daily cap
        msgs += mailer.prepare(new, apply_mode, cfg.get("apply") or {}, profile, now,
                               telegram.app_url(), interactive, cfg)
        sent_msgs, warn = mailer.deliver(now, cfg.get("apply") or {})
        msgs += sent_msgs
        if warn and big:
            msgs.append("⚠️ " + telegram._e(warn))
        if scan == "morning" and not warn:
            mailer.check(now)
        if args.mode == "run" and not warn:
            mailer.send_followups(now, profile)
    if msgs:
        try:
            telegram.send(msgs, silent=silent)
        except RuntimeError as ex:  # Telegram down: the scan's work is saved, so don't fail the run over it
            log.warning("Telegram: %s", ex)
    news = replies.news()
    if news and wati.enabled():  # recruiter replies matter even at night
        wati.alert(now, wati.reply_alert(news, telegram.app_url()))
    elif news and whatsapp.enabled():
        whatsapp.send(whatsapp.replies_update(news))
    if whatsapp.enabled() and not silent and (cfg.get("whatsapp") or {}).get("when", "morning") != "off":
        update = whatsapp.apply_update(mailer.EVENTS, telegram.app_url())
        if update:
            whatsapp.send(update)
        walk = [j for j in new if any("Walk-in" in f for f in j.flags) and (j.country or "India") == "India"]
        if walk:
            whatsapp.send(whatsapp.walkins_update(walk, telegram.app_url()))
        if scan == "morning" and web_search.enabled():
            progs = web_search.programmes(day_index)
            if progs:
                whatsapp.send(whatsapp.programmes_update(progs))
                notify.add("jobs", "programmes", f"{len(progs)} new fresher programme / govt notice{'s' if len(progs) != 1 else ''}",
                           "; ".join(p["title"][:80] for p in progs[:3]), "")
        if use_db and scan == "morning" and (now + dt.timedelta(hours=5, minutes=30)).isoweekday() == 7:
            whatsapp.send(whatsapp.weekly(weekly_stats(now), telegram.app_url()))
    wa_when = (cfg.get("whatsapp") or {}).get("when", "morning")  # morning | every_scan | off
    if whatsapp.enabled() and wa_when != "off":
        if scan == "morning":  # the 8 AM round-up of the whole last day
            day_jobs, day_total, day_strong = shown, len(new), sum((j.ai_score or 0) >= 80 for j in new)
            if use_db:
                try:
                    since = db.iso(now - dt.timedelta(hours=24))
                    rows = db.rows("jobs?select=id,title,company,location,ai_score,salary,ai_salary,source,min_experience,emails"
                                   f"&found_at=gte.{since}&status=neq.hidden&ai_score=gte.{min_alert}"
                                   "&order=ai_score.desc.nullslast&limit=5")
                    day_jobs = [SimpleNamespace(uid=r["id"], title=r["title"], company=r.get("company") or "",
                                                location=r.get("location") or "", ai_score=r.get("ai_score"),
                                                salary=r.get("salary") or "", ai_salary=r.get("ai_salary") or "",
                                                source=r.get("source") or "", min_experience=r.get("min_experience"),
                                                emails=r.get("emails") or []) for r in rows]
                    day_total = db.count(f"found_at=gte.{since}&status=neq.hidden")
                    day_strong = db.count(f"found_at=gte.{since}&status=neq.hidden&ai_score=gte.80")
                except RuntimeError as ex:
                    log.warning("WhatsApp digest: %s", ex)
            extras = {}
            if use_db:
                try:  # yesterday in numbers, for the good-morning message
                    since = db.iso(now - dt.timedelta(hours=24))
                    extras = {"applied": len(db.rows(f"outbox?select=job_id&state=eq.sent&sent_at=gte.{since}&limit=200")),
                              "replies": len(db.rows(f"outbox?select=job_id&replied_at=gte.{since}&limit=200")),
                              "interviews": len(db.interviews_between(db.iso(now), db.iso(now + dt.timedelta(days=1))))}
                except RuntimeError:
                    pass
            whatsapp.send(whatsapp.digest(day_jobs, day_total, telegram.app_url(), kind="morning", strong=day_strong,
                                          name=(profile or {}).get("full_name", ""), extras=extras), refs=whatsapp.LAST_REFS)
        elif wa_when == "every_scan" and shown and not silent:  # hourly alerts; quiet at night
            whatsapp.send(whatsapp.digest(shown, len(new), telegram.app_url(), kind="scan",
                                          strong=sum((j.ai_score or 0) >= 80 for j in new)), refs=whatsapp.LAST_REFS)

    if use_db and args.mode == "run" and whatsapp.enabled() and not silent and wa_when != "off" \
            and (scan == "morning" or now.hour == 8):  # Naukri quick-apply list: ~9:40 AM and ~1:40 PM India time
        naukri_quick_apply(now, scan == "morning")

    if use_db and args.mode == "run" and whatsapp.enabled() and not silent and wa_when != "off":
        note = whatsapp.updates(notify.pending(), telegram.app_url())  # reminders, interviews today, tips, system notes
        if note:
            whatsapp.send(note)

    if use_db and args.mode == "run":  # who to write to, with a message ready for each (HR contacts in the app)
        try:
            hr_book.update(now, cfg, profile)
        except Exception as ex:  # noqa: BLE001 — never fail the scan
            log.warning("HR contacts failed: %s: %s", type(ex).__name__, str(ex)[:160])
        try:
            cv_versions.update(now, cfg, profile)  # one CV per kind of role, two per scan until all are there
        except Exception as ex:  # noqa: BLE001 — never fail the scan
            log.warning("CV versions failed: %s: %s", type(ex).__name__, str(ex)[:160])

    if use_db and args.mode == "run" and wati.enabled():  # WAHA/WATI: one summary at each slot (8, 10, 12, 16, 20 Oman time)
        try:
            wati.maybe_send_slot(now, telegram.app_url())
        except Exception as ex:  # noqa: BLE001 — an alert problem must never fail the scan
            log.warning("WATI slot failed: %s", type(ex).__name__)
        try:
            wati.interview_pings(now, telegram.app_url(), pace.next_in(now.hour, every))  # WAHA: a ping 30-90 minutes before each interview
        except Exception as ex:  # noqa: BLE001
            log.warning("Interview pings failed: %s", type(ex).__name__)
        try:
            hr_numbers.send(now, cfg, profile, telegram.app_url())  # recruiters' numbers from new jobs, tap to open the chat
        except Exception as ex:  # noqa: BLE001
            log.warning("HR numbers failed: %s", type(ex).__name__)
        why = wati.trouble(now)  # nothing else would tell you that the alerts have stopped
        if why:
            notify.add("system", "whatsapp_down", "Your WhatsApp alerts have stopped", why, "/settings#whatsapp", "high")
            telegram.send([f"⚠️ <b>Your WhatsApp alerts have stopped.</b> {telegram._e(why)}"], silent=silent)

    if use_db and args.mode == "run":  # phone notifications (Settings → Notifications → Phone notifications)
        items = []
        if shown:
            top = sorted(shown, key=lambda j: -(j.ai_score or 0))[:3]
            strong = sum((j.ai_score or 0) >= 80 for j in new)
            items.append({"title": f"⚡ {len(new)} new job{'s' if len(new) != 1 else ''}" + (f" · 🔥 {strong} strong" if strong else ""),
                          "body": "\n".join(f"{whatsapp._dot(j.ai_score)} {j.ai_score if j.ai_score is not None else '–'}% · "
                                            f"{whatsapp._title(j.title, 38)} · {whatsapp._clean(j.company, 22)}" for j in top),
                          "url": "/jobs?status=new&sort=new", "tag": "jobs", "category": "jobs", "job_id": top[0].uid,
                          "actions": [{"action": "open", "title": "👀 View jobs"}, {"action": "apply", "title": "📤 Apply to #1"}]})
        if scan == "morning" and use_db:
            items.append({"title": f"☀️ Good morning{', ' + ((profile or {}).get('full_name') or '').split()[0] if (profile or {}).get('full_name') else ''}!",
                          "body": f"{len(new)} new jobs this morning. Your top picks are ready.", "url": "/", "tag": "morning", "category": "jobs",
                          "actions": [{"action": "open", "title": "☀️ See today’s picks"}]})
        for r in news[:2]:
            items.append({"title": ("🎉 Interview invite from " if r.get("kind") == "interview" else "📬 Reply from ") + (r.get("company") or r.get("addr") or ""),
                          "body": f"{whatsapp._title(r.get('title'), 50)}\n{whatsapp._clean(r.get('what'), 120)}"
                                  + ("\nAnswered for you" if r.get("state") == "answered" else "\nNeeds your answer" if r.get("state") == "needs_you" else ""), "url": f"/jobs/{r['job_id']}",
                          "tag": f"reply-{r['job_id']}", "category": "interviews" if r.get("kind") == "interview" else "applications",
                          "priority": "high", "url2": "https://mail.google.com/mail/u/0/#search/" + __import__("urllib.parse").parse.quote(f"from:{r.get('addr', '')}"),
                          "actions": [{"action": "gmail", "title": "📧 Open Gmail"}, {"action": "open", "title": "💼 View job"}]})
        if mailer.EVENTS.get("sent"):
            sent = mailer.EVENTS["sent"]
            items.append({"title": f"📤 {len(sent)} application{'s' if len(sent) != 1 else ''} sent",
                          "body": "\n".join(f"✅ {whatsapp._title(e['title'], 40)} · {whatsapp._clean(e.get('company'), 24)}" for e in sent[:3]),
                          "url": "/tracker", "tag": "apps", "category": "applications", "actions": [{"action": "open", "title": "📋 Open tracker"}]})
        walk = [j for j in new if any("Walk-in" in f for f in j.flags)]
        if walk:
            items.append({"title": f"🚶 {len(walk)} walk-in drive{'s' if len(walk) != 1 else ''}",
                          "body": "\n".join(f"{whatsapp._title(j.title, 40)} · {whatsapp._place(j.location)}" for j in walk[:3]),
                          "url": f"/jobs/{walk[0].uid}", "tag": "walkin", "category": "jobs"})
        items += [{"title": f"🔔 {n['title']}", "body": n.get("body") or "", "url": n.get("href") or "/notifications", "tag": n["kind"],
                   "category": n["category"], "priority": "high"} for n in notify.pending() if n.get("priority") == "high"]
        push.send(items, silent=silent)

    if use_db and ai.enabled() and args.mode == "run":  # catch up on jobs a busy scan couldn't score in time
        scored += ai.score_backlog(profile, db, budget_s=180 if big else 300, limit=100)

    if use_db:
        if os.getenv("GITHUB_ACTIONS") == "true":  # billed minutes, roughly: this run plus ~1 min of setup
            usage.hit("github_actions", amount=math.ceil((time.monotonic() - T0) / 60) + 1)
        else:
            minutes = math.ceil((time.monotonic() - T0) / 60)
            usage.hit("scan_time", amount=minutes)
            if spent is not None:
                gone = spent + (minutes + pace.TAIL) / 60 * pace.AWAKE
                usage.quota("database_hours", round(max(0.0, pace.limit(cfg) - gone), 1), pace.limit(cfg), "hours")
        if scan == "morning":
            daily_notifications(now, min_alert)
            if scale_blocked:
                notify.add("system", "scale_blocked", "Free max needs the scans on AWS",
                           "This scan ran on GitHub's free minutes with normal limits. The hourly scans belong on AWS (infra/aws/README.md).", "/settings")
            for r in usage.rows(now):
                lim, left = r.get("quota_limit"), r.get("quota_remaining")
                if lim and left is not None and left < lim * 0.2:
                    name = {"jsearch": "Google Jobs", "naukri": "Naukri credit", "hunter": "Email finder",
                            "database": "Database storage", "database_hours": "Database time on the free AWS plan"}.get(r["source"], r["source"].title())
                    notify.add("system", "usage_low", f"{name} is running low",
                               f"{left:g} of {lim:g} {r.get('quota_unit') or ''} left.", "/usage", "high")
        bot = whatsapp.bot_state(refresh=True)
        bot_age = whatsapp._bot_age(bot) if bot.get("key_hash") else None
        if bot_age is not None and bot_age > dt.timedelta(minutes=30) and args.mode == "run" and not whatsapp.cloud_enabled() and not wati.enabled():
            try:  # remind at most every 3 hours
                told = db.rows(f"notifications?select=id&kind=eq.wa_bot_offline&created_at=gte.{db.iso(now - dt.timedelta(hours=3))}&limit=1")
            except RuntimeError:
                told = [1]
            if not told:
                ago = whatsapp._ago(bot_age)
                notify.add("system", "wa_bot_offline", "WhatsApp phone bot is offline",
                           f"Last seen {ago}. Open Termux on the spare phone and run: bash ~/seekers-rest-bot/run.sh", "/settings#whatsapp", "high")
                telegram.send([f"⚠️ <b>WhatsApp phone bot is offline</b> (last seen {ago}).\nOpen Termux on the spare phone and run:\n"
                               "<code>bash ~/seekers-rest-bot/run.sh</code>\nQueued WhatsApp alerts go out as soon as it's back."], silent=silent)
        usage.save(db, now)
        notify.save(db)
        db.log_run({"fetched": len(jobs), "matched": len(matched), "new_jobs": len(new), "scored": scored,
                    "by_source": dict(stats), "errors": sources.ERRORS})

    # Only the big scans mark the run as failed; hourly scans log problems (shown in the app) without red Xs.
    if big and not jobs and sources.ERRORS:
        sys.exit("All sources failed: " + "; ".join(sources.ERRORS))


if __name__ == "__main__":
    main()
