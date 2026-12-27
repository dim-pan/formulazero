-- The caller's rating card from one pass over the rankings (rank and total used to rank the season twice).
create or replace function public.mp_my_rating(p_season int)
returns json language sql stable security definer set search_path = '' as $$
  with ranked as (select k.user_id, k.rank, count(*) over () as total from public.mp_ranked(p_season) k)
  select json_build_object(
    'rating', r.rating, 'races', coalesce(r.races, 0), 'wins', coalesce(r.wins, 0),
    'rank', (select x.rank from ranked x where x.user_id = auth.uid()),
    'total', coalesce((select x.total from ranked x limit 1), 0))
  from (select 1) one
  left join public.mp_ratings r on r.user_id = auth.uid() and r.season = p_season
$$;
grant execute on function public.mp_my_rating to anon, authenticated;
