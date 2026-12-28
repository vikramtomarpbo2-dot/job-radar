-- 400 mails a day from the mailbox, applications, follow-ups and answers together (radar/outbound.py).

-- When Gmail asks for a break, nothing is sent until then.
alter table public.settings add column mail_paused_until timestamptz;

-- Up to 300 of them are applications: 100 to start with, 50 more a day, and less when mails bounce.
update public.settings
   set config = jsonb_set(config, '{apply,daily_cap}', '300'::jsonb)
 where id = 1 and config ? 'apply';
