-- Recruiter emails found for companies whose postings don't list one (radar/contacts.py).
-- One row per company; email null means "looked up, nothing usable" (re-checked after 60 days).
create table if not exists public.contacts (
  company_key text primary key,
  company     text not null,
  domain      text,
  email       text,
  name        text,
  position    text,
  confidence  int,
  source      text not null default 'hunter',
  checked_at  timestamptz not null default now()
);
alter table public.contacts enable row level security;
create policy owner_all on public.contacts for all to authenticated
  using ((select is_owner())) with check ((select is_owner()));
create index if not exists contacts_checked_at on public.contacts (checked_at);
