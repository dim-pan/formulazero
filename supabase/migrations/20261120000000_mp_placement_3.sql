-- Placement is 3 races (PLACEMENT_RACES in _shared/rules.ts): drivers reach the rankings sooner.
create or replace function public.mp_ranked(p_season int)
returns table (user_id uuid, display_name text, rating int, races int, wins int, rank bigint)
language sql stable security definer set search_path = '' as $$
  select r.user_id, coalesce(p.display_name, 'Driver ' || upper(right(replace(r.user_id::text, '-', ''), 4))),
    r.rating, r.races, r.wins, rank() over (order by r.rating desc)
  from public.mp_ratings r
  left join public.profiles p on p.id = r.user_id
  join auth.users u on u.id = r.user_id
  where r.season = p_season and r.races >= 3 and not coalesce(u.is_anonymous, false)
$$;
revoke all on function public.mp_ranked from public, anon, authenticated;
