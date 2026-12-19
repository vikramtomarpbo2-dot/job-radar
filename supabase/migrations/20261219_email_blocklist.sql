-- Addresses the app must never email again: bounced ("address not found", "message blocked") or known not-for-applications.
-- Filled by radar/bounces.py from the bounce emails in your Gmail inbox; checked before every application and follow-up.
create table if not exists public.email_blocklist (
  email      text primary key,
  reason     text,
  source     text default 'bounce',
  created_at timestamptz not null default now()
);
alter table public.email_blocklist enable row level security;
