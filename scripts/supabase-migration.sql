-- Masroufati push notifications schema
create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  device_token text not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table push_subscriptions enable row level security;
create policy "subs insert" on push_subscriptions for insert to anon with check (true);
create policy "subs delete" on push_subscriptions for delete to anon using (true);

create table if not exists push_reminders (
  id uuid primary key default gen_random_uuid(),
  device_token text not null,
  debt_id text not null,
  name text,
  installment numeric,
  due_day int not null,
  created_at timestamptz not null default now()
);
alter table push_reminders enable row level security;
create policy "rem insert" on push_reminders for insert to anon with check (true);
create policy "rem delete" on push_reminders for delete to anon using (true);

create table if not exists push_log (
  id uuid primary key default gen_random_uuid(),
  device_token text not null,
  debt_id text not null,
  due_date date not null,
  stage text not null,
  sent_at timestamptz not null default now(),
  unique (device_token, debt_id, due_date, stage)
);
alter table push_log enable row level security;

create index if not exists push_subs_device on push_subscriptions (device_token);
create index if not exists push_rem_device on push_reminders (device_token);

-- v41: per-device owner notification prefs + suggestion alerts
alter table owner_push_subs add column if not exists notify_new_user boolean not null default true;
alter table owner_push_subs add column if not exists notify_suggestion boolean not null default false;

create table if not exists sugg_state (
  id int primary key,
  max_notified bigint not null default 0
);
alter table sugg_state enable row level security;
insert into sugg_state (id, max_notified)
select 1, coalesce((select max(id) from suggestions), 0)
on conflict (id) do nothing;

create or replace function owner_push_set_prefs(p_endpoint text, p_new_user boolean, p_suggestion boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if lower(coalesce(auth.jwt()->>'email','')) <> (select substring(prosrc from '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+') from pg_proc where proname='owner_push_register' and pronamespace='public'::regnamespace) then raise exception 'not owner'; end if;
  update owner_push_subs set notify_new_user = p_new_user, notify_suggestion = p_suggestion where endpoint = p_endpoint;
end $$;

create or replace function owner_push_get_prefs(p_endpoint text)
returns table(notify_new_user boolean, notify_suggestion boolean) language plpgsql security definer set search_path = public as $$
begin
  if lower(coalesce(auth.jwt()->>'email','')) <> (select substring(prosrc from '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+') from pg_proc where proname='owner_push_register' and pronamespace='public'::regnamespace) then raise exception 'not owner'; end if;
  return query select o.notify_new_user, o.notify_suggestion from owner_push_subs o where o.endpoint = p_endpoint;
end $$;

grant execute on function owner_push_set_prefs(text,boolean,boolean) to anon, authenticated;
grant execute on function owner_push_get_prefs(text) to anon, authenticated;
grant select, update on sugg_state to service_role;
grant select on suggestions to service_role;
