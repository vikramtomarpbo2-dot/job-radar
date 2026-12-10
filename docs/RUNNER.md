# Free max: scanning 25,000–30,000 jobs a day for free

Free max (Settings → Free max) runs LinkedIn, Indeed and Naukri searches every hour (about 320 a day) plus
Adzuna's full free limit. That needs roughly 1–2 hours of scan time a day, more than GitHub's free 2,000 minutes a
month for private repositories. Until one of the options below is set up, scans keep running with normal limits
(about 3,000–6,000 jobs a day) and the app shows a reminder.

Pick **one** option.

---

## Option A: your own Windows PC (best results)

Searches from a home internet connection in India are blocked far less by LinkedIn and Naukri than searches from
cloud servers. The PC has to stay on and online; if it's off, that hour's scan waits until it's back.

1. Install **Git for Windows** (git-scm.com) and **Python 3.12** (python.org, tick “Add python.exe to PATH”).
2. On GitHub open the repository → **Settings → Actions → Runners → New self-hosted runner** → choose **Windows**, x64.
3. Open **PowerShell**, and run the commands GitHub shows on that page one by one (they create an
   `actions-runner` folder, download the runner and configure it with a one-time token).
   - When it asks for labels, just press Enter (it adds `self-hosted` automatically).
   - When it asks **“run as service?”**, answer **Y**, so it starts by itself after a restart.
4. Back on GitHub: **Settings → Secrets and variables → Actions → Variables → New repository variable**
   - Name `RUNNER`, value `self-hosted`.
5. Test it: **Actions → Seeker’s Rest scan → Run workflow** (mode `run`, scan `quick`). The run should show your
   PC's name, and the log should say `Universal search (Free max)`.

To stop using it later, delete the `RUNNER` variable; scans go back to GitHub's machines with normal limits.

## Option B: a free always-on cloud server (Oracle Cloud Free Tier)

Good if you can't keep a PC on. Cloud addresses get blocked more often by LinkedIn and Naukri, so expect a bit
fewer results than option A.

1. Sign up at oracle.com/cloud/free and create an instance: **Ubuntu 22.04**, shape **Ampere A1** (2 OCPU, 12 GB is
   inside the Always Free limits).
2. Connect with SSH and install the basics:
   ```bash
   sudo apt update && sudo apt install -y git python3-pip
   ```
3. On GitHub: **Settings → Actions → Runners → New self-hosted runner** → **Linux**, **ARM64**. Run the commands it
   shows, then install it as a service:
   ```bash
   sudo ./svc.sh install && sudo ./svc.sh start
   ```
4. Add the repository variable `RUNNER` = `self-hosted` (as in option A, step 4) and test the same way.

## Option C: make the repository public (no computer needed)

Public repositories get unlimited GitHub Actions minutes.

1. Check what is in the repository first. Anyone will be able to read the code, the workflow file, `config.yaml`
   and any committed `jobs.csv` / `seen.json`. **Secrets stay hidden** (Telegram, Gmail, API keys, Supabase key).
2. **Settings → General → Danger Zone → Change visibility → Public.**
3. **Settings → Secrets and variables → Actions → Variables → New repository variable**: `FREE_MAX` = `true`.
4. In the app: **Settings → Free max → tick “My repository is public”** and save.

Note: GitHub pauses scheduled workflows in public repositories after 60 days without any commit. If scans stop,
re-enable the workflow under Actions (or make any small commit).

---

## What changes with Free max

| | Normal | Free max |
|---|---|---|
| Scans with LinkedIn / Indeed / Naukri | every 3 hours | every hour |
| LinkedIn / Indeed / Naukri searches a day | 48 | ~320 |
| Adzuna calls a day | ~48 | ~240 (free limit 250) |
| Postings scanned a day (before duplicates) | ~3,000–6,000 | ~25,000–30,000 |

Everything else stays free: Naukri runs through the free public search (the Apify one keeps its small daily
budget), and the database trims weak old postings automatically to stay inside the free 500 MB. Watch it all on
the **Usage & limits** page.
