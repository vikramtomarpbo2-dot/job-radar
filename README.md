# Seeker’s Rest

Personal job search platform: a daily scan of Google Jobs (LinkedIn, Indeed, Bayt, Glassdoor…), Adzuna and your job-alert emails, AI match scoring against your CV, a dashboard, AI apply kits and a Telegram digest.

- **Dashboard:** https://job-finder-phi-murex.vercel.app (code in `web/`, Next.js on Vercel)
- **Database:** Supabase project `job-radar` (jobs, profile, settings, apply kits)
- **Scanner:** `main.py` + `radar/`, runs daily at 08:00 Oman time via GitHub Actions

## Applying and answering

- **Which jobs** (`radar/fields.py`, word lists shared with the website in `web/src/lib/fields.json`): your own fields first
  (mechanical and production, business analysis and consulting, data / MIS / Excel / PowerPoint), then entry-level jobs open to
  any graduate, at most 30% of the day. Never a job from another profession, or one limited to women or nationals.
- **What goes out** (`radar/cv.py`): an email and a one-page CV written for that job. Every employer, title, date, number and
  tool in it is checked against your real CV; when too little is left, the uploaded CV goes instead.
- **Recruiter replies** (`radar/replies.py`): read every scan. Asked to come in, it offers an online interview in your hours on
  the next working day; asked for details, it answers from Profile → Autofill. Offers, documents and anything about money are
  never answered for you. Settings → Automatic replies turns it off or changes the hours.
- **Recruiter emails** (`radar/contacts.py`): for good matches that list none, a few company websites are read in each scan.
- **AI** (`radar/ai.py`): Amazon Bedrock first, then Groq and Gemini as backups.

Tests, with invented data only: `python -m unittest discover -s tests -t .`

## GitHub secrets (Settings → Secrets and variables → Actions)
`TELEGRAM_TOKEN`, `TELEGRAM_CHAT_ID`, `RAPIDAPI_KEY`, `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `GEMINI_API_KEY`,
`SUPABASE_SERVICE_KEY` (Supabase → Project Settings → API keys → secret key), optional `GMAIL_USER`, `GMAIL_APP_PASSWORD`,
`GROQ_API_KEY` (backup AI), `SERPER_API_KEY` (Google search), `HUNTER_API_KEY` (recruiter emails).

## Vercel environment variables
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (set), `GEMINI_API_KEY`, optional `GMAIL_USER` + `GMAIL_APP_PASSWORD` for sending applications.

## Manual runs
Actions → Seeker’s Rest scan → Run workflow → mode `run`, `dry-run`, `test-telegram` or `debug-gmail`.
Search settings are edited in the dashboard (Settings); `config.yaml` is only a fallback.
