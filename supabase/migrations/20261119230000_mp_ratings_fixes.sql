-- Driver rating fixes after review.

-- mp_ranked is an internal helper (mp_rankings pages it, mp_my_rating reads it): Supabase's default privileges still let
-- anon and authenticated call it directly, which dumped the whole board past the page cap.
revoke all on function public.mp_ranked from public, anon, authenticated;

-- A player's first rated race: lock a row before reading the rating, so two races finishing at once both apply their
-- change (with no row, "for update" locked nothing and the second insert overwrote the first with an absolute value).
create or replace function public.apply_mp_ratings(p_race uuid, p_season int, p_changes jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c jsonb;
  who uuid;
  was int;
begin
  for c in select * from jsonb_array_elements(p_changes) loop
    who := (c->>'user_id')::uuid;
    insert into public.mp_ratings (user_id, season, rating, races, wins) values (who, p_season, 1500, 0, 0)
      on conflict (user_id, season) do nothing;
    select r.rating into was from public.mp_ratings r where r.user_id = who and r.season = p_season for update;
    insert into public.mp_rating_changes (race_id, user_id, season, before, after)
      values (p_race, who, p_season, was, was + (c->>'delta')::int)
      on conflict do nothing;
    if found then
      update public.mp_ratings set rating = rating + (c->>'delta')::int, races = races + 1,
        wins = wins + case when (c->>'win')::boolean then 1 else 0 end, updated_at = now()
        where user_id = who and season = p_season;
    end if;
  end loop;
end $$;
revoke all on function public.apply_mp_ratings from public, anon, authenticated;

-- Google players who never set a name have no profile row: rank them under the same fallback name the game shows.
create or replace function public.mp_ranked(p_season int)
returns table (user_id uuid, display_name text, rating int, races int, wins int, rank bigint)
language sql stable security definer set search_path = '' as $$
  select r.user_id, coalesce(p.display_name, 'Driver ' || upper(right(replace(r.user_id::text, '-', ''), 4))),
    r.rating, r.races, r.wins, rank() over (order by r.rating desc)
  from public.mp_ratings r
  left join public.profiles p on p.id = r.user_id
  join auth.users u on u.id = r.user_id
  where r.season = p_season and r.races >= 5 and not coalesce(u.is_anonymous, false)
$$;
revoke all on function public.mp_ranked from public, anon, authenticated;
