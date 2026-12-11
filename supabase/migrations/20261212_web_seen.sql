-- Links from web searches (fresher programmes, government/PSU notices) already sent to WhatsApp.
create table if not exists public.web_seen (
  url        text primary key,
  kind       text not null default 'programme',
  title      text,
  first_seen timestamptz not null default now()
);
alter table public.web_seen enable row level security;
create policy owner_read on public.web_seen for select to authenticated using ((select is_owner()));
