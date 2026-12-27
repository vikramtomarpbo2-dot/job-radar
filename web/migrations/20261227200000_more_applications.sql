-- Up to 100 automatic applications a day (the scanner starts at 60 and adds 20 a day, see ramp() in radar/mailer.py).
update public.settings
   set config = jsonb_set(config, '{apply,daily_cap}', '100'::jsonb)
 where id = 1 and config ? 'apply';
