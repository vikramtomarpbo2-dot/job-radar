# Seeker's Rest on AWS (ap-south-1, Mumbai)

Account `080201949367`. Everything is tagged `app=seekers-rest`.

| What | AWS resource | Notes |
|---|---|---|
| Website | Amplify Gen 3 app `job-radar` (`web/amplify.jsonc`) | Builds from GitHub: `main` → production (`job-radar.amplify.app`), other branches → preview. Variables are set by `.github/workflows/aws-setup.yml` from GitHub secrets. |
| Scanner | ECS Fargate task `seekers-rest-scanner` on cluster `seekers-rest` | `python:3.12-slim` from ECR Public; downloads this repo's `main` at start, installs `requirements*.txt` (exact versions with checksums), runs `main.py`. 0.5 vCPU / 1 GB, Fargate Spot with on-demand fallback. Logs: CloudWatch `/seekers-rest/scanner` (14 days). |
| Scanner keys | SSM Parameter Store `/seekers-rest/scanner` (SecureString JSON) | Copied from GitHub secrets by `aws-setup.yml`; injected as `SCANNER_KEYS`. Re-run that workflow after changing a GitHub secret. |
| Hourly scans | EventBridge Scheduler `seekers-rest-hourly-scan`, `cron(5 * * * ? *)` UTC | Invokes the trigger with `{"scan": "auto"}`: morning at 04:05 UTC, regular every 3 h, quick otherwise. |
| "Scan now" + hourly | Lambda `seekers-rest-scan-trigger` (`infra/aws/scan_trigger/handler.py`) | Function URL with header `x-scan-key` (key in the Lambda's env and the website's variables; without one set, nobody gets in). Starts the task; skips when a scan is already running. |
| GitHub → AWS | IAM OIDC provider + role `seekers-rest-github-deploy` | Only `main` of this repo can assume it, and it can only set the website's variables and `/seekers-rest/scanner` (what `aws-setup.yml` does). No AWS keys in GitHub. |
| Artifacts | S3 `seekers-rest-artifacts-080201949367` (private) | Lambda code. |

Run a scan by hand: Lambda console → `seekers-rest-scan-trigger` → Test with `{"scan": "quick", "mode": "dry-run"}`
(prints, sends nothing) or `{"scan": "full"}`. Three more modes print to the log and send and save nothing: `test-replies`
(recruiter messages and the answers they would get), `test-apply` (fresh scores for 20 jobs and three applications with their CVs) and `test-contacts`
(hiring addresses on company websites). To try a branch, run the task with `CODE_REF` set to its name.

## The database's hours

Amplify's free plan gives the backend 100 BCU-hours a month (the database uses 0.5 an hour while it is awake, and stays awake for five
minutes after the last question) and 1 GB. When either is used up AWS **pauses the whole backend, the website's data and the scans**, until the
month ends or the plan is changed; then `aws amplifygen3 backend resume --app job-radar` wakes it up. A scan every hour of day and
night would need about 150 hours, so `radar/pace.py` leaves out five hours at night (the next scan runs their searches), the scan does as much as
it can side by side, and it skips more scans when the month's share runs out too fast. The Usage page shows the hours left.

With the Pro plan (Amplify console → the app → Manage plan; $20 a month, AWS credits can pay it) there are 300: then choose "Pro" in
Settings → Free max. The clean-up every morning (`cleanup_jobs`) keeps the database far below 1 GB.

## Who can sign in

One account: the address in the database table `allowed_users`, and only with "Continue with Google"; there is no password. Every page, every API
route and the database's own rules check the address again. Google refuses other accounts by itself, because the client below is a personal
one; if one came through all the same, it would be told that it has no access and signed out. Settings → Sign-in signs out all other devices.

If Google sign-in ever stops working: set `emailAndPassword` in both places back to `{ "enabled": true, "disableSignUp": true,
"minPasswordLength": 12 }` and bring back the form of commit `bb99868` (`web/src/app/login`, `web/src/app/reset-password`). The account and its
old password are still there.

**Where its settings are:** stored on the Amplify environment `production`. AWS's guide says that `backend.auth` in `web/amplify.jsonc` comes first,
but deployments from GitHub left it out, both the general block and the one for production (28 December 2026). So change both: the file, and the
stored settings with `aws amplifygen3 env edit --app job-radar --env production --auth-config auth.json` (the API's `UpdateEnvironment`, `Backend.Auth`);
then deploy again. `aws amplifygen3 env get --app job-radar --env production` shows what the live version runs with. `preview` keeps its own: nobody signs in there.

How the Google client was made:

1. Signed in to Google with exactly that address: https://console.cloud.google.com/auth/overview/personal (Personal mode: only the account that
   made the client can use it, no review by Google) → Web application, with the redirect address
   `https://job-radar.backend.amplify.app/auth/callback/google`.
2. Its client secret goes into the GitHub secret `GOOGLE_CLIENT_SECRET`, nowhere else. `aws-setup.yml` copies it to the site's backend. A
   deployment fails (and the old version stays live) while the settings name a secret that isn't there, so this comes before step 3.
3. The client ID, which is no secret, goes into the settings as `socialProviders.google.clientId`.

A new secret: add one to the same client at Google, change the GitHub secret, run `aws-setup.yml` again, deploy again, then switch off the old one.

## How many applications a day

Settings → Auto-apply sets the most a day (up to 300). The scanner starts lower and grows from the best of the last days (`allowance()` in
`radar/outbound.py`), writes its applications ahead and sends them in the recruiter's office hours. With follow-ups and answers it never goes over 400
mails in 24 hours; a free Gmail account stops at 500. What usually limits the number is how many postings have a usable
address, so every scan reads 80 more company websites for one.

## AI on Amazon Bedrock

The scanner asks `openai.gpt-oss-120b-1:0` in its own region first (`BEDROCK_MODEL` and `BEDROCK_REGION` change that, `AWS_AI=off`
turns it off). It needs two things: the role `seekers-rest-scanner-task` must allow `bedrock:InvokeModel`, and AWS must have
opened Bedrock for the account (a new account's calls fail with "Operation not allowed" until support lifts it). Until then
the first refusal skips it for the rest of the scan, and Groq and Gemini do the work.

The move from Supabase finished on 24 December 2026. `copy_data.py`, `check_db.py` and `create_owner.mjs` did it; the workflow that ran
them is gone (it could have written old data over new).

## WhatsApp alerts

Through WAHA on our own small server ([waha/README.md](waha/README.md)): a job alert every hour from 8 AM to 11 PM, the summary and the
HR report at 8 AM, recruiters' numbers, interview pings, and "apply 3" / "skip 3" as an answer. When its session drops, the scanner starts it
again; when the spare phone was unlinked, you get a warning in the app and on Telegram.

### Without WAHA: WATI

`radar/wati.py`. Turned on by GitHub secrets `WATI_API_ENDPOINT`, `WATI_ACCESS_TOKEN`, `WATI_TEMPLATE` and `WATI_PHONE`
(see the top of that file for the optional ones). `aws-setup.yml` copies them to `/seekers-rest/scanner`; re-run it
after changing one. While WATI is on it is the only WhatsApp sender: the hourly scan at 8, 10, 12, 16 and 20 Oman time
sends one template message with the jobs found since the previous slot. A recruiter's reply doesn't wait for a slot: the scan
that finds it sends a message right away. Both count toward one cap, 300 a month by default (never over 950). Sends are
counted in `api_usage` (source `wati`).

Test one message: Lambda `seekers-rest-scan-trigger` → Test with `{"scan": "quick", "mode": "test-wati"}`.
