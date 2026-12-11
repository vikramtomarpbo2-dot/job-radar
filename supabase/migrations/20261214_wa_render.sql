-- WhatsApp bot on Render's free plan: its WhatsApp login lives here (Render's disk is wiped on every restart),
-- and the database pings it every 10 minutes so the free service never falls asleep.
create table if not exists public.wa_auth (
  bot        text not null,
  key        text not null,
  value      text not null,
  updated_at timestamptz not null default now(),
  primary key (bot, key)
);
alter table public.wa_auth enable row level security;  -- no policies: only the key-gated functions below touch it

alter table public.wa_bot add column if not exists ping_url text;

create or replace function public._wa_key_ok(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.wa_bot b where b.id = 1 and b.key_hash is not null
                   and b.key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex'))
$$;

create or replace function public.wa_auth_get(p_key text, p_bot text, p_ids text[])
returns table (key text, value text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public._wa_key_ok(p_key) then raise exception 'invalid bot key' using errcode = '28000'; end if;
  return query select a.key, a.value from public.wa_auth a where a.bot = left(p_bot, 30) and a.key = any (p_ids);
end $$;

-- p_items: {"key": "<json text>" | null}; null deletes
create or replace function public.wa_auth_set(p_key text, p_bot text, p_items jsonb)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public._wa_key_ok(p_key) then raise exception 'invalid bot key' using errcode = '28000'; end if;
  delete from public.wa_auth a using jsonb_each(p_items) e
   where a.bot = left(p_bot, 30) and a.key = e.key and jsonb_typeof(e.value) = 'null';
  insert into public.wa_auth (bot, key, value, updated_at)
  select left(p_bot, 30), e.key, e.value #>> '{}', now() from jsonb_each(p_items) e where jsonb_typeof(e.value) = 'string'
  on conflict (bot, key) do update set value = excluded.value, updated_at = now();
end $$;

create or replace function public.wa_auth_clear(p_key text, p_bot text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public._wa_key_ok(p_key) then raise exception 'invalid bot key' using errcode = '28000'; end if;
  delete from public.wa_auth where bot = left(p_bot, 30);
end $$;

create or replace function public.wa_ping_url(p_key text, p_url text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public._wa_key_ok(p_key) then raise exception 'invalid bot key' using errcode = '28000'; end if;
  if p_url is null or p_url ~ '^https://[a-z0-9.-]+\.onrender\.com/?$' then
    update public.wa_bot set ping_url = rtrim(p_url, '/') where id = 1;
  end if;
end $$;

revoke all on function public._wa_key_ok(text) from public, anon, authenticated;
revoke all on function public.wa_auth_get(text, text, text[]) from public;
revoke all on function public.wa_auth_set(text, text, jsonb) from public;
revoke all on function public.wa_auth_clear(text, text) from public;
revoke all on function public.wa_ping_url(text, text) from public;
grant execute on function public.wa_auth_get(text, text, text[]) to anon, authenticated, service_role;
grant execute on function public.wa_auth_set(text, text, jsonb) to anon, authenticated, service_role;
grant execute on function public.wa_auth_clear(text, text) to anon, authenticated, service_role;
grant execute on function public.wa_ping_url(text, text) to anon, authenticated, service_role;

-- keep the free Render service awake (it sleeps after 15 minutes without a visit)
select cron.schedule('seekers-rest-render-ping', '*/10 * * * *',
  $$select net.http_get(url := ping_url || '/health', timeout_milliseconds := 30000) from public.wa_bot where id = 1 and ping_url is not null$$);
