# Seeker’s Rest

Personal job search platform: a daily scan of Google Jobs (LinkedIn, Indeed, Bayt, Glassdoor…), Adzuna and your job-alert emails, AI match scoring against your CV, a dashboard, AI apply kits and a Telegram digest.

- **Dashboard:** https://job-radar.amplify.app (code in `web/`, Next.js on AWS Amplify, with its database and sign-in)
- **Scanner:** `main.py` + `radar/`, runs every hour on AWS ([infra/aws/README.md](infra/aws/README.md))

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

Checks (`.github/workflows/checks.yml`) runs them on every pull request, with attacks on the website (`web/tests/`), the
database rules and a look for known holes in packages. The website's own tests: `cd web && npm test` (after `npm run build` with the
variables named in that workflow).

## GitHub secrets (Settings → Secrets and variables → Actions)
`TELEGRAM_TOKEN`, `TELEGRAM_CHAT_ID`, `RAPIDAPI_KEY`, `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `APIFY_TOKEN`, `GEMINI_API_KEY`, `GROQ_API_KEY`,
`GMAIL_USER`, `GMAIL_APP_PASSWORD`, `SERPER_API_KEY` (Google search), `HUNTER_API_KEY` (recruiter emails). After changing one, run
Actions → AWS setup: it copies them to AWS. A secret that isn't on this list or in that workflow can be deleted.

## Packages
`requirements.txt` and `requirements-jobspy.txt` hold exact versions with checksums. To update, edit the `.in` files and run
```bash
uv pip compile --universal --python-version 3.12 --generate-hashes requirements.in requirements-jobspy.in -o all.lock
uv pip compile --universal --python-version 3.12 --generate-hashes -c all.lock requirements.in -o requirements.txt
uv pip compile --universal --python-version 3.12 --generate-hashes -c all.lock requirements-jobspy.in -o requirements-jobspy.txt
```
(both files are installed together, so they need the same versions; `--exclude-newer` with last week's date skips releases nobody has tried yet).

## Manual runs
Actions → Seeker’s Rest scan → Run workflow → mode `dry-run` (prints a digest, sends and saves nothing) or `test-telegram`. This
repo is public and so are those logs: real scans, and tests that read mail or jobs, run on AWS ([infra/aws/README.md](infra/aws/README.md)).
Search settings are edited in the dashboard (Settings); `config.yaml` is only a fallback.
