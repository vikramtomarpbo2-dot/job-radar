# Job Finder (job-radar) — Vikram's Infotech

Owner: Sunny (hands-off; reports only from the COO).

## Team (`.claude/agents/`)
Sunny → **coo** (head, review, QA, security, release) → **manager** → 
**backend-developer** · **aarav-ui-ux-motion** (UI/UX + frontend) · **ishaan-ai-lead** (AI) · **kavya-product-automation** (features + automation)

Every request from Sunny goes to the `coo` agent first.

## Repo map
- `web/` Next.js 16 dashboard (Vercel) — see `web/AGENTS.md`
- `main.py`, `radar/` Python daily scanner (GitHub Actions `daily.yml`)
- `supabase/migrations/` database
- `wa-bot/` WhatsApp bot · `extension/` Chrome extension

## Rules
- This repo is PUBLIC: never commit secrets, CVs, personal data or `.env`.
- Only the COO merges to `main`.
- Keep token usage low; short reports.
