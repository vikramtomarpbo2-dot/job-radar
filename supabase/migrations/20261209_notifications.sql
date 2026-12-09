-- Notification centre: scanner and app write here, the bell and /notifications read it.
create table if not exists public.notifications (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  category   text not null default 'system' check (category in ('jobs','applications','interviews','assistant','system')),
  kind       text not null default 'info',     -- new_jobs, daily_picks, auto_sent, draft_ready, send_failed, follow_up, interview, reply, contact_found, usage_low, source_error, resume_tip ...
  priority   text not null default 'normal' check (priority in ('low','normal','high')),
  title      text not null,
  body       text,
  href       text,
  read_at    timestamptz
);
create index if not exists notifications_created on public.notifications (created_at desc);
create index if not exists notifications_unread on public.notifications (created_at desc) where read_at is null;
alter table public.notifications enable row level security;
create policy owner_all on public.notifications for all to authenticated
  using ((select is_owner())) with check ((select is_owner()));

-- live updates in the app
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- preferences: categories, sound, vibration, browser alerts, minimum priority that pops up
alter table public.settings add column if not exists notify_prefs jsonb not null default
  '{"categories":{"jobs":true,"applications":true,"interviews":true,"assistant":true,"system":true},"sound":true,"vibrate":true,"browser":false,"min_priority":"normal"}'::jsonb;

-- "recently viewed" on the homepage
alter table public.jobs add column if not exists viewed_at timestamptz;
create index if not exists jobs_viewed_at on public.jobs (viewed_at desc) where viewed_at is not null;

-- recruiter replies found in Gmail (radar/replies.py)
alter table public.outbox add column if not exists replied_at timestamptz;
alter table public.outbox add column if not exists reply_subject text;
