-- Twice the job search and twice the applications.

-- A company's mobile number, when its website shows one (radar/contacts.py)
alter table public.contacts add column phone text;

-- More job titles, skills and places, added to what Settings holds. What is there already keeps its order and priority.
with new_roles as (select r, n from unnest(array[
    'Production Engineer', 'Maintenance Engineer', 'Manufacturing Engineer', 'Design Engineer', 'Project Engineer',
    'Plant Engineer', 'Production Supervisor', 'Quality Executive', 'Quality Control Engineer', 'Quality Inspector',
    'Service Engineer', 'Field Engineer', 'Purchase Executive', 'Procurement Executive', 'Vendor Development Engineer',
    'Store Executive', 'Inventory Executive', 'Warehouse Executive', 'Logistics Executive', 'Dispatch Executive',
    'Costing Engineer', 'Sales Engineer', 'Junior Engineer', 'Data Analyst', 'Reporting Analyst',
    'Back Office Executive', 'Documentation Executive', 'Operations Analyst', 'Operations Coordinator',
    'Project Coordinator', 'Process Associate', 'Business Operations Executive', 'Associate Consultant',
    'Management Consultant', 'Implementation Consultant', 'Research Analyst', 'Strategy Analyst',
    'Supply Chain Analyst', 'Graduate Trainee'
  ]) with ordinality as x (r, n)),
new_skills as (select r, n from unnest(array['Power BI', 'AutoCAD', 'SolidWorks', 'Operational Excellence', 'Google Sheets']) with ordinality as x (r, n)),
new_places as (select country, city, weight, n from (values
    ('India', 'Bhopal', 1, 1), ('India', 'Indore', 1, 2), ('India', 'Vadodara', 0.5, 3), ('India', 'Surat', 0.5, 4),
    ('India', 'Rajkot', 0.5, 5), ('India', 'Nagpur', 0.5, 6), ('India', 'Nashik', 0.5, 7),
    ('India', 'Aurangabad', 0.5, 8), ('India', 'Kolkata', 0.5, 9), ('India', 'Jamshedpur', 0.5, 10),
    ('India', 'Raipur', 0.5, 11), ('India', 'Bhubaneswar', 0.5, 12), ('India', 'Visakhapatnam', 0.5, 13),
    ('India', 'Coimbatore', 0.5, 14), ('India', 'Jaipur', 0.5, 15), ('India', 'Bhiwadi', 0.5, 16),
    ('India', 'Haridwar', 0.5, 17), ('India', 'Rudrapur', 0.5, 18), ('India', 'Ludhiana', 0.5, 19),
    ('India', 'Chandigarh', 0.5, 20), ('India', 'Lucknow', 0.5, 21), ('India', 'Kanpur', 0.5, 22),
    ('India', 'Kochi', 0.5, 23), ('India', 'Goa', 0.5, 24), ('Kuwait', '', 0.5, 25), ('Bahrain', '', 0.5, 26)
  ) as x (country, city, weight, n)),
now_ as (select coalesce(config->'search', '{}'::jsonb) as s from public.settings where id = 1),
wider as (select s
    || jsonb_build_object('roles', coalesce(s->'roles', '[]'::jsonb) || coalesce((select jsonb_agg(r order by n) from new_roles
         where not exists (select 1 from jsonb_array_elements_text(coalesce(s->'roles', '[]'::jsonb)) e where lower(e) = lower(r))), '[]'::jsonb))
    || jsonb_build_object('skills', coalesce(s->'skills', '[]'::jsonb) || coalesce((select jsonb_agg(r order by n) from new_skills
         where not exists (select 1 from jsonb_array_elements_text(coalesce(s->'skills', '[]'::jsonb)) e where lower(e) = lower(r))), '[]'::jsonb))
    || jsonb_build_object('locations', coalesce(s->'locations', '[]'::jsonb) || coalesce((select jsonb_agg(jsonb_build_object('country', country, 'city', city, 'weight', weight) order by n)
         from new_places p where not exists (select 1 from jsonb_array_elements(coalesce(s->'locations', '[]'::jsonb)) e
           where e->>'country' = p.country and lower(coalesce(e->>'city', '')) = lower(p.city))), '[]'::jsonb)) as s
  from now_)
update public.settings
   set config = config || jsonb_build_object('search', (select s from wider))
 where id = 1 and jsonb_array_length(coalesce(config->'search'->'roles', '[]'::jsonb)) > 0;

-- Up to 200 automatic applications a day (the scanner starts at 100 and adds 50 a day, see ramp() in radar/mailer.py).
update public.settings
   set config = jsonb_set(config, '{apply,daily_cap}', '200'::jsonb)
 where id = 1 and config ? 'apply';
