-- Daily API usage per source (radar/usage.py), shown on the Usage page.
create table if not exists public.api_usage (
  day             date not null,
  source          text not null,
  calls           int not null default 0,
  results         int not null default 0,
  errors          int not null default 0,
  amount          numeric not null default 0,   -- source-specific: USD spent (Naukri), minutes (GitHub Actions)
  quota_remaining numeric,                      -- what the API itself reports is left
  quota_limit     numeric,
  quota_unit      text,
  note            text,
  updated_at      timestamptz not null default now(),
  primary key (day, source)
);
alter table public.api_usage enable row level security;
create policy owner_read on public.api_usage for select to authenticated using ((select is_owner()));

-- Adds one run's counts to today's rows (called by the scanner with the service key).
create or replace function public.bump_usage(p_rows jsonb) returns void
language sql set search_path = public as $$
  insert into api_usage as u (day, source, calls, results, errors, amount, quota_remaining, quota_limit, quota_unit, note, updated_at)
  select (r->>'day')::date, r->>'source', coalesce((r->>'calls')::int, 0), coalesce((r->>'results')::int, 0),
         coalesce((r->>'errors')::int, 0), coalesce((r->>'amount')::numeric, 0), (r->>'quota_remaining')::numeric,
         (r->>'quota_limit')::numeric, r->>'quota_unit', r->>'note', now()
  from jsonb_array_elements(p_rows) r
  on conflict (day, source) do update set
    calls = u.calls + excluded.calls, results = u.results + excluded.results, errors = u.errors + excluded.errors,
    amount = u.amount + excluded.amount,
    quota_remaining = coalesce(excluded.quota_remaining, u.quota_remaining),
    quota_limit = coalesce(excluded.quota_limit, u.quota_limit),
    quota_unit = coalesce(excluded.quota_unit, u.quota_unit),
    note = coalesce(excluded.note, u.note), updated_at = now();
$$;
revoke all on function public.bump_usage(jsonb) from public, anon, authenticated;
grant execute on function public.bump_usage(jsonb) to service_role;
