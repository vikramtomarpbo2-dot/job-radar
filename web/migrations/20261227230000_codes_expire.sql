-- Connection codes for the form filler (browser extension, phone bookmark) stop working 90 days after they were made. The website
-- checks this too (web/src/lib/autofill.ts); here it also holds for anything else that calls these functions.
create or replace function private.autofill_code_ok(p_token text)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.autofill_tokens
     where hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
       and created_at > now() - interval '90 days');
$$;
revoke all on function private.autofill_code_ok(text) from public;
grant usage on schema private to service_role;
grant execute on function private.autofill_code_ok(text) to service_role;

create or replace function public.autofill_data(p_token text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  h text := encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  t record;
  p record;
begin
  if not private.autofill_code_ok(p_token) then raise exception 'invalid autofill key' using errcode = '28000'; end if;
  update public.autofill_tokens set last_used = now() where hash = h returning * into t;
  select * into p from public.profile where id = 1;
  return jsonb_build_object(
    'full_name', p.full_name, 'headline', p.headline, 'email', p.email, 'phone', p.phone, 'location', p.location,
    'linkedin', p.linkedin, 'summary', p.summary, 'skills', p.skills, 'experience_years', p.experience_years,
    'cv_text', left(coalesce(p.cv_text, ''), 6000), 'autofill', coalesce(p.autofill, '{}'::jsonb),
    'cv_url', t.cv_url, 'cv_name', t.cv_name);
end $$;

create or replace function public.autofill_mark_applied(p_token text, p_url text, p_title text, p_company text)
returns text language plpgsql set search_path = '' as $$
declare
  h     text := encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  clean text := split_part(split_part(coalesce(p_url, ''), '#', 1), '?', 1);
  jid   uuid;
begin
  if not private.autofill_code_ok(p_token) then
    raise exception 'invalid autofill key' using errcode = '28000';
  end if;
  update public.autofill_tokens set last_used = now() where hash = h;
  select id into jid from public.jobs where clean <> '' and (url = p_url or split_part(split_part(url, '#', 1), '?', 1) = clean)
   order by found_at desc limit 1;
  if jid is null then
    insert into public.jobs (key, title, company, url, source, origin, status, applied_at, status_updated_at, description)
    values ('manual|' || clean, left(coalesce(nullif(p_title, ''), 'Job application'), 200), left(coalesce(p_company, ''), 120),
            coalesce(p_url, ''), 'Applied myself', 'manual', 'applied', now(), now(), '')
    on conflict (key) do update set status = 'applied', applied_at = coalesce(public.jobs.applied_at, now()), status_updated_at = now();
    return 'added';
  end if;
  update public.jobs set status = 'applied', applied_at = coalesce(applied_at, now()), status_updated_at = now()
   where id = jid and status in ('new', 'saved', 'hidden');
  return 'updated';
end $$;

-- Nothing here is for visitors who aren't signed in, and the server's functions are for the server only. Row security already
-- keeps both out; this also takes away any right the database hands out by itself when something new is made.
do $$
declare f text; r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    continue when not exists (select 1 from pg_roles where rolname = r);
    foreach f in array array['public.bump_usage(jsonb)', 'public.cleanup_jobs(integer, integer)', 'public.push_private_key()',
                             'public.push_keys_init(text, text)', 'public.register_telegram(text, text)',
                             'public.telegram_action(text, text, uuid, text)', 'public.telegram_outbox(text, text, uuid, text)',
                             'public.short_url(text)', 'public.autofill_data(text)', 'public.sync_identities()',
                             'public.autofill_mark_applied(text, text, text, text)'] loop
      execute format('revoke all on function %s from %I', f, r);
    end loop;
    execute format('revoke all on public.app_secrets, public.allowed_users, public.email_blocklist from %I', r);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on all tables in schema public from anon;
    revoke all on all sequences in schema public from anon;
    revoke all on function public.dashboard_stats() from anon;
    revoke all on function public.analytics_stats() from anon;
  end if;
end $$;
