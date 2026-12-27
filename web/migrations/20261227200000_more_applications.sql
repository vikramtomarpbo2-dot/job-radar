-- Up to 100 automatic applications a day (the scanner starts at 60 and adds 20 a day, see ramp() in radar/mailer.py),
-- to jobs that pay ₹25,000 a month or more when they say what they pay.
update public.settings
   set config = jsonb_set(config, '{apply}', (config->'apply') || '{"daily_cap": 100, "min_monthly_inr": 25000}'::jsonb)
 where id = 1 and config ? 'apply';
