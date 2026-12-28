-- Keeps the database small and the pages quick at tens of thousands of postings a day.

-- The daily clean-up failed on AWS every morning: pg_database_size() isn't allowed there, and it took the whole function down with
-- it, so nothing was ever trimmed or removed. Now the size is read from the tables, and a failure there changes nothing.
create or replace function public.cleanup_jobs(p_slim_days integer default 10, p_delete_days integer default 35)
returns jsonb language plpgsql set search_path = '' as $$
declare
  hid int; slimmed int; deleted int; mb numeric;
begin
  -- weak matches leave your list after a week, and postings nobody acted on after three: by then they are filled
  update public.jobs set status = 'hidden'
   where status = 'new' and (found_at < now() - interval '21 days' or (coalesce(ai_score, 0) < 50 and found_at < now() - interval '7 days'));
  get diagnostics hid = row_count;
  -- those keep the first lines of their text for a while, then they go; what you saved or applied to always stays
  update public.jobs j set description = left(description, 300)
   where found_at < now() - make_interval(days => p_slim_days) and length(description) > 300
     and (status = 'hidden' or (status = 'new' and coalesce(ai_score, 0) < 50))
     and not exists (select 1 from public.outbox o where o.job_id = j.id);
  get diagnostics slimmed = row_count;
  delete from public.jobs j
   where found_at < now() - make_interval(days => p_delete_days) and status = 'hidden'
     and not exists (select 1 from public.outbox o where o.job_id = j.id)
     and not exists (select 1 from public.apply_kits k where k.job_id = j.id);
  get diagnostics deleted = row_count;
  delete from public.notifications where created_at < now() - interval '45 days';
  delete from public.wa_outbox where created_at < now() - interval '45 days';
  delete from public.wa_commands where created_at < now() - interval '90 days';
  delete from public.runs where started_at < now() - interval '120 days';
  delete from public.short_links where created_at < now() - interval '90 days';
  delete from public.web_seen where first_seen < now() - interval '180 days';
  delete from public.hr_contacts where state in ('new', 'done') and last_seen < now() - interval '60 days';
  begin
    select round(sum(pg_catalog.pg_total_relation_size(c.oid)) / 1048576.0, 1) into mb
      from pg_catalog.pg_class c where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace;
  exception when others then mb := null;
  end;
  return jsonb_build_object('hidden', hid, 'slimmed', slimmed, 'deleted', deleted, 'db_mb', mb);
end $$;

-- the home page's numbers in one pass over the jobs instead of nine; days are days in Oman
create or replace function public.dashboard_stats()
returns jsonb language sql stable set search_path = '' set work_mem = '32MB' set jit = off as $$
  with g as materialized (
    select status, coalesce(nullif(source, ''), 'Other') as src, coalesce(nullif(country, ''), 'Other') as cn,
           (found_at at time zone 'Asia/Muscat')::date as d,
           case when ai_score is null then 0 when ai_score >= 75 then 3 when ai_score >= 50 then 2 else 1 end as band,
           count(*) as n, count(ai_score) as scored, coalesce(sum(ai_score), 0) as points
      from public.jobs group by 1, 2, 3, 4, 5),
  today as (select (now() at time zone 'Asia/Muscat')::date as t)
  select jsonb_build_object(
    'total', (select coalesce(sum(n), 0) from g where status <> 'hidden'),
    'new_today', (select coalesce(sum(n), 0) from g, today where d >= t),
    'strong', (select coalesce(sum(n), 0) from g where band = 3 and status <> 'hidden'),
    'avg_score', (select round(sum(points)::numeric / nullif(sum(scored), 0)) from g),
    'status', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (select status, sum(n) as n from g group by 1) s),
    'by_day', (select coalesce(jsonb_agg(jsonb_build_object('day', x.d::date, 'n', coalesce(j.n, 0)) order by x.d), '[]'::jsonb)
               from today, generate_series(t - 13, t, interval '1 day') as x(d)
               left join (select d, sum(n) as n from g group by 1) j on j.d = x.d::date),
    'by_source', (select coalesce(jsonb_agg(jsonb_build_object('name', src, 'n', n) order by n desc), '[]'::jsonb) from
                (select src, sum(n) as n from g where status <> 'hidden' group by 1 order by 2 desc limit 6) s),
    'by_country', (select coalesce(jsonb_agg(jsonb_build_object('name', cn, 'n', n) order by n desc), '[]'::jsonb) from
                (select cn, sum(n) as n from g where status <> 'hidden' group by 1 order by 2 desc limit 6) c),
    'score_bands', (select jsonb_build_object(
                'high', coalesce(sum(n) filter (where band = 3), 0), 'mid', coalesce(sum(n) filter (where band = 2), 0),
                'low', coalesce(sum(n) filter (where band = 1), 0), 'unscored', coalesce(sum(n) filter (where band = 0), 0))
              from g where status <> 'hidden'),
    'last_run', (select to_jsonb(r) from (select * from public.runs order by started_at desc limit 1) r)
  );
