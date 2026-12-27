-- Community tracks in the game: admins approve player-made tracks, everyone sees the approved ones with their play counts.

create table public.admins (user_id uuid primary key references auth.users (id) on delete cascade); -- npm run tracks -- admin <name>
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

create function public.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid())
$$;
revoke all on function public.is_admin from public, anon, authenticated;

alter table public.community_tracks
  add column approved_version int, -- shown in the game while status is 'listed'; newer versions wait for a review
  add column approved_name text,
  add column approved_at timestamptz,
  add column reviewed_version int, -- the last version and name an admin decided on, either way
  add column reviewed_name text,
  add column plays int not null default 0;
create index community_tracks_listed_idx on public.community_tracks (plays desc) where status = 'listed';

-- One play per signed-in player, track and day: guest accounts are free to make, so theirs don't count.
create table public.community_plays (
  track text not null references public.community_tracks (id) on delete cascade,
  player uuid not null references auth.users (id) on delete cascade,
  day date not null default (now() at time zone 'utc')::date,
  primary key (track, player, day)
);
create index community_plays_player_idx on public.community_plays (player);
alter table public.community_plays enable row level security;
revoke all on public.community_plays from anon, authenticated;

create function public.community_play(p_id text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then return; end if;
  if not exists (select 1 from public.community_tracks where id = p_id and status <> 'removed') then return; end if;
  insert into public.community_plays (track, player) values (p_id, auth.uid()) on conflict do nothing;
  if found then update public.community_tracks set plays = plays + 1 where id = p_id; end if;
end $$;
revoke all on function public.community_play from public, anon;
grant execute on function public.community_play to authenticated;

-- A track an admin has yet to decide on: new, or its road or name changed since. A name a moderator set needs no review.
create function public.community_waiting(t public.community_tracks) returns boolean language sql immutable set search_path = '' as $$
  select t.status <> 'removed' and (t.latest is distinct from t.reviewed_version or (not t.name_locked and t.name is distinct from t.reviewed_name))
$$;
revoke all on function public.community_waiting from public, anon, authenticated;

-- Whether a track's name or maker contains the search text (% and _ are plain characters). Names are stored with curly apostrophes.
create function public.community_match(p_search text, p_name text, p_by text) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_search, '') = '' or strpos(translate(lower(p_name), '’', ''''), translate(lower(p_search), '’', '''')) > 0 or strpos(lower(p_by), lower(p_search)) > 0
$$;
revoke all on function public.community_match from public, anon, authenticated;

-- A page of approved tracks. For admins it also says so, with how many tracks wait.
create function public.community_list(p_sort text default 'popular', p_offset int default 0, p_search text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'admin', public.is_admin(),
    'waiting', case when public.is_admin() then (select count(*) from public.community_tracks t where public.community_waiting(t)) end,
    'total', (select count(*) from public.community_tracks where status = 'listed'),
    'tracks', coalesce((select jsonb_agg(x.j order by x.n) from (
      select row_number() over (order by case when p_sort = 'new' then 0 else t.plays end desc, t.approved_at desc, t.id) as n,
        jsonb_build_object('id', t.id, 'name', case when t.name_locked then t.name else t.approved_name end, 'by', p.display_name, 'plays', t.plays,
          'version', v.version, 'outline', v.outline, 'length_m', v.length_m, 'corners', v.corners, 'theme', v.spec ->> 'theme') as j
      from public.community_tracks t
      join public.profiles p on p.id = t.owner
      join public.community_track_versions v on v.track = t.id and v.version = t.approved_version
      where t.status = 'listed' and public.community_match(p_search, case when t.name_locked then t.name else t.approved_name end, p.display_name)
      order by n limit 24 offset greatest(0, p_offset)) x), '[]'::jsonb))
$$;
revoke all on function public.community_list from public;
grant execute on function public.community_list to anon, authenticated;

-- Admins only: tracks that wait for a decision (oldest first), or every published track (newest first).
create function public.community_review(p_waiting boolean default true, p_offset int default 0, p_search text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admins only' using errcode = '42501'; end if;
  return jsonb_build_object(
    'waiting', (select count(*) from public.community_tracks t where public.community_waiting(t)),
    'total', (select count(*) from public.community_tracks),
    'tracks', coalesce((select jsonb_agg(x.j order by x.n) from (
      select row_number() over (order by case when p_waiting then t.updated_at end, t.updated_at desc, t.id) as n,
        jsonb_build_object('id', t.id, 'name', t.name, 'by', p.display_name, 'plays', t.plays, 'version', v.version, 'outline', v.outline,
          'length_m', v.length_m, 'corners', v.corners, 'theme', v.spec ->> 'theme', 'status', t.status, 'waiting', public.community_waiting(t),
          'approved_version', case when t.status = 'listed' then t.approved_version end,
          'approved_name', case when t.status = 'listed' then case when t.name_locked then t.name else t.approved_name end end, 'updated_at', t.updated_at) as j
      from public.community_tracks t
      join public.profiles p on p.id = t.owner
      join public.community_track_versions v on v.track = t.id and v.version = t.latest
      where (not p_waiting or public.community_waiting(t)) and public.community_match(p_search, t.name, p.display_name)
      order by n limit 24 offset greatest(0, p_offset)) x), '[]'::jsonb));
end $$;
revoke all on function public.community_review from public, anon;
grant execute on function public.community_review to authenticated;

-- approve: show this version. skip: leave things as they are. hide: out of the game, its link still works. remove: gone.
-- Version and name are what the admin saw: if the maker changed either meanwhile, approve and skip return false, and a hidden track waits again.
create function public.community_decide(p_id text, p_action text, p_version int, p_name text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare t public.community_tracks;
begin
  if not public.is_admin() then raise exception 'admins only' using errcode = '42501'; end if;
  select * into t from public.community_tracks where id = p_id for update;
  if t.id is null or t.status = 'removed' then return false; end if;
  if p_action in ('approve', 'skip') and (t.latest <> p_version or t.name <> p_name) then return false; end if;
  if p_action = 'approve' then
    update public.community_tracks set status = 'listed', approved_version = p_version, approved_name = p_name,
      approved_at = case when status = 'listed' then approved_at else now() end, reviewed_version = p_version, reviewed_name = p_name where id = p_id;
  elsif p_action = 'skip' then
    update public.community_tracks set reviewed_version = p_version, reviewed_name = p_name where id = p_id;
  elsif p_action = 'hide' then
    update public.community_tracks set status = 'link', reviewed_version = p_version, reviewed_name = p_name where id = p_id;
  elsif p_action = 'remove' then
    update public.community_tracks set status = 'removed', name_locked = true, updated_at = now() where id = p_id;
  else raise exception 'unknown action'; end if;
  return true;
end $$;
revoke all on function public.community_decide from public, anon;
grant execute on function public.community_decide to authenticated;

-- As before, but the approved version of a listed track goes by the name an admin approved, not a newer one.
create or replace function public.community_track(p_link text default null, p_id text default null, p_version int default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'link', t.link, 'name', n.name, 'by', p.display_name, 'version', v.version, 'latest', v.version = t.latest,
    'spec', v.spec || jsonb_build_object('name', n.name), 'outline', v.outline, 'length_m', v.length_m, 'corners', v.corners)
  from public.community_tracks t
  join public.profiles p on p.id = t.owner
  join public.community_track_versions v on v.track = t.id and v.version = coalesce(p_version, t.latest)
  cross join lateral (select case when t.status = 'listed' and not t.name_locked and p_version = t.approved_version then t.approved_name else t.name end as name) n
  where t.status <> 'removed'
    and t.id = coalesce(p_id, (select l.track from public.community_track_links l where l.link = p_link))
$$;
