# Vikram’s Job Search

Personal job search platform: a daily scan of Google Jobs (LinkedIn, Indeed, Bayt, Glassdoor…), Adzuna and your job-alert emails, AI match scoring against your CV, a dashboard, AI apply kits and a Telegram digest.

- **Dashboard:** https://job-finder-phi-murex.vercel.app (code in `web/`, Next.js on Vercel)
- **Database:** Supabase project `job-radar` (jobs, profile, settings, apply kits)
- **Scanner:** `main.py` + `radar/`, runs daily at 08:00 Oman time via GitHub Actions

## GitHub secrets (Settings → Secrets and variables → Actions)
`TELEGRAM_TOKEN`, `TELEGRAM_CHAT_ID`, `RAPIDAPI_KEY`, `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `GEMINI_API_KEY`,
`SUPABASE_SERVICE_KEY` (Supabase → Project Settings → API keys → secret key), optional `GMAIL_USER`, `GMAIL_APP_PASSWORD`.

## Vercel environment variables
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (set), `GEMINI_API_KEY`, optional `GMAIL_USER` + `GMAIL_APP_PASSWORD` for sending applications.

## Manual runs
Actions → Vikram’s Job Search scan → Run workflow → mode `run`, `dry-run`, `test-telegram` or `debug-gmail`.
Search settings are edited in the dashboard (Settings); `config.yaml` is only a fallback.
