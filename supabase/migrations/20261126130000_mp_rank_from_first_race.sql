-- Drivers are ranked from their first public race (PLACEMENT_RACES is 1 in _shared/rules.ts), but only when signed in
-- with Google and named: guests and drivers who never chose a name see their own score in the game, not on the board.
create or replace function public.mp_ranked(p_season int)
returns table (user_id uuid, display_name text, rating int, races int, wins int, rank bigint)
language sql stable security definer set search_path = '' as $$
  select r.user_id, p.display_name, r.rating, r.races, r.wins, rank() over (order by r.rating desc)
  from public.mp_ratings r
  join public.profiles p on p.id = r.user_id and nullif(btrim(p.display_name), '') is not null
  join auth.users u on u.id = r.user_id
  where r.season = p_season and r.races >= 1 and not coalesce(u.is_anonymous, false)
$$;
revoke all on function public.mp_ranked from public, anon, authenticated;
