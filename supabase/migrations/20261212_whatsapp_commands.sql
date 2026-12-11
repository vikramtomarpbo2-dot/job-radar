-- Phase 1 automation: follow-up emails, WhatsApp replies as commands ("apply 2", "skip 3", "more", "pause"...).

-- follow-ups: the first email's Message-ID threads the follow-up under it
alter table public.outbox add column if not exists message_id text;
alter table public.outbox add column if not exists followup_at timestamptz;

-- which jobs a WhatsApp alert listed, in order, so "apply 2" knows what #2 was
alter table public.wa_outbox add column if not exists refs jsonb;

-- jobs you asked to apply to from WhatsApp; the next scan drafts and sends them
create table if not exists public.apply_requests (
  job_id     uuid primary key references public.jobs (id) on delete cascade,
  created_at timestamptz not null default now(),
  source     text not null default 'whatsapp',
  done_at    timestamptz,
  note       text
);
alter table public.apply_requests enable row level security;
create policy owner_all on public.apply_requests for all to authenticated
  using ((select is_owner())) with check ((select is_owner()));

create table if not exists public.wa_commands (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  body       text,
  reply      text
);
alter table public.wa_commands enable row level security;
create policy owner_read on public.wa_commands for select to authenticated using ((select is_owner()));

create or replace function public.wa_job_card(p_n int, p_id uuid, p_app text)
returns text language sql stable set search_path = public as $$
  select (array['1️⃣','2️⃣','3️⃣','4️⃣','5️⃣','6️⃣','7️⃣','8️⃣'])[p_n] || ' *' || left(regexp_replace(j.title, '[*_~`]', '', 'g'), 70) || '*  '
         || case when j.ai_score is null then '⏳ scoring'
                 when j.ai_score >= 80 then '🟢 ' || j.ai_score || '%'
                 when j.ai_score >= 60 then '🟡 ' || j.ai_score || '%' else '🟠 ' || j.ai_score || '%' end
         || E'\n🏢 ' || left(coalesce(nullif(j.company, ''), '—'), 40) || ' · 📍 ' || left(coalesce(nullif(j.location, ''), '—'), 40)
         || case when cardinality(j.emails) > 0 then ' · 📧 HR email' else '' end
         || E'\n🔗 ' || p_app || '/jobs/' || j.id
    from public.jobs j where j.id = p_id
$$;

-- The phone bot sends every message you write to it here and replies with the answer.
create or replace function public.wa_command(p_key text, p_text text)
returns text
language plpgsql security definer set search_path = public as $$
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
begin
  if not exists (select 1 from public.wa_bot b where b.id = 1 and b.key_hash is not null
                   and b.key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')) then
    raise exception 'invalid bot key' using errcode = '28000';
  end if;
  update public.wa_bot set last_seen = now() where id = 1;
  select o.refs into refs from public.wa_outbox o where o.refs is not null order by o.id desc limit 1;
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
             E'\n• *more* — 5 more top matches' ||
             E'\n• *status* — today''s numbers' ||
             E'\n• *pause* / *resume* — hourly alerts off / on';
  end if;

  insert into public.wa_commands (body, reply) values (left(p_text, 500), left(reply, 2000));
  return reply;
end $$;

revoke all on function public.wa_command(text, text) from public;
grant execute on function public.wa_command(text, text) to anon, authenticated, service_role;
revoke all on function public.wa_job_card(int, uuid, text) from public, anon, authenticated;
