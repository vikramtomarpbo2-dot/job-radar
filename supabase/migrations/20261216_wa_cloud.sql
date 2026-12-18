-- Official WhatsApp (Meta WhatsApp Cloud API) for job alerts and WhatsApp commands.
-- The scanner and the app keep queueing messages in wa_outbox; the `whatsapp` edge function sends them from your
-- WhatsApp Business number and receives your replies (webhook). When it's switched on, the phone/Render bots stop
-- taking messages. The access token and app secret live in Vault, never in a table.

create table if not exists public.wa_cloud (
  id               int primary key default 1 check (id = 1),
  enabled          boolean not null default false,
  phone_number_id  text,
  waba_id          text,
  to_phone         text,                 -- your WhatsApp number: digits with country code (91...)
  verify_token     text not null default replace(gen_random_uuid()::text, '-', ''),
  template         text,                 -- approved template that reopens the 24-hour window
  template_lang    text not null default 'en',
  template_status  text,
  last_inbound     timestamptz,          -- your last message to the business number (opens 24 hours of free replies)
  last_template_at timestamptz,
  last_sent        timestamptz,
  last_error       text,
  last_error_at    timestamptz,
  webhook_seen     timestamptz,
  updated_at       timestamptz not null default now()
);
insert into public.wa_cloud (id) values (1) on conflict do nothing;
alter table public.wa_cloud enable row level security;
drop policy if exists owner_read on public.wa_cloud;
create policy owner_read on public.wa_cloud for select to authenticated using ((select is_owner()));

-- ---------------------------------------------------------------- secrets in Vault
create or replace function public._wa_secret(p_name text)
returns text language sql stable security definer set search_path = public, vault as $$
  select decrypted_secret from vault.decrypted_secrets where name = p_name limit 1
$$;
revoke all on function public._wa_secret(text) from public, anon, authenticated;

create or replace function public._wa_secret_set(p_name text, p_value text)
returns void language plpgsql security definer set search_path = public, vault as $$
declare sid uuid;
begin
  select id into sid from vault.secrets where name = p_name;
  if sid is null then
    perform vault.create_secret(p_value, p_name);
  else
    perform vault.update_secret(sid, p_value);
  end if;
end $$;
revoke all on function public._wa_secret_set(text, text) from public, anon, authenticated;

-- key the database uses to wake the edge function (made once)
do $$ begin
  if public._wa_secret('wa_cloud_cron_key') is null then
    perform public._wa_secret_set('wa_cloud_cron_key', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''));
  end if;
end $$;

-- ---------------------------------------------------------------- Settings (owner only)
create or replace function public.wa_cloud_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (select public.is_owner()) then raise exception 'not allowed' using errcode = '42501'; end if;
  return (select to_jsonb(c) from public.wa_cloud c where c.id = 1)
    || jsonb_build_object(
         'has_token', public._wa_secret('wa_cloud_token') is not null,
         'has_secret', public._wa_secret('wa_cloud_app_secret') is not null,
         'pending', (select count(*) from public.wa_outbox o where o.sent_at is null and o.attempts < 5
                       and o.created_at > now() - interval '36 hours'));
end $$;
revoke all on function public.wa_cloud_status() from public, anon;
grant execute on function public.wa_cloud_status() to authenticated;

