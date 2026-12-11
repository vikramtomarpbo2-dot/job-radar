-- Web push notifications, Naukri quick-apply "done N", and safe running of two WhatsApp bots (phone + cloud server).

-- ---------------------------------------------------------------- web push
create table if not exists public.push_keys (
  id         int primary key default 1 check (id = 1),
  public_key text not null,
  created_at timestamptz not null default now()
);
alter table public.push_keys enable row level security;
create policy owner_read on public.push_keys for select to authenticated using ((select is_owner()));

create table if not exists public.push_subscriptions (
  endpoint   text primary key,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_ok    timestamptz,
  failures   int not null default 0
);
alter table public.push_subscriptions enable row level security;
create policy owner_all on public.push_subscriptions for all to authenticated
  using ((select is_owner())) with check ((select is_owner()));

-- First caller (app or scanner) stores the VAPID key pair; later callers get the existing public key back.
create or replace function public.push_keys_init(p_public text, p_private text)
returns text
language plpgsql security definer set search_path = public as $$
declare pub text;
begin
  if not (is_owner() or coalesce(auth.role(), '') = 'service_role') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select public_key into pub from public.push_keys where id = 1;
  if pub is not null then return pub; end if;
  perform vault.create_secret(p_private, 'vapid_private', 'Seeker''s Rest web push signing key');
  insert into public.push_keys (id, public_key) values (1, p_public);
  return p_public;
end $$;

create or replace function public.push_private_key()
returns text
language plpgsql security definer set search_path = public as $$
begin
  if not (is_owner() or coalesce(auth.role(), '') = 'service_role') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return (select decrypted_secret from vault.decrypted_secrets where name = 'vapid_private');
end $$;

revoke all on function public.push_keys_init(text, text) from public, anon;
revoke all on function public.push_private_key() from public, anon;
grant execute on function public.push_keys_init(text, text) to authenticated, service_role;
grant execute on function public.push_private_key() to authenticated, service_role;

-- ---------------------------------------------------------------- two bots, no double messages
alter table public.wa_outbox add column if not exists claimed_at timestamptz;
alter table public.wa_outbox add column if not exists claimed_by text;
alter table public.wa_commands add column if not exists msg_id text;
create unique index if not exists wa_commands_msg on public.wa_commands (msg_id) where msg_id is not null;
alter table public.wa_bot add column if not exists bots jsonb not null default '{}'::jsonb;  -- name -> {seen, state, version}

drop function if exists public.wa_pull(text, text, text, text);
create or replace function public.wa_pull(p_key text, p_state text default null, p_detail text default null,
                                          p_version text default null, p_bot text default null)
