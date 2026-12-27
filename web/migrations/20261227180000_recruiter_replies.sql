-- Recruiter replies: every message that answers an application, what it asks for, and the answer that went out
-- (written by the scanner, radar/replies.py; shown on the Tracker page).
create table public.replies (
  id text not null,                                        -- Message-ID of the recruiter's email
  job_id uuid not null references public.jobs(id) on delete cascade,
  from_email text not null,
  subject text default ''::text not null,
  body text default ''::text not null,
  received_at timestamptz not null,
  kind text not null,                                      -- in_person, online, details, offer, documents, money, rejected, portal...
  summary text,
  asks text[] default '{}'::text[] not null,
  open_questions text[] default '{}'::text[] not null,     -- asked, but not covered by the answer
  state text default 'noted'::text not null,
  answer text,
  answered_at timestamptz,
  answer_message_id text,
  created_at timestamptz default now() not null,
  constraint replies_pkey primary key (id),
  constraint replies_state_check check (state = any (array['noted', 'needs_you', 'answering', 'answered', 'done']))
);
create index replies_received_at on public.replies (received_at desc);
create index replies_job_id on public.replies (job_id);

alter table public.replies enable row level security;
grant all on public.replies to service_role;
grant select, update on public.replies to authenticated;
create policy owner_select on public.replies for select to authenticated using ((select private.is_owner()));
create policy owner_update on public.replies for update to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));

-- Settings, once: apply in your own fields and to entry-level jobs open to any graduate (not to every fresher job), up to
-- 3 years of experience asked, a CV made for each job, and automatic replies with your interview hours.
update public.settings
   set config = coalesce(config, '{}'::jsonb)
     || jsonb_build_object('apply', coalesce(config->'apply', '{}'::jsonb)
          || '{"rule": "my_fields", "max_experience_years": 3, "cv_mode": "tailored"}'::jsonb)
     || jsonb_build_object('search', coalesce(config->'search', '{}'::jsonb) || '{"max_experience": 3}'::jsonb)
     || jsonb_build_object('filters', coalesce(config->'filters', '{}'::jsonb) || '{"max_experience_years": 3}'::jsonb)
     || jsonb_build_object('replies', '{"auto": true, "based_in": "Oman", "utc_offset": 4, "from": "09:00", "to": "17:30"}'::jsonb
          || coalesce(config->'replies', '{}'::jsonb))
 where id = 1;
