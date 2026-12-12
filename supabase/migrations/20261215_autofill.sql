-- Job-form autofill: extra answers forms ask for, and keys for the browser extension / phone bookmark.
alter table public.profile add column if not exists autofill jsonb not null default '{}'::jsonb;

create table if not exists public.autofill_tokens (
  hash       text primary key,              -- sha-256 hex of the token; the token itself is shown once
  label      text not null default 'browser',
  cv_url     text,                          -- signed link to the CV (made by the app when the key is created)
  cv_name    text,
  created_at timestamptz not null default now(),
  last_used  timestamptz
);
alter table public.autofill_tokens enable row level security;
create policy owner_all on public.autofill_tokens for all to authenticated
  using ((select is_owner())) with check ((select is_owner()));

-- Everything a form might ask, for the extension/bookmark holding a valid key.
create or replace function public.autofill_data(p_token text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare t record; p record;
begin
  select * into t from public.autofill_tokens where hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  if not found then raise exception 'invalid autofill key' using errcode = '28000'; end if;
  update public.autofill_tokens set last_used = now() where hash = t.hash;
  select full_name, headline, email, phone, location, linkedin, summary, skills, experience_years, cv_text, autofill
    into p from public.profile where id = 1;
  return jsonb_build_object('full_name', p.full_name, 'headline', p.headline, 'email', p.email, 'phone', p.phone,
    'location', p.location, 'linkedin', p.linkedin, 'summary', p.summary, 'skills', to_jsonb(p.skills),
    'experience_years', p.experience_years, 'cv_text', left(p.cv_text, 6000), 'autofill', p.autofill,
    'cv_url', t.cv_url, 'cv_name', t.cv_name);
end $$;

-- "Mark applied" from the extension/bookmark: the matching job (by link) becomes Applied; unknown jobs are added.
create or replace function public.autofill_mark_applied(p_token text, p_url text, p_title text, p_company text)
returns text
language plpgsql security definer set search_path = public as $$
declare jid uuid; clean text := split_part(split_part(coalesce(p_url, ''), '#', 1), '?', 1);
begin
  if not exists (select 1 from public.autofill_tokens where hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')) then
    raise exception 'invalid autofill key' using errcode = '28000';
  end if;
  select id into jid from public.jobs where clean <> '' and (url = p_url or split_part(split_part(url, '#', 1), '?', 1) = clean)
   order by found_at desc limit 1;
  if jid is null then
    insert into public.jobs (key, title, company, url, source, origin, status, applied_at, status_updated_at, description)
    values ('manual|' || clean, left(coalesce(nullif(p_title, ''), 'Job application'), 200), left(coalesce(p_company, ''), 120),
            coalesce(p_url, ''), 'Applied myself', 'manual', 'applied', now(), now(), '')
    on conflict (key) do update set status = 'applied', applied_at = coalesce(public.jobs.applied_at, now()), status_updated_at = now()
    returning id into jid;
    return 'added';
  end if;
  update public.jobs set status = 'applied', applied_at = coalesce(applied_at, now()), status_updated_at = now()
   where id = jid and status in ('new', 'saved', 'hidden');
  return 'updated';
end $$;

revoke all on function public.autofill_data(text) from public;
revoke all on function public.autofill_mark_applied(text, text, text, text) from public;
grant execute on function public.autofill_data(text) to anon, authenticated, service_role;
grant execute on function public.autofill_mark_applied(text, text, text, text) to anon, authenticated, service_role;