$$;

-- the Insights page: without carrying every job's text along
create or replace function public.analytics_stats()
returns jsonb language sql stable set search_path = '' set work_mem = '32MB' set jit = off as $$
  with j as materialized (
    select id, status, ai_score, found_at, applied_at, status_updated_at,
           coalesce(nullif(source, ''), 'Other') as source, coalesce(nullif(country, ''), 'Other') as country,
           (applied_at is not null or status in ('applied', 'interview', 'offer', 'rejected')) as sent
      from public.jobs where status <> 'hidden' or applied_at is not null)
  select jsonb_build_object(
    'funnel', (select jsonb_build_object('found', count(*),
      'shortlisted', count(*) filter (where status in ('saved', 'applied', 'interview', 'offer', 'rejected')),
      'applied', count(*) filter (where sent), 'interview', count(*) filter (where status in ('interview', 'offer')),
      'offer', count(*) filter (where status = 'offer')) from j),
    'by_source', (select coalesce(jsonb_agg(x order by x.found desc), '[]'::jsonb) from (
      select source as name, count(*) as found, count(*) filter (where sent) as applied,
             count(*) filter (where status in ('interview', 'offer')) as interviews, round(avg(ai_score)) as avg_score
      from j group by 1 order by 2 desc limit 8) x),
    'by_country', (select coalesce(jsonb_agg(x order by x.found desc), '[]'::jsonb) from (
      select country as name, count(*) as found, count(*) filter (where sent) as applied,
             count(*) filter (where status in ('interview', 'offer')) as interviews, round(avg(ai_score)) as avg_score
      from j group by 1 order by 2 desc limit 8) x),
    'weekly', (select coalesce(jsonb_agg(jsonb_build_object('week', w.wk::date, 'found', coalesce(f.n, 0), 'applied', coalesce(a.n, 0)) order by w.wk), '[]'::jsonb)
      from generate_series(date_trunc('week', now()) - interval '7 weeks', date_trunc('week', now()), interval '1 week') as w(wk)
      left join (select date_trunc('week', found_at) as wk, count(*) as n from j group by 1) f on f.wk = w.wk
      left join (select date_trunc('week', applied_at) as wk, count(*) as n from j where applied_at is not null group by 1) a on a.wk = w.wk),
    'avg_score_all', (select round(avg(ai_score)) from j),
    'avg_score_applied', (select round(avg(ai_score)) from j where sent),
    'days_to_interview', (select round(avg(extract(epoch from (status_updated_at - applied_at)) / 86400)::numeric, 1)
      from j where status in ('interview', 'offer') and applied_at is not null and status_updated_at is not null),
    'upcoming_interviews', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'company', company, 'at', interview_at) order by interview_at), '[]'::jsonb)
      from public.jobs where interview_at > now() - interval '2 hours')
  );
$$;

-- the filter lists of the Jobs page: every country and source, not only those among the first 1,000 jobs
create or replace function public.job_facets()
returns jsonb language sql stable set search_path = '' set work_mem = '32MB' set jit = off as $$
  with g as materialized (select country, source from public.jobs where status <> 'hidden' group by 1, 2)
  select jsonb_build_object(
    'countries', (select coalesce(jsonb_agg(country order by country), '[]'::jsonb) from (select distinct country from g where country <> '') c),
    'sources', (select coalesce(jsonb_agg(source order by source), '[]'::jsonb) from (select distinct source from g where source <> '') s));
$$;
revoke all on function public.job_facets() from public;
grant execute on function public.job_facets() to service_role, authenticated;

create index if not exists jobs_url_hash on public.jobs using hash (url);                              -- short links look a job up by its address
create index if not exists jobs_pipeline on public.jobs (status, status_updated_at desc nulls last)    -- the tracker's columns
  where status in ('saved', 'applied', 'interview', 'offer', 'rejected');
create index if not exists outbox_sent_at on public.outbox (sent_at desc) where sent_at is not null;   -- mails of the last 24 hours
