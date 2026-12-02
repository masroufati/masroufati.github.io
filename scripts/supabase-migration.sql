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
