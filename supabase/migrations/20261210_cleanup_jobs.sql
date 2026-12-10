-- Keeps the free 500 MB database healthy at Free-max volume (radar: morning scan).
-- Weak, untouched postings lose their long description after p_slim_days and are deleted after p_delete_days.
-- Saved/applied jobs, 50%+ matches, and anything with an apply kit or outbox entry are never touched.
create or replace function public.cleanup_jobs(p_slim_days int default 14, p_delete_days int default 120)
returns jsonb language plpgsql set search_path = public as $$
declare slimmed int; deleted int;
begin
  update jobs set description = left(description, 300)
   where found_at < now() - make_interval(days => p_slim_days)
     and status in ('new', 'hidden') and coalesce(ai_score, 0) < 50 and length(description) > 300;
  get diagnostics slimmed = row_count;
  delete from jobs j
   where found_at < now() - make_interval(days => p_delete_days)
     and status in ('new', 'hidden') and coalesce(ai_score, 0) < 50
     and not exists (select 1 from outbox o where o.job_id = j.id)
     and not exists (select 1 from apply_kits k where k.job_id = j.id);
  get diagnostics deleted = row_count;
  return jsonb_build_object('slimmed', slimmed, 'deleted', deleted,
                            'db_mb', round(pg_database_size(current_database()) / 1048576.0, 1));
end $$;
revoke all on function public.cleanup_jobs(int, int) from public, anon, authenticated;
grant execute on function public.cleanup_jobs(int, int) to service_role;
