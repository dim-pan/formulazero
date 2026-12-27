-- Total drivers for the home screen: every account, anonymous ones included. Replaces the per-player driver number.
drop function if exists public.driver_number();
create or replace function public.driver_count()
returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int from auth.users
$$;
revoke all on function public.driver_count from public;
grant execute on function public.driver_count to anon, authenticated;
