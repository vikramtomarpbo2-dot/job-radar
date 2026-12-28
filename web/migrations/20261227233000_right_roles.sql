-- The roles to go for first, and India before abroad.
--
-- Business analysis, consulting, operations, process improvement, project coordination and strategy lead the list of roles;
-- sales, logistics and store roles leave it. Whatever else is there stays, in its order.
with first as (select r, n from unnest(array[
    'Business Analyst', 'Business Consultant', 'Business Operations Analyst', 'Operations Consultant',
    'Process Improvement Analyst', 'Management Analyst', 'Project Coordinator', 'Operations Manager',
    'Strategy and Operations', 'Business Operations Executive', 'Operations Analyst', 'Business Process Analyst',
    'Management Consultant', 'Associate Consultant', 'Process Analyst', 'Junior Business Analyst', 'MIS Executive',
    'Data Analyst', 'Reporting Analyst', 'Business Intelligence Analyst', 'Strategy Analyst', 'Strategy Associate',
    'Strategy Consultant', 'Process Consultant', 'Lean Consultant', 'Continuous Improvement Engineer',
    'Business Excellence', 'Process Excellence', 'Operations Executive', 'Operations Associate',
    'Operations Coordinator', 'Program Coordinator', 'Implementation Consultant', 'Research Analyst',
    'Supply Chain Analyst', 'Management Trainee', 'Founders Office', 'Process Associate'
  ]) with ordinality as x (r, n)),
now_ as (select config->'search' as s from public.settings where id = 1),
others as (select e.r, e.n from now_, jsonb_array_elements_text(coalesce(s->'roles', '[]'::jsonb)) with ordinality as e (r, n)
  where lower(e.r) not in (select lower(r) from first)
    and lower(e.r) not in ('sales engineer', 'logistics executive', 'dispatch executive', 'warehouse executive', 'store executive')),
places as (select jsonb_agg(case when l->>'country' = 'India' then l else jsonb_set(l, '{weight}', '0.2'::jsonb) end order by n) as list
  from now_, jsonb_array_elements(coalesce(s->'locations', '[]'::jsonb)) with ordinality as x (l, n)
  where l->>'country' not in ('Kuwait', 'Bahrain'))
update public.settings
   set config = config || jsonb_build_object('search', (select s from now_)
     || jsonb_build_object('roles', (select jsonb_agg(r order by part, n) from (select r, n, 1 as part from first union all select r, n, 2 from others) x))
     || jsonb_build_object('locations', coalesce((select list from places), '[]'::jsonb)))
 where id = 1 and jsonb_array_length(coalesce(config->'search'->'roles', '[]'::jsonb)) > 0;
