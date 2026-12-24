-- Seeker's Rest schema on the Amplify Gen 3 backend (managed Postgres), moved from Supabase.
-- One owner: rows are visible to signed-in users whose email is in allowed_users (private.is_owner()).
-- Server code (the website's API routes, the scanner) calls as service_role, which bypasses RLS.
-- Secrets that used to live in Supabase Vault live in app_secrets, which only service_role can read.

create schema if not exists private;

-- ---------------------------------------------------------------- tables
create table public.allowed_users (
  email text not null,
  constraint allowed_users_pkey primary key (email)
);

create table public.app_secrets (
  name       text not null,
  value      text not null,
  updated_at timestamptz not null default now(),
  constraint app_secrets_pkey primary key (name)
);

create table public.api_usage (
  day date not null,
  source text not null,
  calls integer default 0 not null,
  results integer default 0 not null,
  errors integer default 0 not null,
  amount numeric default 0 not null,
  quota_remaining numeric,
  quota_limit numeric,
  quota_unit text,
  note text,
  updated_at timestamptz default now() not null,
  constraint api_usage_pkey primary key (day, source)
);

create table public.jobs (
  id uuid default gen_random_uuid() not null,
  key text not null,
  title text not null,
  company text default ''::text not null,
  location text default ''::text not null,
  country text default ''::text not null,
  url text default ''::text not null,
  source text default ''::text not null,
  origin text default ''::text not null,
  description text default ''::text not null,
  posted date,
  salary text default ''::text not null,
  emails text[] default '{}'::text[] not null,
  phones text[] default '{}'::text[] not null,
  flags text[] default '{}'::text[] not null,
  keyword_score integer default 0 not null,
  ai_score integer,
  ai_reason text,
  ai_summary text,
  matched_skills text[] default '{}'::text[] not null,
  missing_skills text[] default '{}'::text[] not null,
  nationality_restricted boolean default false not null,
  min_experience integer,
  status text default 'new'::text not null,
  notes text default ''::text not null,
  applied_at timestamptz,
  status_updated_at timestamptz,
  found_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  ai_salary text,
  interview_at timestamptz,
  interview_note text default ''::text not null,
  reminded_at timestamptz,
  viewed_at timestamptz,
  constraint jobs_pkey primary key (id),
  constraint jobs_key_key unique (key),
  constraint jobs_ai_score_check check (ai_score >= 0 and ai_score <= 100),
  constraint jobs_status_check check (status = any (array['new', 'saved', 'applied', 'interview', 'offer', 'rejected', 'hidden']))
);
create index jobs_ai_score_idx on public.jobs (ai_score desc nulls last);
create index jobs_found_at_idx on public.jobs (found_at desc);
create index jobs_status_idx on public.jobs (status);
create index jobs_viewed_at on public.jobs (viewed_at desc) where viewed_at is not null;
create index jobs_interview_at on public.jobs (interview_at) where interview_at is not null;

create table public.apply_kits (
  job_id uuid not null references public.jobs(id) on delete cascade,
  cover_letter text,
  email_subject text,
  email_body text,
  cv_bullets text[] default '{}'::text[] not null,
  interview_questions jsonb default '[]'::jsonb not null,
  company_brief text,
  created_at timestamptz default now() not null,
  tailored_cv jsonb,
  outreach jsonb,
  form_answers jsonb,
  followup jsonb,
  constraint apply_kits_pkey primary key (job_id)
);

create table public.apply_requests (
  job_id uuid not null references public.jobs(id) on delete cascade,
  created_at timestamptz default now() not null,
  source text default 'whatsapp'::text not null,
  done_at timestamptz,
  note text,
  constraint apply_requests_pkey primary key (job_id)
);

create table public.outbox (
  job_id uuid not null references public.jobs(id) on delete cascade,
  to_email text not null,
  subject text not null,
  body text not null,
  state text default 'draft'::text not null,
  mode text default 'review'::text not null,
  error text,
  attempts integer default 0 not null,
  created_at timestamptz default now() not null,
  approved_at timestamptz,
  sent_at timestamptz,
  replied_at timestamptz,
  reply_subject text,
  message_id text,
  followup_at timestamptz,
  constraint outbox_pkey primary key (job_id),
  constraint outbox_mode_check check (mode = any (array['review', 'auto', 'manual'])),
  constraint outbox_state_check check (state = any (array['draft', 'approved', 'sent', 'failed', 'skipped']))
);
create index outbox_state_idx on public.outbox (state);

create table public.autofill_tokens (
  hash text not null,
  label text default 'browser'::text not null,
  cv_url text,
  cv_name text,
  created_at timestamptz default now() not null,
  last_used timestamptz,
  constraint autofill_tokens_pkey primary key (hash)
);

create table public.contacts (
  company_key text not null,
  company text not null,
  domain text,
  email text,
  name text,
  "position" text,
  confidence integer,
  source text default 'hunter'::text not null,
  checked_at timestamptz default now() not null,
  constraint contacts_pkey primary key (company_key)
);
create index contacts_checked_at on public.contacts (checked_at);

create table public.email_blocklist (
  email text not null,
  reason text,
  source text default 'bounce'::text,
  created_at timestamptz default now() not null,
  constraint email_blocklist_pkey primary key (email)
);

create table public.insights (
  id integer default 1 not null,
  skill_plan jsonb,
  updated_at timestamptz default now() not null,
  constraint insights_pkey primary key (id),
  constraint insights_id_check check (id = 1)
);

create table public.notifications (
  id uuid default gen_random_uuid() not null,
  created_at timestamptz default now() not null,
  category text default 'system'::text not null,
  kind text default 'info'::text not null,
  priority text default 'normal'::text not null,
  title text not null,
  body text,
  href text,
  read_at timestamptz,
  constraint notifications_pkey primary key (id),
  constraint notifications_category_check check (category = any (array['jobs', 'applications', 'interviews', 'assistant', 'system'])),
  constraint notifications_priority_check check (priority = any (array['low', 'normal', 'high']))
);
create index notifications_created on public.notifications (created_at desc);
create index notifications_unread on public.notifications (created_at desc) where read_at is null;

create table public.profile (
  id integer default 1 not null,
  full_name text,
  headline text,
  email text,
  phone text,
  location text,
  linkedin text,
  summary text,
  skills text[] default '{}'::text[] not null,
  experience_years numeric,
  cv_text text,
  cv_path text,
  cv_file_name text,
  updated_at timestamptz default now() not null,
  autofill jsonb default '{}'::jsonb not null,
  constraint profile_pkey primary key (id),
  constraint profile_id_check check (id = 1)
);

create table public.push_keys (
  id integer default 1 not null,
  public_key text not null,
  created_at timestamptz default now() not null,
  constraint push_keys_pkey primary key (id),
  constraint push_keys_id_check check (id = 1)
);

create table public.push_subscriptions (
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz default now() not null,
  last_ok timestamptz,
  failures integer default 0 not null,
  constraint push_subscriptions_pkey primary key (endpoint)
);

create table public.runs (
  id bigint generated by default as identity not null,
  started_at timestamptz default now() not null,
  fetched integer default 0 not null,
  matched integer default 0 not null,
  new_jobs integer default 0 not null,
  scored integer default 0 not null,
  by_source jsonb default '{}'::jsonb not null,
  errors text[] default '{}'::text[] not null,
  constraint runs_pkey primary key (id)
);
create index runs_started_at on public.runs (started_at desc);

create table public.scan_trigger (
  id integer default 1 not null,
  token_set_at timestamptz,
  last_request_id bigint,
  last_fired_at timestamptz,
  last_scan text,
  last_result jsonb,
  constraint scan_trigger_pkey primary key (id),
  constraint scan_trigger_id_check check (id = 1)
);

create table public.settings (
  id integer default 1 not null,
  config jsonb default '{}'::jsonb not null,
  apply_mode text default 'approve'::text not null,
  min_alert_score integer default 0 not null,
  updated_at timestamptz default now() not null,
  bell_seen_at timestamptz default now() not null,
  mail_ok boolean,
  mail_checked_at timestamptz,
  mail_error text,
  notify_prefs jsonb default '{"sound": true, "browser": false, "vibrate": true, "categories": {"jobs": true, "system": true, "assistant": true, "interviews": true, "applications": true}, "min_priority": "normal"}'::jsonb not null,
  constraint settings_pkey primary key (id),
  constraint settings_apply_mode_check check (apply_mode = any (array['approve', 'auto_score', 'full_auto'])),
  constraint settings_id_check check (id = 1)
);

create table public.short_links (
  code text not null,
  url text not null,
  created_at timestamptz default now() not null,
  constraint short_links_pkey primary key (code)
);

create table public.wa_bot (
  id integer default 1 not null,
  key_hash text,
  key_created_at timestamptz,
  last_seen timestamptz,
  state text,
  detail text,
  version text,
  bots jsonb default '{}'::jsonb not null,
  ping_url text,
  constraint wa_bot_pkey primary key (id),
  constraint wa_bot_id_check check (id = 1)
);

create table public.wa_cloud (
  id integer default 1 not null,
  enabled boolean default false not null,
  phone_number_id text,
  waba_id text,
  to_phone text,
  verify_token text default replace(gen_random_uuid()::text, '-', '') not null,
  template text,
  template_lang text default 'en'::text not null,
  template_status text,
  last_inbound timestamptz,
  last_template_at timestamptz,
  last_sent timestamptz,
  last_error text,
  last_error_at timestamptz,
  webhook_seen timestamptz,
  updated_at timestamptz default now() not null,
  constraint wa_cloud_pkey primary key (id),
  constraint wa_cloud_id_check check (id = 1)
);

create table public.wa_commands (
  id bigint generated by default as identity not null,
  created_at timestamptz default now() not null,
  body text,
  reply text,
  msg_id text,
  constraint wa_commands_pkey primary key (id)
);
create unique index wa_commands_msg on public.wa_commands (msg_id) where msg_id is not null;

create table public.wa_outbox (
  id bigint generated by default as identity not null,
  created_at timestamptz default now() not null,
  body text not null,
  kind text default 'digest'::text not null,
  sent_at timestamptz,
  attempts integer default 0 not null,
  error text,
  refs jsonb,
  claimed_at timestamptz,
  claimed_by text,
  constraint wa_outbox_pkey primary key (id),
  constraint wa_outbox_body_check check (length(body) <= 4000)
);
create index wa_outbox_pending on public.wa_outbox (id) where sent_at is null;

create table public.watchlist (
  id uuid default gen_random_uuid() not null,
  company text not null,
  ats text not null,
  slug text not null,
  created_at timestamptz default now() not null,
  last_checked timestamptz,
  last_count integer,
  last_error text,
  constraint watchlist_pkey primary key (id),
  constraint watchlist_ats_check check (ats = any (array['greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters']))
);

create table public.web_seen (
  url text not null,
  kind text default 'programme'::text not null,
  title text,
  first_seen timestamptz default now() not null,
  constraint web_seen_pkey primary key (url)
);

-- ---------------------------------------------------------------- the owner
create or replace function private.is_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.allowed_users a
     where a.email = lower(coalesce(auth.email(), ''))
  );
