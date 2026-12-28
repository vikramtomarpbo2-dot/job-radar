-- Your CV in one version per kind of role (business analyst, consultant, operations, ...), written by the scanner from your own
-- CV for what the postings of that role ask for most (radar/cv_versions.py). Shown and printed from the Profile page.
create table public.cv_versions (
  role text not null,
  name text not null,
  cv jsonb not null,
  asked jsonb default '[]'::jsonb not null,                -- [{"term": "Power BI", "percent": 41}]
  cv_hash text not null,                                   -- of the CV it was written from
  made_by text default 'ai'::text not null,                -- ai | own lines
  updated_at timestamptz default now() not null,
  constraint cv_versions_pkey primary key (role)
);
alter table public.cv_versions enable row level security;
grant all on public.cv_versions to service_role;
grant select on public.cv_versions to authenticated;
create policy owner_select on public.cv_versions for select to authenticated using ((select private.is_owner()));
