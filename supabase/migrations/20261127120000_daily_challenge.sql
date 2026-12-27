-- Daily challenge: one track and time of day per UTC day (picked in _shared/rules.ts). Laps posted for it carry the day;
-- each driver's best that day is kept in daily_best. Only drivers signed in with Google take part (submit-lap checks).
alter table public.laps add column challenge_day date;

create table public.daily_best (
  day date not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  track text not null,
  sim_version int not null,
  lap_id bigint not null references public.laps (id) on delete cascade,
  time_ms int not null,
  device text,
  created_at timestamptz not null,
  primary key (day, user_id)
);
create index daily_best_rank_idx on public.daily_best (day, time_ms, created_at);
create index daily_best_user_idx on public.daily_best (user_id, day);
alter table public.daily_best enable row level security;
create policy "daily bests are public" on public.daily_best for select to anon, authenticated using (true);

-- Same as before, plus the daily best: a challenge lap replaces it only when strictly faster.
create or replace function public.keep_best_lap() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'accepted' then
    insert into public.best_laps (track, sim_version, user_id, lap_id, time_ms, sectors_ms, device, created_at)
    values (new.track, new.sim_version, new.user_id, new.id, new.time_ms, new.sectors_ms, new.device, new.created_at)
    on conflict (track, sim_version, user_id) do update
      set lap_id = excluded.lap_id, time_ms = excluded.time_ms, sectors_ms = excluded.sectors_ms,
          device = excluded.device, created_at = excluded.created_at
      where excluded.time_ms < public.best_laps.time_ms;
    if public.input_of(new.device) is not null then
      insert into public.best_laps_by_input (track, sim_version, input, user_id, lap_id, time_ms, device, created_at)
      values (new.track, new.sim_version, public.input_of(new.device), new.user_id, new.id, new.time_ms, new.device, new.created_at)
      on conflict (track, sim_version, input, user_id) do update
        set lap_id = excluded.lap_id, time_ms = excluded.time_ms, device = excluded.device, created_at = excluded.created_at
        where excluded.time_ms < public.best_laps_by_input.time_ms;
    end if;
    if new.challenge_day is not null then
      insert into public.daily_best (day, user_id, track, sim_version, lap_id, time_ms, device, created_at)
      values (new.challenge_day, new.user_id, new.track, new.sim_version, new.id, new.time_ms, new.device, new.created_at)
      on conflict (day, user_id) do update
        set track = excluded.track, sim_version = excluded.sim_version, lap_id = excluded.lap_id, time_ms = excluded.time_ms,
            device = excluded.device, created_at = excluded.created_at
        where excluded.time_ms < public.daily_best.time_ms;
    end if;
  end if;
  return null;
end $$;

-- Board pages past the top.
create view public.daily_leaderboard with (security_invoker = true) as
select b.day, b.user_id, p.display_name, b.time_ms, b.created_at, b.device, b.lap_id
from public.daily_best b
join public.profiles p on p.id = b.user_id;

-- A day's board in one request, shaped like board_state: top rows (with ghosts), your rank with two places either side.
create function public.daily_state(p_day date, p_top int default 10, p_announce boolean default false, p_track text default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  my_time int;
  my_at timestamptz;
  my_rank int;
  near_from int := 0;
begin
  if p_announce and me is not null and p_track is not null then
    insert into public.online_players (track, user_id, seen_at) values (p_track, me, now())
    on conflict (track, user_id) do update set seen_at = now();
    if random() < 0.01 then delete from public.online_players where seen_at < now() - interval '1 hour'; end if;
  end if;
  select b.time_ms, b.created_at into my_time, my_at from public.daily_best b where b.day = p_day and b.user_id = me;
  if my_time is not null then
    select count(*) + 1 into my_rank from public.daily_best b
    where b.day = p_day and (b.time_ms < my_time or (b.time_ms = my_time and b.created_at < my_at));
    if my_rank > p_top then near_from := greatest(p_top + 1, my_rank - 2); end if;
  end if;
  return json_build_object(
    'top', coalesce((select json_agg(x) from (
      select b.user_id, p.display_name, b.time_ms, b.device, b.lap_id, l.ghost_path
      from public.daily_best b join public.profiles p on p.id = b.user_id join public.laps l on l.id = b.lap_id
      where b.day = p_day order by b.time_ms, b.created_at limit p_top) x), '[]'::json),
    'near', coalesce((select json_agg(x) from (
      select b.user_id, p.display_name, b.time_ms, b.device, b.lap_id, l.ghost_path
      from public.daily_best b join public.profiles p on p.id = b.user_id join public.laps l on l.id = b.lap_id
      where near_from > 0 and b.day = p_day
      order by b.time_ms, b.created_at offset greatest(near_from - 1, 0) limit greatest(coalesce(my_rank, 0) + 3 - near_from, 0)) x), '[]'::json),
    'near_from', near_from,
    'rank', my_rank,
    'best', my_time,
    'total', (select count(*) from public.daily_best b where b.day = p_day),
    'online', (select count(distinct o.user_id) from public.online_players o where o.seen_at > now() - interval '75 seconds')
  );
end $$;
revoke all on function public.daily_state from public;
grant execute on function public.daily_state to anon, authenticated;

-- A day is final once laps for it stop counting: 10 minutes after UTC midnight (DAILY_GRACE_MS in _shared/rules.ts).
create function public.daily_final_before() returns date language sql stable set search_path = '' as $$
  select ((now() - interval '10 minutes') at time zone 'utc')::date
$$;

-- A driver's daily podiums (final days only): 1st, 2nd and 3rd counts, days raced and the latest podiums.
create function public.daily_podiums(p_user uuid)
returns json language sql stable security definer set search_path = '' as $$
  with placed as (
    select b.day, b.track, b.time_ms, b.user_id, row_number() over (partition by b.day order by b.time_ms, b.created_at) as place
    from public.daily_best b
    where b.day < public.daily_final_before() and b.day in (select m.day from public.daily_best m where m.user_id = p_user)
  ), mine as (select * from placed where user_id = p_user and place <= 3)
  select json_build_object(
    'gold', (select count(*) from mine where place = 1),
    'silver', (select count(*) from mine where place = 2),
    'bronze', (select count(*) from mine where place = 3),
    'days', (select count(*) from public.daily_best m where m.user_id = p_user and m.day < public.daily_final_before()),
    'recent', coalesce((select json_agg(x order by x.day desc) from (select day, place, track, time_ms from mine order by day desc limit 10) x), '[]'::json))
$$;
revoke all on function public.daily_podiums from public;
grant execute on function public.daily_podiums to anon, authenticated;