$$;
revoke all on function private.is_owner() from public;
grant usage on schema private to authenticated;
grant execute on function private.is_owner() to authenticated;

-- ---------------------------------------------------------------- row level security
do $$
declare
  t text;
  owner_all  text[] := array['apply_kits', 'apply_requests', 'autofill_tokens', 'contacts', 'insights', 'jobs', 'notifications',
                             'outbox', 'profile', 'push_subscriptions', 'settings', 'wa_bot', 'wa_outbox', 'watchlist'];
  owner_read text[] := array['api_usage', 'push_keys', 'runs', 'scan_trigger', 'short_links', 'wa_cloud', 'wa_commands', 'web_seen'];
  service_only text[] := array['allowed_users', 'app_secrets', 'email_blocklist'];
begin
  foreach t in array owner_all || owner_read || service_only loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  foreach t in array owner_all loop
    execute format('create policy owner_select on public.%I for select to authenticated using ((select private.is_owner()))', t);
    execute format('create policy owner_insert on public.%I for insert to authenticated with check ((select private.is_owner()))', t);
    execute format('create policy owner_update on public.%I for update to authenticated using ((select private.is_owner())) with check ((select private.is_owner()))', t);
    execute format('create policy owner_delete on public.%I for delete to authenticated using ((select private.is_owner()))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
  foreach t in array owner_read loop
    execute format('create policy owner_select on public.%I for select to authenticated using ((select private.is_owner()))', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- triggers
create or replace function public.jobs_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.status is distinct from old.status then
    new.status_updated_at := now();
    if new.status = 'applied' and new.applied_at is null then
      new.applied_at := now();
    end if;
  end if;
  return new;
end $$;
create trigger jobs_touch before update on public.jobs for each row execute function public.jobs_touch();

-- ---------------------------------------------------------------- dashboard numbers (run as the caller)
create or replace function public.dashboard_stats()
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'total', (select count(*) from public.jobs where status <> 'hidden'),
    'new_today', (select count(*) from public.jobs where found_at >= date_trunc('day', now())),
    'strong', (select count(*) from public.jobs where ai_score >= 75 and status <> 'hidden'),
    'avg_score', (select round(avg(ai_score)) from public.jobs where ai_score is not null),
    'status', (select coalesce(jsonb_object_agg(st, n), '{}'::jsonb) from
                (select status as st, count(*) as n from public.jobs group by status) s),
    'by_day', (select coalesce(jsonb_agg(jsonb_build_object('day', g.d::date, 'n', coalesce(j.n, 0)) order by g.d), '[]'::jsonb)
               from generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') as g(d)
               left join (select date_trunc('day', found_at) as dd, count(*) as n from public.jobs group by 1) j on j.dd = g.d),
    'by_source', (select coalesce(jsonb_agg(jsonb_build_object('name', s.nm, 'n', s.n) order by s.n desc), '[]'::jsonb) from
                (select coalesce(nullif(source, ''), 'Other') as nm, count(*) as n from public.jobs
                 where status <> 'hidden' group by 1 order by 2 desc limit 6) s),
    'by_country', (select coalesce(jsonb_agg(jsonb_build_object('name', c.nm, 'n', c.n) order by c.n desc), '[]'::jsonb) from
                (select coalesce(nullif(country, ''), 'Other') as nm, count(*) as n from public.jobs
                 where status <> 'hidden' group by 1 order by 2 desc limit 6) c),
    'score_bands', (select jsonb_build_object(
                'high', count(*) filter (where ai_score >= 75),
                'mid', count(*) filter (where ai_score between 50 and 74),
                'low', count(*) filter (where ai_score < 50),
                'unscored', count(*) filter (where ai_score is null))
              from public.jobs where status <> 'hidden'),
    'last_run', (select to_jsonb(r) from (select * from public.runs order by started_at desc limit 1) r)
  );
$$;

create or replace function public.analytics_stats()
returns jsonb language sql stable set search_path = '' as $$
  with j as (select * from public.jobs where status <> 'hidden' or applied_at is not null),
  applied as (select * from j where applied_at is not null or status in ('applied', 'interview', 'offer', 'rejected'))
  select jsonb_build_object(
    'funnel', jsonb_build_object(
      'found', (select count(*) from j),
      'shortlisted', (select count(*) from j where status in ('saved', 'applied', 'interview', 'offer', 'rejected')),
      'applied', (select count(*) from applied),
      'interview', (select count(*) from j where status in ('interview', 'offer')),
      'offer', (select count(*) from j where status = 'offer')),
    'by_source', (select coalesce(jsonb_agg(x order by x.found desc), '[]'::jsonb) from (
      select coalesce(nullif(source, ''), 'Other') as name, count(*) as found,
             count(*) filter (where applied_at is not null or status in ('applied', 'interview', 'offer', 'rejected')) as applied,
             count(*) filter (where status in ('interview', 'offer')) as interviews,
             round(avg(ai_score)) as avg_score
      from j group by 1 order by 2 desc limit 8) x),
    'by_country', (select coalesce(jsonb_agg(x order by x.found desc), '[]'::jsonb) from (
      select coalesce(nullif(country, ''), 'Other') as name, count(*) as found,
             count(*) filter (where applied_at is not null or status in ('applied', 'interview', 'offer', 'rejected')) as applied,
             count(*) filter (where status in ('interview', 'offer')) as interviews,
             round(avg(ai_score)) as avg_score
      from j group by 1 order by 2 desc limit 8) x),
    'weekly', (select coalesce(jsonb_agg(jsonb_build_object('week', w.wk::date, 'found', coalesce(f.n, 0), 'applied', coalesce(a.n, 0)) order by w.wk), '[]'::jsonb)
      from generate_series(date_trunc('week', now()) - interval '7 weeks', date_trunc('week', now()), interval '1 week') as w(wk)
      left join (select date_trunc('week', found_at) as wk, count(*) as n from j group by 1) f on f.wk = w.wk
      left join (select date_trunc('week', applied_at) as wk, count(*) as n from j where applied_at is not null group by 1) a on a.wk = w.wk),
    'avg_score_all', (select round(avg(ai_score)) from j),
    'avg_score_applied', (select round(avg(ai_score)) from applied),
    'days_to_interview', (select round(avg(extract(epoch from (status_updated_at - applied_at)) / 86400)::numeric, 1)
      from j where status in ('interview', 'offer') and applied_at is not null and status_updated_at is not null),
    'upcoming_interviews', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'company', company, 'at', interview_at) order by interview_at), '[]'::jsonb)
      from public.jobs where interview_at > now() - interval '2 hours')
  );
