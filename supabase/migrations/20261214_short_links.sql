-- Short links for WhatsApp messages (…/s/aB3xY9 → job page, calendar, LinkedIn search, Gmail search).
create table if not exists public.short_links (
  code       text primary key,
  url        text not null,
  created_at timestamptz not null default now()
);
alter table public.short_links enable row level security;
create policy owner_read on public.short_links for select to authenticated using ((select is_owner()));

create or replace function public.short_url(p_code text)
returns text language sql stable security definer set search_path = public as $$
  select url from public.short_links where code = p_code
$$;
revoke all on function public.short_url(text) from public;
grant execute on function public.short_url(text) to anon, authenticated, service_role;
