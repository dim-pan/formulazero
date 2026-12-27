-- Driver ratings: pairwise Elo from public multiplayer races, per season. The game server rates each race and saves
-- the changes with apply_mp_ratings (service key). Everyone with an account is rated; only Google-linked players who
-- finished their placement races appear on the global rankings.

alter table public.mp_races add column if not exists public boolean not null default false;
alter table public.mp_races add column if not exists rated boolean not null default false;

create table public.mp_ratings (
  user_id uuid not null references auth.users on delete cascade,
  season int not null,
  rating int not null,
  races int not null default 0,
  wins int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, season)
);
create index mp_ratings_rank_idx on public.mp_ratings (season, rating desc, updated_at);

create table public.mp_rating_changes (
  race_id uuid not null references public.mp_races on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  season int not null,
  before int not null,
  after int not null,
  primary key (race_id, user_id)
);
create index mp_rating_changes_user on public.mp_rating_changes (user_id, season);

alter table public.mp_ratings enable row level security;
alter table public.mp_rating_changes enable row level security;
create policy "mp ratings are public" on public.mp_ratings for select to anon, authenticated using (true);
create policy "mp rating changes are public" on public.mp_rating_changes for select to anon, authenticated using (true);

-- Applies one race's changes. Each is a delta on the stored rating (two rooms finishing at once can't overwrite each
-- other), and a race applies once. p_changes: [{ user_id, delta, win }].
create function public.apply_mp_ratings(p_race uuid, p_season int, p_changes jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c jsonb;
  was int;
begin
  for c in select * from jsonb_array_elements(p_changes) loop
    select r.rating into was from public.mp_ratings r
      where r.user_id = (c->>'user_id')::uuid and r.season = p_season for update;
    was := coalesce(was, 1500);
    insert into public.mp_rating_changes (race_id, user_id, season, before, after)
      values (p_race, (c->>'user_id')::uuid, p_season, was, was + (c->>'delta')::int)
      on conflict do nothing;
    if found then
      insert into public.mp_ratings (user_id, season, rating, races, wins)
        values ((c->>'user_id')::uuid, p_season, was + (c->>'delta')::int, 1, case when (c->>'win')::boolean then 1 else 0 end)
        on conflict (user_id, season) do update set rating = excluded.rating, races = public.mp_ratings.races + 1,
          wins = public.mp_ratings.wins + excluded.wins, updated_at = now();
    end if;
  end loop;
end $$;
revoke all on function public.apply_mp_ratings from public, anon, authenticated;

-- Who is on the global rankings: Google-linked (not anonymous), named, and done with placement.
create function public.mp_ranked(p_season int)
returns table (user_id uuid, display_name text, rating int, races int, wins int, rank bigint)
language sql stable security definer set search_path = '' as $$
  select r.user_id, p.display_name, r.rating, r.races, r.wins, rank() over (order by r.rating desc)
  from public.mp_ratings r
  join public.profiles p on p.id = r.user_id
  join auth.users u on u.id = r.user_id
  where r.season = p_season and r.races >= 5 and not coalesce(u.is_anonymous, false)
$$;
revoke all on function public.mp_ranked from public;

-- A page of the rankings, best first.
create function public.mp_rankings(p_season int, p_from int default 0, p_count int default 25)
returns table (user_id uuid, display_name text, rating int, races int, wins int, rank bigint)
language sql stable security definer set search_path = '' as $$
  select * from public.mp_ranked(p_season) order by rank, user_id offset greatest(p_from, 0) limit least(greatest(p_count, 1), 100)
$$;
grant execute on function public.mp_rankings to anon, authenticated;

-- The caller's rating card: rating, races, wins, rank (null while placing or not signed in with Google) and the total ranked.
create function public.mp_my_rating(p_season int)
returns json language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'rating', r.rating, 'races', coalesce(r.races, 0), 'wins', coalesce(r.wins, 0),
    'rank', (select k.rank from public.mp_ranked(p_season) k where k.user_id = auth.uid()),
    'total', (select count(*) from public.mp_ranked(p_season)))
  from (select 1) one
  left join public.mp_ratings r on r.user_id = auth.uid() and r.season = p_season
$$;
grant execute on function public.mp_my_rating to anon, authenticated;