$$;

-- ---------------------------------------------------------------- server-only functions (service_role)
create or replace function public.bump_usage(p_rows jsonb)
returns void language sql set search_path = '' as $$
  insert into public.api_usage as u (day, source, calls, results, errors, amount, quota_remaining, quota_limit, quota_unit, note, updated_at)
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

create or replace function public.cleanup_jobs(p_slim_days integer default 14, p_delete_days integer default 120)
returns jsonb language plpgsql set search_path = '' as $$
declare slimmed int; deleted int;
begin
  update public.jobs set description = left(description, 300)
   where found_at < now() - make_interval(days => p_slim_days)
     and status in ('new', 'hidden') and coalesce(ai_score, 0) < 50 and length(description) > 300;
  get diagnostics slimmed = row_count;
  delete from public.jobs j
   where found_at < now() - make_interval(days => p_delete_days)
     and status in ('new', 'hidden') and coalesce(ai_score, 0) < 50
     and not exists (select 1 from public.outbox o where o.job_id = j.id)
     and not exists (select 1 from public.apply_kits k where k.job_id = j.id);
  get diagnostics deleted = row_count;
  return jsonb_build_object('slimmed', slimmed, 'deleted', deleted,
                            'db_mb', round(pg_database_size(current_database()) / 1048576.0, 1));
