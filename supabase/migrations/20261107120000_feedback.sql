-- Player feedback: write-only from the game through submit_feedback, read in the dashboard.
create table public.feedback (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  mood text check (mood in ('up', 'down', 'bug')),
  message text not null check (char_length(message) between 1 and 1000),
  context jsonb not null default '{}'::jsonb check (pg_column_size(context) <= 4096)
);
create index feedback_user_idx on public.feedback (user_id, created_at);
create index feedback_created_idx on public.feedback (created_at desc);
alter table public.feedback enable row level security; -- no policies: players can't read or write it directly

-- Signed-in players only (anonymous counts), 3 messages an hour each.
create function public.submit_feedback(p_message text, p_mood text default null, p_context jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  msg text := btrim(coalesce(p_message, ''));
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if char_length(msg) < 1 or char_length(msg) > 1000 then raise exception 'message must be 1-1000 characters' using errcode = '22023'; end if;
  if p_mood is not null and p_mood not in ('up', 'down', 'bug') then raise exception 'bad mood' using errcode = '22023'; end if;
  if p_context is null or jsonb_typeof(p_context) <> 'object' or pg_column_size(p_context) > 4096 then p_context := '{}'::jsonb; end if;
  perform pg_advisory_xact_lock(hashtextextended(me::text, 7));
  if (select count(*) from public.feedback where user_id = me and created_at > now() - interval '1 hour') >= 3 then
    raise exception 'too much feedback, try again later' using errcode = 'P0001';
  end if;
  insert into public.feedback (user_id, mood, message, context) values (me, p_mood, msg, p_context);
end $$;
revoke all on function public.submit_feedback from public, anon;
grant execute on function public.submit_feedback to authenticated;
