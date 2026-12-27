-- Ghost cars: each posted lap's driven line (sampled positions) in a public bucket under a random name, its path on the
-- lap. Written by submit-lap (service role); anyone can read them. Board rows carry their lap and its ghost path.
insert into storage.buckets (id, name, public) values ('ghosts', 'ghosts', true) on conflict (id) do nothing;
alter table public.laps add column ghost_path text;

create or replace function public.board_state(p_track text, p_version int, p_top int default 10, p_announce boolean default false, p_input text default null)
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
      select b.user_id, p.display_name, b.time_ms, b.device, b.lap_id,
        l.ghost_path
      from %1$s b join public.profiles p on p.id = b.user_id join public.laps l on l.id = b.lap_id
      where %2$s order by b.time_ms, b.created_at limit $4) x), '[]'::json),
    'near', coalesce((select json_agg(x) from (
      select b.user_id, p.display_name, b.time_ms, b.device, b.lap_id,
        l.ghost_path
      from %1$s b join public.profiles p on p.id = b.user_id join public.laps l on l.id = b.lap_id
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