end $$;

-- web push key pair: public half in push_keys, private half in app_secrets
create or replace function public.push_private_key()
returns text language sql stable set search_path = '' as $$
  select value from public.app_secrets where name = 'vapid_private'
$$;

create or replace function public.push_keys_init(p_public text, p_private text)
returns text language plpgsql set search_path = '' as $$
declare pub text;
begin
  select public_key into pub from public.push_keys where id = 1;
  if pub is not null then return pub; end if;
  insert into public.app_secrets (name, value) values ('vapid_private', p_private) on conflict (name) do nothing;
  insert into public.push_keys (id, public_key) values (1, p_public);
  return p_public;
end $$;

-- Telegram buttons: the scanner registers the bot; the website's webhook checks the secret
create or replace function public.register_telegram(p_token text, p_chat text)
returns text language plpgsql set search_path = '' as $$
declare secret text;
begin
  insert into public.app_secrets (name, value) values ('telegram_token', p_token), ('telegram_chat', p_chat)
    on conflict (name) do update set value = excluded.value, updated_at = now();
  insert into public.app_secrets (name, value)
    values ('telegram_webhook_secret', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
    on conflict (name) do nothing;
  select value into secret from public.app_secrets where name = 'telegram_webhook_secret';
  return secret;
end $$;

create or replace function public.telegram_action(p_secret text, p_chat text, p_job uuid, p_action text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_secret text := (select value from public.app_secrets where name = 'telegram_webhook_secret');
  v_chat   text := (select value from public.app_secrets where name = 'telegram_chat');
  v_title  text;
begin
  if v_secret is null or p_secret is distinct from v_secret or p_chat is distinct from v_chat then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_action not in ('new', 'saved', 'applied', 'hidden') then
    raise exception 'bad action';
  end if;
  update public.jobs set status = p_action where id = p_job returning title into v_title;
  return jsonb_build_object('bot_token', (select value from public.app_secrets where name = 'telegram_token'), 'title', v_title);
end $$;

create or replace function public.telegram_outbox(p_secret text, p_chat text, p_job uuid, p_action text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_secret text := (select value from public.app_secrets where name = 'telegram_webhook_secret');
  v_chat   text := (select value from public.app_secrets where name = 'telegram_chat');
  v_title  text;
  v_state  text;
begin
  if v_secret is null or p_secret is distinct from v_secret or p_chat is distinct from v_chat then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_action not in ('approve', 'skip', 'draft') then
    raise exception 'bad action';
  end if;
  update public.outbox o
     set state = case p_action when 'approve' then 'approved' when 'skip' then 'skipped' else 'draft' end,
         approved_at = case when p_action = 'approve' then now() else null end
   where o.job_id = p_job and o.state in ('draft', 'approved', 'skipped')
  returning o.state into v_state;
  select title into v_title from public.jobs where id = p_job;
  return jsonb_build_object('bot_token', (select value from public.app_secrets where name = 'telegram_token'), 'title', v_title, 'state', v_state);
end $$;

-- short links in WhatsApp/Telegram messages: /s/<code>
create or replace function public.short_url(p_code text)
returns text language sql stable set search_path = '' as $$
  select url from public.short_links where code = p_code
$$;

-- browser extension / phone bookmark: the key is checked here, the website calls as service_role
create or replace function public.autofill_data(p_token text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  h text := encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  t record;
  p record;
begin
  select * into t from public.autofill_tokens where hash = h;
  if not found then raise exception 'invalid autofill key' using errcode = '28000'; end if;
  update public.autofill_tokens set last_used = now() where hash = h;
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
  if not exists (select 1 from public.autofill_tokens where hash = h) then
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

-- who may run what: app pages run the dashboard numbers; everything else is server-only
do $$
declare f text;
begin
  foreach f in array array['public.jobs_touch()', 'public.dashboard_stats()', 'public.analytics_stats()', 'public.bump_usage(jsonb)',
                           'public.cleanup_jobs(integer, integer)', 'public.push_private_key()', 'public.push_keys_init(text, text)',
                           'public.register_telegram(text, text)', 'public.telegram_action(text, text, uuid, text)',
                           'public.telegram_outbox(text, text, uuid, text)',
                           'public.short_url(text)', 'public.autofill_data(text)', 'public.autofill_mark_applied(text, text, text, text)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  grant execute on function public.dashboard_stats() to authenticated;
  grant execute on function public.analytics_stats() to authenticated;
end $$;

grant usage, select on all sequences in schema public to service_role;
