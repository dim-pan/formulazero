-- The second circuit's id changes from interlago to dois-lagos.
update public.laps
  set track = 'dois-lagos', replay_path = regexp_replace(replay_path, '^interlago/', 'dois-lagos/')
  where track = 'interlago';

-- Keep the faster row if a player already has one under the new id.
delete from public.best_laps o using public.best_laps n
  where o.track = 'interlago' and n.track = 'dois-lagos' and n.sim_version = o.sim_version and n.user_id = o.user_id
    and n.time_ms <= o.time_ms;
delete from public.best_laps n using public.best_laps o
  where o.track = 'interlago' and n.track = 'dois-lagos' and n.sim_version = o.sim_version and n.user_id = o.user_id;
update public.best_laps set track = 'dois-lagos' where track = 'interlago';

-- Presence rows expire in 75 s; old clients re-announce under the new id after a reload.
delete from public.online_players where track = 'interlago';
