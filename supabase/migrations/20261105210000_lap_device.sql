-- Input device of each lap (keyboard, gamepad, touch), so the board can mark times set on a phone.
alter table public.laps add column device text check (device in ('keyboard', 'gamepad', 'touch'));

-- Recreated to carry the device of each player's best lap.
create or replace view public.leaderboard with (security_invoker = true) as
select distinct on (l.track, l.sim_version, l.user_id)
  l.track, l.sim_version, l.user_id, p.display_name, l.time_ms, l.sectors_ms, l.created_at, l.device
from public.laps l
join public.profiles p on p.id = l.user_id
where l.status = 'accepted'
order by l.track, l.sim_version, l.user_id, l.time_ms, l.created_at;
