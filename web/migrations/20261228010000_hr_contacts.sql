-- HR contacts: who hires for the jobs worth applying to, with a WhatsApp message, an email and a follow-up ready for each.
-- Written by the scanner (radar/hr_book.py), shown on the HR contacts page.
create table public.hr_contacts (
  contact_key text not null,                               -- the mobile number (digits, with country code), else the address
  name text,
  company text default ''::text not null,
  role text,
  city text,
  country text,
  phone text,
  on_whatsapp boolean,                                     -- as WAHA says; null when it wasn't asked
  email text,
  job_id uuid references public.jobs(id) on delete set null,
  score integer,
  source text,
  whatsapp_text text,
  followup_text text,
  email_subject text,
  email_text text,
  state text default 'new'::text not null,
  messaged_at timestamptz,
  first_seen timestamptz default now() not null,
  last_seen timestamptz default now() not null,
  constraint hr_contacts_pkey primary key (contact_key),
  constraint hr_contacts_state_check check (state = any (array['new', 'messaged', 'answered', 'done']))
);
create index hr_contacts_state_seen on public.hr_contacts (state, first_seen desc);
create index hr_contacts_job_id on public.hr_contacts (job_id);

alter table public.hr_contacts enable row level security;
grant all on public.hr_contacts to service_role;
grant select, update on public.hr_contacts to authenticated;
create policy owner_select on public.hr_contacts for select to authenticated using ((select private.is_owner()));
create policy owner_update on public.hr_contacts for update to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));
