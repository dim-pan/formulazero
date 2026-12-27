-- Leaderboard by input: laps record a sim wheel, and the board can be filtered to keyboard, controller, wheel or phone.

alter table public.laps drop constraint if exists laps_device_check;
alter table public.laps add constraint laps_device_check check (device in ('keyboard', 'gamepad', 'wheel', 'touch', 'phone'));

-- The board's input groups: a phone screen and a phone as the controller are both "phone".
create function public.input_of(p_device text) returns text language sql immutable set search_path = '' as $$
  select case p_device when 'keyboard' then 'keyboard' when 'gamepad' then 'controller' when 'wheel' then 'wheel'
    when 'touch' then 'phone' when 'phone' then 'phone' end
$$;

-- Each player's best lap per input group, so a filtered board ranks everyone by their laps on that input.
create table public.best_laps_by_input (
  track text not null,
  sim_version int not null,
  input text not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  lap_id bigint not null references public.laps (id) on delete cascade,
  time_ms int not null,
  device text not null,
  created_at timestamptz not null,
  primary key (track, sim_version, input, user_id)
);
create index best_laps_by_input_rank_idx on public.best_laps_by_input (track, sim_version, input, time_ms, created_at);
alter table public.best_laps_by_input enable row level security;
create policy "best laps by input are public" on public.best_laps_by_input for select to anon, authenticated using (true);

insert into public.best_laps_by_input (track, sim_version, input, user_id, lap_id, time_ms, device, created_at)
select distinct on (track, sim_version, public.input_of(device), user_id)
  track, sim_version, public.input_of(device), user_id, id, time_ms, device, created_at
from public.laps
where status = 'accepted' and public.input_of(device) is not null
order by track, sim_version, public.input_of(device), user_id, time_ms, created_at;

-- Same rule as best_laps: a lap replaces the best only when strictly faster.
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
  end if;
  return null;
end $$;

-- Board pages past the top, by input.
create view public.leaderboard_by_input with (security_invoker = true) as
select b.track, b.sim_version, b.input, b.user_id, p.display_name, b.time_ms, b.created_at, b.device
from public.best_laps_by_input b
join public.profiles p on p.id = b.user_id;

-- board_state gains an input filter (null: everyone's best on any input). Old clients call it without one.
-- Each board is read from its own table by dynamic SQL, so every query keeps the ordered rank index.
drop function public.board_state(text, int, int, boolean);
create function public.board_state(p_track text, p_version int, p_top int default 10, p_announce boolean default false, p_input text default null)
returns json language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  src text := case when p_input is null then 'public.best_laps' else 'public.best_laps_by_input' end;
  cond text := 'b.track = $1 and b.sim_version = $2' || case when p_input is null then '' else ' and b.input = $3' end;
  my_time int;
  my_rank int;
  near_from int := 0;
  result json;
begin
  if p_announce and me is not null then
    insert into public.online_players (track, user_id, seen_at) values (p_track, me, now())
    on conflict (track, user_id) do update set seen_at = now();
    if random() < 0.01 then delete from public.online_players where seen_at < now() - interval '1 hour'; end if;
  end if;

  execute format('select b.time_ms from %s b where %s and b.user_id = $4', src, cond) into my_time using p_track, p_version, p_input, me;
  if my_time is not null then
    execute format('select count(*) + 1 from %s b where %s and b.time_ms < $4', src, cond) into my_rank using p_track, p_version, p_input, my_time;
    if my_rank > p_top then near_from := greatest(p_top + 1, my_rank - 2); end if;
  end if;

  execute format($q$select json_build_object(
    'top', coalesce((select json_agg(x) from (
      select b.user_id, p.display_name, b.time_ms, b.device from %1$s b join public.profiles p on p.id = b.user_id
      where %2$s order by b.time_ms, b.created_at limit $4) x), '[]'::json),
    'near', coalesce((select json_agg(x) from (
      select b.user_id, p.display_name, b.time_ms, b.device from %1$s b join public.profiles p on p.id = b.user_id
      where $5 > 0 and %2$s
      order by b.time_ms, b.created_at offset greatest($5 - 1, 0) limit greatest(coalesce($6, 0) + 3 - $5, 0)) x), '[]'::json),
    'near_from', $5,
    'rank', $6,
    'best', $7,
    'total', (select count(*) from %1$s b where %2$s),
    'online', (select count(distinct o.user_id) from public.online_players o where o.seen_at > now() - interval '75 seconds')
  )$q$, src, cond) into result using p_track, p_version, p_input, p_top, near_from, my_rank, my_time;
  return result;
end $$;
revoke all on function public.board_state from public;
grant execute on function public.board_state to anon, authenticated;
