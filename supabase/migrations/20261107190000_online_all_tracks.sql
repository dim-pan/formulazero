-- "Racing now" counts players on every track, not just the one being viewed (each player once).
create index if not exists online_players_seen_at_idx on public.online_players (seen_at);
create or replace function public.board_state(p_track text, p_version int, p_top int default 10, p_announce boolean default false)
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
    'online', (select count(distinct o.user_id) from public.online_players o where o.seen_at > now() - interval '75 seconds')
  ) into result;
  return result;
end $$;
revoke all on function public.board_state from public;
grant execute on function public.board_state to anon, authenticated;
