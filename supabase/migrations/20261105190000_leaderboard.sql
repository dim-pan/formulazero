-- Players, laps and the time-trial leaderboard. Laps are written only by the submit-lap function.

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null check (display_name ~ '^[A-Za-z0-9_. -]{3,16}$'),
  created_at timestamptz not null default now()
);
create unique index profiles_name_key on public.profiles (lower(display_name));

create table public.laps (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  track text not null,
  sim_version int not null,
  time_ms int not null check (time_ms > 0),
  sectors_ms int[] not null,
  status text not null default 'accepted' check (status in ('accepted', 'rejected')),
  reason text,
  replay_path text,
  created_at timestamptz not null default now()
);
create index laps_board_idx on public.laps (track, sim_version, time_ms) where status = 'accepted';
create index laps_user_recent_idx on public.laps (user_id, created_at desc);

alter table public.profiles enable row level security;
alter table public.laps enable row level security;

create policy "profiles are public" on public.profiles for select to anon, authenticated using (true);
create policy "players create their profile" on public.profiles for insert to authenticated with check ((select auth.uid()) = id);
create policy "players rename themselves" on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy "accepted laps are public" on public.laps for select to anon, authenticated using (status = 'accepted');

-- Each player's best accepted lap per track and version.
create view public.leaderboard with (security_invoker = true) as
select distinct on (l.track, l.sim_version, l.user_id)
  l.track, l.sim_version, l.user_id, p.display_name, l.time_ms, l.sectors_ms, l.created_at
from public.laps l
join public.profiles p on p.id = l.user_id
where l.status = 'accepted'
order by l.track, l.sim_version, l.user_id, l.time_ms, l.created_at;

grant select on public.leaderboard to anon, authenticated;

-- Input replays of submitted laps, for later re-simulation. Private: service role only.
insert into storage.buckets (id, name, public) values ('replays', 'replays', false);
