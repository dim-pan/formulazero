-- Multiplayer race results (mp_ prefix: campaign races will get their own tables), written by the game server with
-- the service key. Separate from the hot-lap board.
-- Idempotent, so it can be applied ahead of the merge without breaking the automatic run.
create table if not exists public.mp_races (
  id uuid primary key default gen_random_uuid(),
  room text not null,
  track text not null,
  sim_version int not null,
  laps int not null check (laps between 1 and 50),
  contact boolean not null,
  started_at timestamptz not null,
  finished_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists public.mp_race_results (
  race_id uuid not null references public.mp_races on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  grid int not null,
  position int, -- null when the driver did not finish
  status text not null check (status in ('finished', 'dnf')),
  total_ms int,
  best_lap_ms int,
  laps_done int not null,
  primary key (race_id, user_id)
);
create index if not exists mp_race_results_user on public.mp_race_results (user_id);

create table if not exists public.mp_race_laps (
  race_id uuid not null,
  user_id uuid not null,
  lap int not null,
  time_ms int not null,
  primary key (race_id, user_id, lap),
  foreign key (race_id, user_id) references public.mp_race_results on delete cascade
);

alter table public.mp_races enable row level security;
alter table public.mp_race_results enable row level security;
alter table public.mp_race_laps enable row level security;
-- Anyone can read results; only the server (service role, which bypasses RLS) writes them.
drop policy if exists "mp races are public" on public.mp_races;
create policy "mp races are public" on public.mp_races for select to anon, authenticated using (true);
drop policy if exists "mp race results are public" on public.mp_race_results;
create policy "mp race results are public" on public.mp_race_results for select to anon, authenticated using (true);
drop policy if exists "mp race laps are public" on public.mp_race_laps;
create policy "mp race laps are public" on public.mp_race_laps for select to anon, authenticated using (true);
