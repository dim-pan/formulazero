-- Leaderboard that scales: each player's best lap kept in its own table, the whole board read in one call, and
-- the players-online count from check-ins instead of a shared Realtime presence channel.

-- One row per player per track and version, kept current by a trigger on laps.
create table public.best_laps (
  track text not null,
  sim_version int not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  lap_id bigint not null references public.laps (id) on delete cascade,
  time_ms int not null,
  sectors_ms int[] not null,
  device text,
  created_at timestamptz not null,
  primary key (track, sim_version, user_id)
);
create index best_laps_rank_idx on public.best_laps (track, sim_version, time_ms, created_at);
alter table public.best_laps enable row level security;
create policy "best laps are public" on public.best_laps for select to anon, authenticated using (true);

insert into public.best_laps (track, sim_version, user_id, lap_id, time_ms, sectors_ms, device, created_at)
select distinct on (track, sim_version, user_id) track, sim_version, user_id, id, time_ms, sectors_ms, device, created_at
from public.laps
where status = 'accepted'
order by track, sim_version, user_id, time_ms, created_at;

-- An accepted lap replaces the player's best only when strictly faster (ties keep the earlier lap).
create function public.keep_best_lap() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'accepted' then
    insert into public.best_laps (track, sim_version, user_id, lap_id, time_ms, sectors_ms, device, created_at)
    values (new.track, new.sim_version, new.user_id, new.id, new.time_ms, new.sectors_ms, new.device, new.created_at)
    on conflict (track, sim_version, user_id) do update
      set lap_id = excluded.lap_id, time_ms = excluded.time_ms, sectors_ms = excluded.sectors_ms,
          device = excluded.device, created_at = excluded.created_at
      where excluded.time_ms < public.best_laps.time_ms;
  end if;
  return null;
end $$;
create trigger laps_keep_best after insert on public.laps for each row execute function public.keep_best_lap();

-- Same columns as before, now an indexed read instead of a scan of every lap.
create or replace view public.leaderboard with (security_invoker = true) as
select b.track, b.sim_version, b.user_id, p.display_name, b.time_ms, b.sectors_ms, b.created_at, b.device
from public.best_laps b
join public.profiles p on p.id = b.user_id;

-- Players at the wheel: each open, visible game checks in with every board read.
create table public.online_players (
  track text not null,
  user_id uuid not null references auth.users on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (track, user_id)
);
create index online_players_seen_idx on public.online_players (track, seen_at);
alter table public.online_players enable row level security; -- no policies: only board_state touches it

-- Everything the board shows, in one request: top rows, the caller's rank and neighbours, total drivers and
-- players online. announce = true also checks the caller in as playing.
create function public.board_state(p_track text, p_version int, p_top int default 10, p_announce boolean default false)
returns json language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  my_time int;
  my_created timestamptz;
  my_rank int;
  near_from int := 0;
  result json;
begin
  if p_announce and me is not null then
    insert into public.online_players (track, user_id, seen_at) values (p_track, me, now())
    on conflict (track, user_id) do update set seen_at = now();
    if random() < 0.01 then delete from public.online_players where seen_at < now() - interval '1 hour'; end if;
  end if;

  select b.time_ms, b.created_at into my_time, my_created from public.best_laps b
  where b.track = p_track and b.sim_version = p_version and b.user_id = me;
  if my_time is not null then
    select count(*) + 1 into my_rank from public.best_laps b
    where b.track = p_track and b.sim_version = p_version and b.time_ms < my_time;
    if my_rank > p_top then near_from := greatest(p_top + 1, my_rank - 2); end if;
  end if;

  select json_build_object(
    'top', coalesce((select json_agg(r) from (
      select b.user_id, p.display_name, b.time_ms, b.device from public.best_laps b join public.profiles p on p.id = b.user_id
      where b.track = p_track and b.sim_version = p_version order by b.time_ms, b.created_at limit p_top) r), '[]'::json),
    'near', coalesce((select json_agg(r) from (
      select b.user_id, p.display_name, b.time_ms, b.device from public.best_laps b join public.profiles p on p.id = b.user_id
      where near_from > 0 and b.track = p_track and b.sim_version = p_version
      order by b.time_ms, b.created_at offset greatest(near_from - 1, 0) limit greatest(coalesce(my_rank, 0) + 3 - near_from, 0)) r), '[]'::json),
    'near_from', near_from,
    'rank', my_rank,
    'best', my_time,
    'total', (select count(*) from public.best_laps b where b.track = p_track and b.sim_version = p_version),
    'online', (select count(*) from public.online_players o where o.track = p_track and o.seen_at > now() - interval '75 seconds')
  ) into result;
  return result;
end $$;
revoke all on function public.board_state from public;
grant execute on function public.board_state to anon, authenticated;

-- New laps no longer stream to every open game; boards poll board_state instead.
alter publication supabase_realtime drop table public.laps;
