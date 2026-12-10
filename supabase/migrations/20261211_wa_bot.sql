-- WhatsApp through your own spare phone: the scanner queues messages here, a small bot on the phone
-- (wa-bot/) pulls them with its key and sends them from the spare number to yours.
create table if not exists public.wa_outbox (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  body       text not null check (length(body) <= 4000),
  kind       text not null default 'digest',
  sent_at    timestamptz,
  attempts   int not null default 0,
  error      text
);
create index if not exists wa_outbox_pending on public.wa_outbox (id) where sent_at is null;
alter table public.wa_outbox enable row level security;
create policy owner_all on public.wa_outbox for all to authenticated
  using ((select is_owner())) with check ((select is_owner()));

-- one row: the bot's key (sha-256 hex, the key itself is shown once in Settings) and its last heartbeat
create table if not exists public.wa_bot (
  id             int primary key default 1 check (id = 1),
  key_hash       text,
  key_created_at timestamptz,
  last_seen      timestamptz,
  state          text,   -- pairing | connected | reconnecting | logged_out
  detail         text,
  version        text
);
alter table public.wa_bot enable row level security;
create policy owner_all on public.wa_bot for all to authenticated
  using ((select is_owner())) with check ((select is_owner()));

-- The bot calls these with the public anon key plus its own key; nothing else is reachable with it.
create or replace function public.wa_pull(p_key text, p_state text default null, p_detail text default null, p_version text default null)
returns table (id bigint, body text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  update public.wa_bot b
     set last_seen = now(), state = coalesce(left(p_state, 20), b.state), detail = left(p_detail, 300),
         version = coalesce(left(p_version, 40), b.version)
   where b.id = 1 and b.key_hash is not null
     and b.key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex');
  if not found then
    raise exception 'invalid bot key' using errcode = '28000';
  end if;
  return query
    select o.id, o.body from public.wa_outbox o
     where o.sent_at is null and o.attempts < 5 and o.created_at > now() - interval '36 hours'
     order by o.id limit 5;
end $$;

create or replace function public.wa_done(p_key text, p_id bigint, p_error text default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.wa_bot b where b.id = 1 and b.key_hash is not null
                   and b.key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')) then
    raise exception 'invalid bot key' using errcode = '28000';
  end if;
  update public.wa_outbox o
     set attempts = o.attempts + 1,
         sent_at  = case when p_error is null then now() else o.sent_at end,
         error    = left(p_error, 300)
   where o.id = p_id and o.sent_at is null;
end $$;

revoke all on function public.wa_pull(text, text, text, text) from public;
revoke all on function public.wa_done(text, bigint, text) from public;
grant execute on function public.wa_pull(text, text, text, text) to anon, authenticated, service_role;
grant execute on function public.wa_done(text, bigint, text) to anon, authenticated, service_role;
