-- Logo pulse setting for everyone. Run once in Supabase SQL editor.
create table if not exists app_settings (key text primary key, value text not null);
alter table app_settings enable row level security;

create or replace function get_logo_pulse() returns text
language sql security definer set search_path = public as $$
  select value from app_settings where key = 'logo_pulse'
$$;

create or replace function set_logo_pulse(p_mode text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if lower(coalesce(auth.jwt()->>'email','')) <> (select substring(prosrc from '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+') from pg_proc where proname='owner_push_register' and pronamespace='public'::regnamespace) then raise exception 'not owner'; end if;
  if p_mode not in ('whole','h','frame') then raise exception 'bad mode'; end if;
  insert into app_settings(key, value) values ('logo_pulse', p_mode)
  on conflict (key) do update set value = excluded.value;
end $$;

grant execute on function get_logo_pulse() to anon, authenticated;
grant execute on function set_logo_pulse(text) to authenticated;
