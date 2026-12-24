-- After copying rows with their ids (the data move from Supabase), move the id counters past them.
-- Server-only (service_role).
create or replace function public.sync_identities()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb := '{}'::jsonb; t text; v bigint;
begin
  foreach t in array array['runs', 'wa_commands', 'wa_outbox'] loop
    execute format('select setval(pg_get_serial_sequence(%L, %L), greatest(coalesce((select max(id) from public.%I), 0), 1))',
                   'public.' || t, 'id', t) into v;
    r := r || jsonb_build_object(t, v);
  end loop;
  return r;
end $$;
revoke all on function public.sync_identities() from public;
grant execute on function public.sync_identities() to service_role;
