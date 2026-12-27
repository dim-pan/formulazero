-- Broadcast new laps to open games so the leaderboard updates live. Realtime applies the table's RLS,
-- so viewers only receive accepted laps.
alter publication supabase_realtime add table public.laps;
