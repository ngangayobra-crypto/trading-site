-- Keep Auth signup provisioning installed and repair accounts created before it.
-- This migration runs with the database owner; browser users do not receive
-- direct insert access to profiles, accounts, or trading records.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  initial_balance numeric(18, 4);
  profile_name text;
begin
  select coalesce(
    (select (value ->> 'defaultStartingBalance')::numeric from public.platform_settings where key = 'trading'),
    100000
  ) into initial_balance;

  profile_name := coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(new.email, '@', 1), 'Paper Trader');

  insert into public.profiles (id, email, display_name, starting_virtual_balance)
  values (new.id, new.email, profile_name, initial_balance)
  on conflict (id) do nothing;

  insert into public.accounts (user_id, cash, starting_balance)
  values (new.id, initial_balance, initial_balance)
  on conflict (user_id) do nothing;

  insert into public.watchlists (user_id, name)
  select new.id, 'Primary'
  where not exists (select 1 from public.watchlists where user_id = new.id);

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- Existing Auth users are not replayed through an AFTER INSERT trigger.
-- Create only missing rows; existing profiles, cash balances, and watchlists
-- are preserved.
insert into public.profiles (id, email, display_name, starting_virtual_balance)
select
  auth_user.id,
  auth_user.email,
  coalesce(nullif(auth_user.raw_user_meta_data ->> 'display_name', ''), split_part(auth_user.email, '@', 1), 'Paper Trader'),
  coalesce(
    (select (value ->> 'defaultStartingBalance')::numeric from public.platform_settings where key = 'trading'),
    100000
  )
from auth.users as auth_user
where auth_user.email is not null
on conflict (id) do nothing;

insert into public.accounts (user_id, cash, starting_balance)
select profile.id, profile.starting_virtual_balance, profile.starting_virtual_balance
from public.profiles as profile
left join public.accounts as account on account.user_id = profile.id
where account.user_id is null
on conflict (user_id) do nothing;

insert into public.watchlists (user_id, name)
select profile.id, 'Primary'
from public.profiles as profile
where not exists (
  select 1 from public.watchlists as watchlist where watchlist.user_id = profile.id
);

notify pgrst, 'reload schema';
