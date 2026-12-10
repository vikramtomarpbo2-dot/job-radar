-- Reliable hourly scans. GitHub's own schedule drops many runs, so the database starts the scan workflow every hour
-- at :05 through GitHub's API (pg_cron + pg_net). The GitHub token lives in Supabase Vault, written once from
-- Settings → Hourly scans and never readable from the app.
create table if not exists public.scan_trigger (
  id              int primary key default 1 check (id = 1),
  token_set_at    timestamptz,
  last_request_id bigint,
  last_fired_at   timestamptz,
  last_scan       text
);
alter table public.scan_trigger enable row level security;
create policy owner_read on public.scan_trigger for select to authenticated using ((select is_owner()));

create or replace function public.set_scan_token(p_token text)
returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if not is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  select s.id into sid from vault.secrets s where s.name = 'github_scan_token';
  if coalesce(trim(p_token), '') = '' then
    if sid is not null then delete from vault.secrets where id = sid; end if;
    insert into public.scan_trigger (id, token_set_at) values (1, null)
      on conflict (id) do update set token_set_at = null;
    return;
  end if;
  if sid is null then
    perform vault.create_secret(trim(p_token), 'github_scan_token', 'Seeker''s Rest: starts the hourly job scan on GitHub');
  else
    perform vault.update_secret(sid, trim(p_token));
  end if;
  insert into public.scan_trigger (id, token_set_at) values (1, now())
    on conflict (id) do update set token_set_at = now();
end $$;

-- Starts the scan workflow. Tier follows the old schedule: 04 UTC morning, every 3 h regular, other hours quick.
create or replace function public.trigger_scan(p_scan text default null)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  tok  text;
  h    int := extract(hour from now() at time zone 'utc');
  tier text;
  rid  bigint;
begin
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'github_scan_token';
  if tok is null then return null; end if;
  tier := coalesce(p_scan, case when h = 4 then 'morning' when h in (1, 7, 10, 13, 16, 19, 22) then 'regular' else 'quick' end);
  select net.http_post(
    url := 'https://api.github.com/repos/vikramtomarpbo2-dot/job-radar/actions/workflows/daily.yml/dispatches',
    body := jsonb_build_object('ref', 'main', 'inputs', jsonb_build_object('mode', 'run', 'scan', tier)),
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Accept', 'application/vnd.github+json',
                                  'X-GitHub-Api-Version', '2022-11-28', 'User-Agent', 'seekers-rest-scheduler',
                                  'Content-Type', 'application/json'),
    timeout_milliseconds := 15000) into rid;
  insert into public.scan_trigger (id, last_request_id, last_fired_at, last_scan) values (1, rid, now(), tier)
    on conflict (id) do update set last_request_id = excluded.last_request_id, last_fired_at = excluded.last_fired_at,
                                   last_scan = excluded.last_scan;
  return rid;
end $$;

-- "Scan now" button
create or replace function public.scan_now()
returns bigint
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  return public.trigger_scan('full');
end $$;

-- What the Settings card shows: is a token saved, when did it last fire, what did GitHub answer (204 = started)
create or replace function public.scan_trigger_status()
returns table (token_set boolean, token_set_at timestamptz, last_fired_at timestamptz, last_scan text,
               last_status int, last_error text)
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  return query
    select exists (select 1 from vault.secrets s where s.name = 'github_scan_token'),
           t.token_set_at, t.last_fired_at, t.last_scan, r.status_code,
           left(coalesce(r.error_msg, case when r.status_code >= 300 then r.content end), 300)
      from (select 1) one
      left join public.scan_trigger t on t.id = 1
      left join net._http_response r on r.id = t.last_request_id;
end $$;

revoke all on function public.set_scan_token(text) from public, anon;
revoke all on function public.trigger_scan(text) from public, anon, authenticated;
revoke all on function public.scan_now() from public, anon;
revoke all on function public.scan_trigger_status() from public, anon;
grant execute on function public.set_scan_token(text) to authenticated;
grant execute on function public.scan_now() to authenticated;
grant execute on function public.scan_trigger_status() to authenticated;

select cron.schedule('seekers-rest-hourly-scan', '5 * * * *', $$select public.trigger_scan()$$);
