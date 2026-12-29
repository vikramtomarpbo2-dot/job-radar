# Seeker’s Rest

Personal job search platform: an hourly scan of about 20 job sites and 690 employers' own career pages, AI match scoring against your CV, an application with its own CV for each good match, recruiters' numbers with a message ready, a dashboard, and alerts on WhatsApp and Telegram.

- **Dashboard:** https://job-radar.amplify.app (code in `web/`, Next.js on AWS Amplify, with its database and sign-in)
- **Scanner:** `main.py` + `radar/`, runs every hour on AWS ([infra/aws/README.md](infra/aws/README.md))

## Finding jobs

- **Where** (`radar/sources.py`, `radar/boards.py`, `radar/careers.py`): LinkedIn, Indeed, Naukri, Google Jobs, Adzuna, Foundit, Shine, Apna,
  Internshala, iimjobs, hirist, Himalayas, Amazon, hiring posts found through Google, and the employers in `careers.json`. Only
  pages and feeds that anyone may read: a site that refuses is left alone.
- **How much** (`radar/plan.py`): Settings → Search gives roles, places and companies; every combination gets its turn, spread over the day.
  About 150,000 postings are read on a weekday (worked out from test scans on 28 December 2026; it was about 110,000 before), of which
  some thousands are new and in your line. Each source's own limit is kept count of and shown on the Usage page (`radar/usage.py`).
- **Side by side** (`radar/intake.py`): the sites are read at the same time, and what has come in is filtered and scored meanwhile. A site
  that refuses gets a break, and after a few refusals no more searches in that scan.
- **When** (`radar/pace.py`): every hour, except five hours at night, whose searches the next scan runs too. The free database has only
  so many hours a month ([infra/aws/README.md](infra/aws/README.md)).

## Applying and answering

- **Which jobs** (`radar/fields.py`, word lists shared with the website in `web/src/lib/fields.json`): your own fields, the roles to go for
  first on top (business analyst and consultant, operations, process improvement, project coordination, MIS and data), India first, then
  entry-level jobs open to any graduate, at most 20% of the day. Never a job from another profession, sales or freight, or one limited to
  women or nationals.
- **What goes out** (`radar/cv.py`): an email and a one-page CV written for that job, with the posting's own keywords where your CV
  really shows them (`radar/keywords.py`). Every employer, title, date, number and tool in it is checked against your real CV; when too
  little is left, the ready CV for that kind of role goes instead (`radar/cv_versions.py`: seven of them, kept up to date).
- **How many mails** (`radar/outbound.py`): up to 400 in 24 hours, applications, follow-ups and answers together. 8 to 20 seconds apart, in the
  recruiter's office hours, growing slowly from day to day; it stops when Gmail says so, slows down when mails bounce, checks that a
  domain takes mail before writing to it, writes to nobody twice for the same job, and never again to someone who asked for that.
- **Recruiters' contacts** (`radar/hr_book.py`, `radar/hr_numbers.py`, page HR contacts): who hires for which opening, with a WhatsApp message,
  an email and a follow-up for each. A report comes at 8 AM; you send the WhatsApp messages yourself, with one tap.
- **Recruiter replies** (`radar/replies.py`): read every scan. Asked to come in, it offers an online interview in your hours on
  the next working day; asked for details, it answers from Profile → Autofill. Offers, documents and anything about money are
  never answered for you. Settings → Automatic replies turns it off or changes the hours.
- **Recruiter emails** (`radar/contacts.py`): for good matches that list none, a few company websites are read in each scan.
- **AI** (`radar/ai.py`): free services only. Gemini and Gemma score the jobs, Groq writes, Cloudflare and OpenRouter back them up, and Amazon Bedrock goes first once AWS opens it.

Tests, with invented data only: `python -m unittest discover -s tests -t .`

Checks (`.github/workflows/checks.yml`) runs them on every pull request, with attacks on the website (`web/tests/`), the
database rules and a look for known holes in packages. The website's own tests: `cd web && npm test` (after `npm run build` with the
variables named in that workflow).

## GitHub secrets (Settings → Secrets and variables → Actions)
`TELEGRAM_TOKEN`, `TELEGRAM_CHAT_ID`, `RAPIDAPI_KEY`, `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `APIFY_TOKEN`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `OPENROUTER_API_KEY`,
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