returns table (id bigint, body text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  update public.wa_bot b
     set last_seen = now(), state = coalesce(left(p_state, 20), b.state), detail = left(p_detail, 300),
         version = coalesce(left(p_version, 40), b.version),
         bots = b.bots || jsonb_build_object(coalesce(left(p_bot, 30), 'phone'),
                  jsonb_build_object('seen', now(), 'state', left(p_state, 20), 'version', left(p_version, 40),
                                     'detail', left(p_detail, 300)))
   where b.id = 1 and b.key_hash is not null
     and b.key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex');
  if not found then
    raise exception 'invalid bot key' using errcode = '28000';
  end if;
  if coalesce(p_state, 'connected') <> 'connected' then
    return;  -- only a linked bot takes messages
  end if;
  return query
    with c as (
      select o.id from public.wa_outbox o
       where o.sent_at is null and o.attempts < 5 and o.created_at > now() - interval '36 hours'
         and (o.claimed_at is null or o.claimed_at < now() - interval '3 minutes')
       order by o.id limit 5
       for update skip locked),
    u as (
      update public.wa_outbox o set claimed_at = now(), claimed_by = coalesce(left(p_bot, 30), 'phone')
        from c where o.id = c.id
      returning o.id, o.body)
    select u.id, u.body from u order by u.id;
end $$;
revoke all on function public.wa_pull(text, text, text, text, text) from public;
grant execute on function public.wa_pull(text, text, text, text, text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------- commands: dedupe across bots, Naukri 'done N'
drop function if exists public.wa_command(text, text);
create or replace function public.wa_command(p_key text, p_text text, p_msg_id text default null)
returns text
language plpgsql security definer set search_path = public as $$
#variable_conflict use_variable
declare
  app   text := 'https://job-finder-phi-murex.vercel.app';
  cmd   text := lower(regexp_replace(trim(coalesce(p_text, '')), '\s+', ' ', 'g'));
  refs  jsonb;
  nums  int[];
  n     int;
  jid   uuid;
  j     record;
  out   text := '';
  ids   uuid[] := '{}';
  k     int := 0;
  reply text;
  nrefs jsonb;
begin
  if not exists (select 1 from public.wa_bot b where b.id = 1 and b.key_hash is not null
                   and b.key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')) then
    raise exception 'invalid bot key' using errcode = '28000';
  end if;
  if p_msg_id is not null then  -- two bots get the same message: only the first one answers
    insert into public.wa_commands (body, msg_id) values (left(p_text, 500), left(p_msg_id, 100)) on conflict do nothing;
    if not found then return null; end if;
  end if;
  update public.wa_bot set last_seen = now() where id = 1;
  select o.refs into refs from public.wa_outbox o where o.refs is not null order by o.id desc limit 1;
  select o.refs into nrefs from public.wa_outbox o where o.refs is not null and o.kind = 'naukri' order by o.id desc limit 1;
  select array_agg(m[1]::int) into nums from regexp_matches(cmd, '(\d+)', 'g') m;

  if cmd ~ '^(apply|a)\M' then
    if nums is null then
      reply := 'Which one? Send e.g. *apply 2* (or *apply 1 3*) using the numbers in the last alert.';
    else
      foreach n in array nums loop
        jid := (refs ->> (n - 1))::uuid;
        if jid is null then out := out || E'\n❓ No job #' || n || ' in the last alert'; continue; end if;
        select id, title, company, url, emails into j from public.jobs where id = jid;
        if exists (select 1 from public.outbox where job_id = jid and state in ('sent', 'approved')) then
          out := out || E'\n✅ #' || n || ' ' || left(j.title, 50) || ': already applied';
        elsif cardinality(j.emails) > 0 then
          insert into public.apply_requests (job_id, source) values (jid, 'whatsapp')
            on conflict (job_id) do update set done_at = null, note = null, created_at = now();
          update public.jobs set status = 'saved' where id = jid and status = 'new';
          out := out || E'\n📤 #' || n || ' *' || left(j.title, 50) || '*' || coalesce(' · ' || nullif(j.company, ''), '')
                     || ': applying in the next scan (within an hour)';
        else
          update public.jobs set status = 'saved' where id = jid and status = 'new';
          out := out || E'\n📭 #' || n || ' *' || left(j.title, 50) || '*: no HR email, apply here: ' || coalesce(nullif(j.url, ''), app || '/jobs/' || jid);
        end if;
      end loop;
      reply := ltrim(out, E'\n');
    end if;

  elsif cmd ~ '^(skip|hide|s|no)\M' then
    if nums is null then reply := 'Send e.g. *skip 3* to hide job #3 from the last alert.';
    else
      foreach n in array nums loop
        jid := (refs ->> (n - 1))::uuid;
        if jid is not null then update public.jobs set status = 'hidden' where id = jid; k := k + 1; end if;
      end loop;
      reply := '🙈 Hidden ' || k || ' job' || case when k = 1 then '' else 's' end || '.';
    end if;

  elsif cmd ~ '^(done|applied|d)\M' then
    if nums is null then reply := 'Send e.g. *done 3* after applying to job #3 from the Naukri list.';
    else
      foreach n in array nums loop
        jid := (coalesce(nrefs, refs) ->> (n - 1))::uuid;
        if jid is not null then
          update public.jobs set status = 'applied', applied_at = coalesce(applied_at, now()), status_updated_at = now()
           where id = jid and status in ('new', 'saved');
          k := k + 1;
        end if;
      end loop;
      reply := '✅ Marked ' || k || ' job' || case when k = 1 then '' else 's' end || ' as applied. I''ll remind you to follow up in a week.';
    end if;

  elsif cmd ~ '^(save|later)\M' then
    foreach n in array coalesce(nums, '{}') loop
      jid := (refs ->> (n - 1))::uuid;
      if jid is not null then update public.jobs set status = 'saved' where id = jid; k := k + 1; end if;
    end loop;
    reply := case when k > 0 then '⭐ Saved ' || k || ' to your list: ' || app || '/jobs?status=saved' else 'Send e.g. *save 1*.' end;

  elsif cmd ~ '^(more|next|m)$' then
    select array_agg(x.id order by x.ai_score desc nulls last, x.found_at desc) into ids from (
      select jb.id, jb.ai_score, jb.found_at from public.jobs jb
       where jb.status = 'new' and jb.found_at > now() - interval '48 hours' and jb.ai_score is not null
         and not (to_jsonb(jb.id::text) <@ coalesce((select jsonb_agg(e) from public.wa_outbox o, jsonb_array_elements(o.refs) e
                                                      where o.refs is not null and o.created_at > now() - interval '2 days'), '[]'::jsonb))
       order by jb.ai_score desc nulls last limit 5) x;
    if ids is null then
      reply := '🎉 You''ve seen all scored new jobs from the last 2 days. More arrive every hour.';
    else
      out := '📋 *More matches* · Seeker’s Rest' || E'\n━━━━━━━━━━━━━━━';
      for k in 1 .. array_length(ids, 1) loop
        out := out || E'\n' || public.wa_job_card(k, ids[k], app) || E'\n';
      end loop;
      reply := out || E'━━━━━━━━━━━━━━━\n_Reply *apply 1* · *skip 2* · *more*_';
      insert into public.wa_outbox (body, kind, refs, sent_at, attempts)
        values (reply, 'more', to_jsonb(ids::text[]), now(), 1);
    end if;

  elsif cmd ~ '^(pause|stop|mute)$' then
    update public.settings set config = jsonb_set(config, '{whatsapp}', coalesce(config -> 'whatsapp', '{}') || '{"when":"morning"}') where id = 1;
    reply := '🔕 Paused hourly alerts. You''ll still get the 8 AM round-up and application updates. Send *resume* to turn them back on.';

  elsif cmd ~ '^(resume|start|unmute|on)$' then
    update public.settings set config = jsonb_set(config, '{whatsapp}', coalesce(config -> 'whatsapp', '{}') || '{"when":"every_scan"}') where id = 1;
    reply := '🔔 Hourly job alerts are back on.';

  elsif cmd ~ '^(status|stats)$' then
    select '📊 *Today* · Seeker’s Rest' ||
           E'\n🔎 New jobs (24 h): *' || (select count(*) from public.jobs where found_at > now() - interval '24 hours') || '*' ||
           E'\n📤 Applications sent today: *' || (select count(*) from public.outbox where state = 'sent' and sent_at > date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') || '*' ||
           E'\n⏳ Waiting to send: *' || (select count(*) from public.outbox where state = 'approved') + (select count(*) from public.apply_requests where done_at is null) || '*' ||
           E'\n📬 Replies this week: *' || (select count(*) from public.outbox where replied_at > now() - interval '7 days') || '*' ||
           E'\n🕐 Last scan: ' || coalesce((select to_char(max(started_at) at time zone 'Asia/Kolkata', 'HH12:MI AM') from public.runs), '—')
      into reply;

  else
    reply := '🤖 *Seeker’s Rest commands*' ||
             E'\n• *apply 2* — apply to job #2 from the last alert (*apply 1 3* for several)' ||
             E'\n• *skip 3* — hide job #3' ||
             E'\n• *save 1* — save job #1 for later' ||
             E'\n• *done 3* — mark Naukri job #3 as applied' ||
             E'\n• *more* — 5 more top matches' ||
             E'\n• *status* — today''s numbers' ||
             E'\n• *pause* / *resume* — hourly alerts off / on';
  end if;

  if p_msg_id is not null then
    update public.wa_commands set reply = left(reply, 2000) where msg_id = left(p_msg_id, 100);
  else
    insert into public.wa_commands (body, reply) values (left(p_text, 500), left(reply, 2000));
  end if;
  return reply;
end $$;

revoke all on function public.wa_command(text, text, text) from public;
grant execute on function public.wa_command(text, text, text) to anon, authenticated, service_role;

-- a failed send releases the claim so another bot (or the next try) can send it
create or replace function public.wa_done(p_key text, p_id bigint, p_error text default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.wa_bot b where b.id = 1 and b.key_hash is not null
                   and b.key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')) then
    raise exception 'invalid bot key' using errcode = '28000';
  end if;
  update public.wa_outbox o
     set attempts = o.attempts + 1,
         sent_at  = case when p_error is null then now() else o.sent_at end,
         claimed_at = case when p_error is null then o.claimed_at end,
         error    = left(p_error, 300)
   where o.id = p_id and o.sent_at is null;
end $$;