create or replace function public.wa_cloud_save(p_phone_number_id text, p_waba_id text, p_to text,
                                                p_token text default null, p_app_secret text default null,
                                                p_enabled boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  digits text := regexp_replace(coalesce(p_to, ''), '\D', '', 'g');
  was    boolean;
begin
  if not (select public.is_owner()) then raise exception 'not allowed' using errcode = '42501'; end if;
  if length(digits) = 10 then digits := '91' || digits; end if;  -- Indian number typed without +91
  select c.enabled into was from public.wa_cloud c where c.id = 1;
  if coalesce(p_enabled, true) and not coalesce(was, false) then  -- first switch-on: don't flood you with stale alerts
    update public.wa_outbox o set attempts = 5, error = 'skipped: over 6 hours old when the WhatsApp API was switched on'
     where o.sent_at is null and o.attempts < 5 and o.created_at < now() - interval '6 hours';
  end if;
  update public.wa_cloud c set
    phone_number_id = nullif(regexp_replace(coalesce(p_phone_number_id, ''), '\D', '', 'g'), ''),
    waba_id = nullif(regexp_replace(coalesce(p_waba_id, ''), '\D', '', 'g'), ''),
    to_phone = nullif(digits, ''),
    enabled = coalesce(p_enabled, true),
    template = case when c.waba_id is distinct from nullif(regexp_replace(coalesce(p_waba_id, ''), '\D', '', 'g'), '')
                    then null else c.template end,
    template_status = case when c.waba_id is distinct from nullif(regexp_replace(coalesce(p_waba_id, ''), '\D', '', 'g'), '')
                           then null else c.template_status end,
    last_error = null, last_error_at = null, updated_at = now()
  where c.id = 1;
  if nullif(trim(coalesce(p_token, '')), '') is not null then
    perform public._wa_secret_set('wa_cloud_token', trim(p_token));
  end if;
  if nullif(trim(coalesce(p_app_secret, '')), '') is not null then
    perform public._wa_secret_set('wa_cloud_app_secret', trim(p_app_secret));
  end if;
  return public.wa_cloud_status();
end $$;
revoke all on function public.wa_cloud_save(text, text, text, text, text, boolean) from public, anon;
grant execute on function public.wa_cloud_save(text, text, text, text, text, boolean) to authenticated;

-- ---------------------------------------------------------------- edge function only (service role)
create or replace function public.wa_cloud_config()
returns jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(c) || jsonb_build_object('token', public._wa_secret('wa_cloud_token'),
                                           'app_secret', public._wa_secret('wa_cloud_app_secret'),
                                           'cron_key', public._wa_secret('wa_cloud_cron_key'),
                                           'pending', (select count(*) from public.wa_outbox o where o.sent_at is null
                                                         and o.attempts < 5 and o.created_at > now() - interval '36 hours'))
    from public.wa_cloud c where c.id = 1
$$;
revoke all on function public.wa_cloud_config() from public, anon, authenticated;
grant execute on function public.wa_cloud_config() to service_role;

create or replace function public.wa_cloud_claim(p_limit int default 10)
returns table (id bigint, body text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query
    with c as (
      select o.id from public.wa_outbox o
       where o.sent_at is null and o.attempts < 5 and o.created_at > now() - interval '36 hours'
         and (o.claimed_at is null or o.claimed_at < now() - interval '3 minutes')
       order by o.id limit greatest(1, least(p_limit, 25))
       for update skip locked),
    u as (
      update public.wa_outbox o set claimed_at = now(), claimed_by = 'cloud'
        from c where o.id = c.id
      returning o.id, o.body)
    select u.id, u.body from u order by u.id;
end $$;
revoke all on function public.wa_cloud_claim(int) from public, anon, authenticated;
grant execute on function public.wa_cloud_claim(int) to service_role;

-- p_release: put it back in the queue untouched (24-hour window closed), instead of counting a failed try
create or replace function public.wa_cloud_done(p_id bigint, p_error text default null, p_release boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_release then
    update public.wa_outbox o set claimed_at = null, claimed_by = null where o.id = p_id and o.sent_at is null;
    return;
  end if;
  update public.wa_outbox o
     set attempts   = o.attempts + 1,
         sent_at    = case when p_error is null then now() else o.sent_at end,
         claimed_at = case when p_error is null then o.claimed_at end,
         error      = left(p_error, 300)
   where o.id = p_id and o.sent_at is null;
end $$;
revoke all on function public.wa_cloud_done(bigint, text, boolean) from public, anon, authenticated;
grant execute on function public.wa_cloud_done(bigint, text, boolean) to service_role;

-- ---------------------------------------------------------------- commands without a bot key
-- Same command handler for both paths: the bots call wa_command(key, ...), the webhook calls _wa_command_core(...).
do $$
declare d text;
begin
  if to_regprocedure('public._wa_command_core(text,text)') is null then
    d := pg_get_functiondef('public.wa_command(text,text,text)'::regprocedure);
    d := replace(d, 'public.wa_command(p_key text, p_text text, p_msg_id text DEFAULT NULL::text)',
                    'public._wa_command_core(p_text text, p_msg_id text DEFAULT NULL::text)');
    d := regexp_replace(d, 'if not exists \(select 1 from public\.wa_bot b.*?end if;', '');  -- drop the key check
    execute d;
  end if;
end $$;
revoke all on function public._wa_command_core(text, text) from public, anon, authenticated;
grant execute on function public._wa_command_core(text, text) to service_role;

create or replace function public.wa_command(p_key text, p_text text, p_msg_id text default null)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.wa_bot b where b.id = 1 and b.key_hash is not null
                   and b.key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')) then
    raise exception 'invalid bot key' using errcode = '28000';
  end if;
  return public._wa_command_core(p_text, p_msg_id);
end $$;
revoke all on function public.wa_command(text, text, text) from public;
grant execute on function public.wa_command(text, text, text) to anon, authenticated, service_role;

-- the phone/Render bots stop taking messages while the official API is on (no double sends)
do $$
declare d text;
begin
  d := pg_get_functiondef('public.wa_pull(text,text,text,text,text)'::regprocedure);
  if position('wa_cloud' in d) = 0 then
    d := replace(d, 'if coalesce(p_state, ''connected'') <> ''connected'' then',
                    'if coalesce(p_state, ''connected'') <> ''connected''
     or exists (select 1 from public.wa_cloud c where c.id = 1 and c.enabled) then');
    execute d;
  end if;
end $$;

-- ---------------------------------------------------------------- wake the sender
create or replace function public._wa_cloud_kick()
returns void language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://tlqfqhfvmphunrtdldfe.supabase.co/functions/v1/whatsapp',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', public._wa_secret('wa_cloud_cron_key')),
    body := '{"action":"flush"}'::jsonb,
    timeout_milliseconds := 25000);
end $$;
revoke all on function public._wa_cloud_kick() from public, anon, authenticated;

-- new message queued → send now
create or replace function public._wa_outbox_kick()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.wa_cloud c where c.id = 1 and c.enabled)
     and exists (select 1 from new_rows n where n.sent_at is null) then
    perform public._wa_cloud_kick();
  end if;
  return null;
end $$;
drop trigger if exists wa_outbox_kick on public.wa_outbox;
create trigger wa_outbox_kick after insert on public.wa_outbox
  referencing new table as new_rows for each statement execute function public._wa_outbox_kick();

-- retries: every 2 minutes while anything is waiting
do $$ begin
  perform cron.unschedule('seekers-rest-wa-cloud') where exists (select 1 from cron.job where jobname = 'seekers-rest-wa-cloud');
  perform cron.schedule('seekers-rest-wa-cloud', '*/2 * * * *', $cron$
    select public._wa_cloud_kick()
     where exists (select 1 from public.wa_cloud c where c.id = 1 and c.enabled)
       and exists (select 1 from public.wa_outbox o where o.sent_at is null and o.attempts < 5
                     and o.created_at > now() - interval '36 hours'
                     and (o.claimed_at is null or o.claimed_at < now() - interval '3 minutes'))
  $cron$);
end $$;
