-- Tracks made by players with the creator kit. Written only by the creator function (service role). A track keeps one id
-- for life, and laps belong to c-<id>-v<version>, so its name and link can change without touching the leaderboard.
-- A published version's road never changes.

create table public.community_tracks (
  id text primary key check (id ~ '^[a-z0-9]{10}$'),
  owner uuid not null references public.profiles (id) on delete cascade,
  name text not null,
  link text not null, -- the current one, also in community_track_links
  name_locked boolean not null default false, -- a moderator chose the name or removed the track
  latest int not null default 1,
  -- link: anyone with the link; listed: also shown in the game; removed: gone, by its maker or a moderator.
  status text not null default 'link' check (status in ('link', 'listed', 'removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index community_tracks_owner_idx on public.community_tracks (owner, updated_at desc);

-- Every link a track has had. Old ones keep working and can't be taken by another track.
create table public.community_track_links (
  link text primary key check (link ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(link) between 3 and 32),
  track text not null references public.community_tracks (id) on delete cascade
);
create index community_track_links_track_idx on public.community_track_links (track);

create table public.community_track_versions (
  track text not null references public.community_tracks (id) on delete cascade,
  version int not null,
  spec jsonb not null,
  outline int[] not null, -- x, z pairs in 0..1000, for link previews
  length_m int not null,
  corners int not null,
  min_lap_ms int not null,
  created_at timestamptz not null default now(),
  primary key (track, version)
);

-- Creator kit sign-in: the kit shows a code, the player approves it in the game, the kit collects a token once.
-- Only hashes are kept.
create table public.creator_links (
  code text primary key,
  secret_hash text not null unique,
  user_id uuid references auth.users on delete cascade,
  expires_at timestamptz not null
);
create table public.creator_tokens (
  token_hash text primary key,
  user_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);
create index creator_tokens_user_idx on public.creator_tokens (user_id);

-- No policies: service role only. Players read tracks through community_track().
alter table public.community_tracks enable row level security;
alter table public.community_track_links enable row level security;
alter table public.community_track_versions enable row level security;
alter table public.creator_links enable row level security;
alter table public.creator_tokens enable row level security;
revoke all on public.community_tracks, public.community_track_links, public.community_track_versions, public.creator_links, public.creator_tokens from anon, authenticated;

-- One shared track, by any link it has had or by id; the latest version unless one is given. Null when there is none.
-- The current name replaces the one in the published description.
create function public.community_track(p_link text default null, p_id text default null, p_version int default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'link', t.link, 'name', t.name, 'by', p.display_name, 'version', v.version, 'latest', v.version = t.latest,
    'spec', v.spec || jsonb_build_object('name', t.name), 'outline', v.outline, 'length_m', v.length_m, 'corners', v.corners)
  from public.community_tracks t
  join public.profiles p on p.id = t.owner
  join public.community_track_versions v on v.track = t.id and v.version = coalesce(p_version, t.latest)
  where t.status <> 'removed'
    and t.id = coalesce(p_id, (select l.track from public.community_track_links l where l.link = p_link))
$$;
revoke all on function public.community_track from public;
grant execute on function public.community_track to anon, authenticated, service_role;

-- Whether a player could use this link for a new track: nobody has it, or only a track they took down themselves.
create function public.track_link_free(p_link text, p_owner uuid default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.community_track_links l join public.community_tracks t on t.id = l.track
    where l.link = p_link and (p_owner is null or t.owner <> p_owner or t.status <> 'removed' or t.name_locked))
$$;

-- Gives a track a link, or fails with unique_violation when another track has it.
create function public.claim_track_link(p_track text, p_link text)
returns void language plpgsql security definer set search_path = '' as $$
declare who uuid;
begin
  insert into public.community_track_links (link, track) values (p_link, p_track) on conflict (link) do nothing;
  if exists (select 1 from public.community_track_links where link = p_link and track = p_track) then return; end if;
  select owner into who from public.community_tracks where id = p_track;
  if not public.track_link_free(p_link, who) then raise exception 'name taken' using errcode = '23505'; end if;
  update public.community_track_links set track = p_track where link = p_link;
end $$;

-- A new track (p_link is its new link), or the next version of one the player owns (p_link is any link it has had).
create function public.publish_community_track(p_owner uuid, p_new_id text, p_link text, p_name text, p_spec jsonb, p_outline int[], p_length int, p_corners int, p_min_lap int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.community_tracks;
begin
  if p_new_id is not null then
    insert into public.community_tracks (id, owner, name, link) values (p_new_id, p_owner, p_name, p_link) returning * into t;
    perform public.claim_track_link(t.id, p_link);
  else
    update public.community_tracks set latest = latest + 1, updated_at = now()
      where id = (select track from public.community_track_links where link = p_link) and owner = p_owner and status <> 'removed' returning * into t;
    if t.id is null then raise exception 'not your track' using errcode = 'P0002'; end if;
  end if;
  insert into public.community_track_versions (track, version, spec, outline, length_m, corners, min_lap_ms)
    values (t.id, t.latest, p_spec, p_outline, p_length, p_corners, p_min_lap);
  return jsonb_build_object('link', t.link, 'name', t.name, 'version', t.latest);
end $$;

-- Changes a track's name and link; laps, versions and old links stay. Without p_owner a moderator is doing it, and the
-- maker can't change the name after that.
create function public.rename_community_track(p_link text, p_name text, p_new_link text, p_owner uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
declare t public.community_tracks;
begin
  select * into t from public.community_tracks where id = (select track from public.community_track_links where link = p_link) for update;
  if t.id is null or (p_owner is not null and (t.owner <> p_owner or t.status = 'removed')) then raise exception 'not your track' using errcode = 'P0002'; end if;
  if p_owner is not null and t.name_locked then raise exception 'name locked' using errcode = 'P0003'; end if;
  perform public.claim_track_link(t.id, p_new_link);
  if p_owner is not null and (select count(*) from public.community_track_links where track = t.id) > 5 then
    raise exception 'too many names' using errcode = 'P0004';
  end if;
  update public.community_tracks set name = p_name, link = p_new_link, name_locked = name_locked or p_owner is null, updated_at = now() where id = t.id;
  return p_new_link;
end $$;

revoke all on function public.track_link_free, public.claim_track_link, public.publish_community_track, public.rename_community_track from public, anon, authenticated;
grant execute on function public.track_link_free, public.publish_community_track, public.rename_community_track to service_role;
