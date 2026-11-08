# Job Radar

Daily Telegram digest of new jobs (India + Oman/GCC) from Google for Jobs (JSearch), Adzuna and your own job-alert emails, with recruiter email/phone pulled from the job text. Runs free on GitHub Actions at 08:00 Oman time.

## Setup (GitHub website only, no installs)

1. **Repo:** github.com/new → name `job-radar` → **Private** → Create.
2. **Upload code:** "uploading an existing file" → drag in everything from this folder → Commit.
   - Check the `.github/workflows/daily.yml` file is there. If not (Mac hides dot-folders; press Cmd+Shift+. in Finder to show them), use Add file → Create new file, name it `.github/workflows/daily.yml`, paste the file's content.
3. **Secrets:** Settings → Secrets and variables → Actions → New repository secret, one per line:
   `TELEGRAM_TOKEN`, `TELEGRAM_CHAT_ID`, `RAPIDAPI_KEY`, `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`.
   Missing ones are skipped, so you can start with Telegram + one source.
4. **Test:** Actions tab → Job Radar → Run workflow → pick mode:
   - `test-telegram` → you get a test message
   - `dry-run` → digest printed in the log, nothing sent
   - `run` → real digest to Telegram
5. Done. It runs daily on its own. Every job found is logged in `jobs.csv`.

## Tuning
- `config.yaml`: search queries, keywords, excluded titles, max experience, ranking.
- Gmail alerts missing jobs? Run mode `debug-gmail`, read the log, add a `link_patterns` line for that site's link format.

## Local run (optional)
```bash
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env    # fill in keys
python main.py --mode dry-run
```
