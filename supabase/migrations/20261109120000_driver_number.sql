-- A player's driver number: their place in sign-up order among every account, anonymous ones included.
-- auth.users is not exposed to the API, so this reads it on the caller's behalf and returns only the number.
create or replace function public.driver_number()
returns int language plpgsql stable security definer set search_path = '' as $$
declare
  joined timestamptz;
begin
  select u.created_at into joined from auth.users u where u.id = auth.uid();
  if joined is null then return null; end if;
  return (select count(*) from auth.users u where u.created_at <= joined);
end $$;
revoke all on function public.driver_number from public;
grant execute on function public.driver_number to authenticated;
