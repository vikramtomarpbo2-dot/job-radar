-- Scans run on AWS: "Scan now" (scan_now → trigger_scan) calls the seekers-rest-scan-trigger Lambda function URL,
-- which starts an ECS Fargate task. Hourly scans come from EventBridge Scheduler, so the old pg_cron job is removed.
-- The function URL key lives in Vault as aws_scan_key. Without it, trigger_scan falls back to the GitHub workflow.

create or replace function public.trigger_scan(p_scan text default null)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  key  text;
  tok  text;
  h    int := extract(hour from now() at time zone 'utc');
  tier text;
  rid  bigint;
begin
  tier := coalesce(p_scan, case when h = 4 then 'morning' when h in (1, 7, 10, 13, 16, 19, 22) then 'regular' else 'quick' end);
  select decrypted_secret into key from vault.decrypted_secrets where name = 'aws_scan_key';
  if key is not null then
    select net.http_post(
      url := 'https://qpn7tjwx6emqm3segxvbmnqxrm0dtuld.lambda-url.ap-south-1.on.aws/',
      body := jsonb_build_object('scan', tier),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-scan-key', key),
      timeout_milliseconds := 15000) into rid;
  else
    select decrypted_secret into tok from vault.decrypted_secrets where name = 'github_scan_token';
    if tok is null then return null; end if;
    select net.http_post(
      url := 'https://api.github.com/repos/vikramtomarpbo2-dot/job-radar/actions/workflows/daily.yml/dispatches',
      body := jsonb_build_object('ref', 'main', 'inputs', jsonb_build_object('mode', 'run', 'scan', tier)),
      headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Accept', 'application/vnd.github+json',
                                    'X-GitHub-Api-Version', '2022-11-28', 'User-Agent', 'seekers-rest-scheduler',
                                    'Content-Type', 'application/json'),
      timeout_milliseconds := 15000) into rid;
  end if;
  insert into public.scan_trigger (id, last_request_id, last_fired_at, last_scan) values (1, rid, now(), tier)
    on conflict (id) do update set last_request_id = excluded.last_request_id, last_fired_at = excluded.last_fired_at,
                                   last_scan = excluded.last_scan;
  return rid;
end $$;

create or replace function public.scan_trigger_status()
returns table(token_set boolean, token_set_at timestamptz, last_fired_at timestamptz, last_scan text, last_status integer, last_error text)
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  return query
    select exists (select 1 from vault.secrets s where s.name in ('aws_scan_key', 'github_scan_token')),
           t.token_set_at, t.last_fired_at, t.last_scan, r.status_code,
           left(coalesce(r.error_msg, case when r.status_code >= 300 then r.content end), 300)
      from (select 1) one
      left join public.scan_trigger t on t.id = 1
      left join net._http_response r on r.id = t.last_request_id;
end $$;

do $$ begin
  perform cron.unschedule('seekers-rest-hourly-scan') where exists (select 1 from cron.job where jobname = 'seekers-rest-hourly-scan');
end $$;
