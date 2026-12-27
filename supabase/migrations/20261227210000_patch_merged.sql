-- Players merged into another: their old sessions must not start a new profile that nothing leads to.
create table public.patch_merged (user_id uuid primary key references auth.users (id) on delete cascade);
alter table public.patch_merged enable row level security;
revoke all on public.patch_merged from anon, authenticated;
create function public.refuse_merged_profile() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.patch_merged m where m.user_id = new.id) then
    raise exception 'this player was merged into another' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.refuse_merged_profile from public, anon, authenticated;
create trigger profiles_refuse_merged before insert on public.profiles for each row execute function public.refuse_merged_profile();
-- Merged before this: made on patch, no longer linked, no profile.
insert into public.patch_merged (user_id)
  select u.id from auth.users u where public.patch_only(u.id)
    and not exists (select 1 from public.patch_links l where l.user_id = u.id)
    and not exists (select 1 from public.profiles p where p.id = u.id);

-- Same as before, plus the old player is marked as merged and their published tracks move.
create or replace function public.link_patch_player(p_player text, p_user uuid, p_confirm boolean, p_merge boolean)
returns json language plpgsql security definer set search_path = '' as $$
declare
  old uuid;
  old_name text;
  n int := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('patch_link:' || p_player, 0));
  select l.user_id into old from public.patch_links l where l.player_id = p_player for update;
  if old = p_user then return json_build_object('state', 'linked'); end if;
  if exists (select 1 from public.patch_links l where l.user_id = p_user) then return json_build_object('state', 'other'); end if;
  if old is null then
    if p_confirm then insert into public.patch_links (player_id, user_id) values (p_player, p_user); end if;
    return json_build_object('state', 'free', 'done', p_confirm);
  end if;
  if not public.patch_only(old) then return json_build_object('state', 'taken'); end if;

  select count(*) into n from public.laps l where l.user_id = old and l.status = 'accepted';
  if not (p_confirm and p_merge) then return json_build_object('state', 'merge', 'laps', n, 'done', false); end if;

  update public.patch_links set user_id = p_user, created_at = now() where player_id = p_player;
  insert into public.patch_merged (user_id) values (old) on conflict do nothing;
  select p.display_name into old_name from public.profiles p where p.id = old for update;
  if old_name is not null then
    -- A player who never chose a name takes the one from patch (names are unique, so the old one lets go first).
    if not exists (select 1 from public.profiles p where p.id = p_user) then
      update public.profiles set display_name = left('x' || replace(gen_random_uuid()::text, '-', ''), 16) where id = old;
      insert into public.profiles (id, display_name) values (p_user, old_name);
    end if;
    update public.laps set user_id = p_user where user_id = old;
    insert into public.best_laps (track, sim_version, user_id, lap_id, time_ms, sectors_ms, device, created_at)
      select track, sim_version, p_user, lap_id, time_ms, sectors_ms, device, created_at from public.best_laps where user_id = old
      on conflict (track, sim_version, user_id) do update
        set lap_id = excluded.lap_id, time_ms = excluded.time_ms, sectors_ms = excluded.sectors_ms, device = excluded.device, created_at = excluded.created_at
        where excluded.time_ms < public.best_laps.time_ms;
    insert into public.best_laps_by_input (track, sim_version, input, user_id, lap_id, time_ms, device, created_at)
      select track, sim_version, input, p_user, lap_id, time_ms, device, created_at from public.best_laps_by_input where user_id = old
      on conflict (track, sim_version, input, user_id) do update
        set lap_id = excluded.lap_id, time_ms = excluded.time_ms, device = excluded.device, created_at = excluded.created_at
        where excluded.time_ms < public.best_laps_by_input.time_ms;
    insert into public.daily_best (day, user_id, track, sim_version, lap_id, time_ms, device, created_at)
      select day, p_user, track, sim_version, lap_id, time_ms, device, created_at from public.daily_best where user_id = old
      on conflict (day, user_id) do update
        set track = excluded.track, sim_version = excluded.sim_version, lap_id = excluded.lap_id, time_ms = excluded.time_ms, device = excluded.device, created_at = excluded.created_at
        where excluded.time_ms < public.daily_best.time_ms;
    update public.community_tracks set owner = p_user where owner = old; -- they go with the profile otherwise
    delete from public.profiles where id = old; -- off every board, and the name is free again
  end if;
  return json_build_object('state', 'merge', 'laps', n, 'done', true);
end $$;
revoke all on function public.link_patch_player from public, anon, authenticated;
grant execute on function public.link_patch_player to service_role;
