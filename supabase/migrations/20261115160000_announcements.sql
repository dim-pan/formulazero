-- In-game announcements: the game shows the newest live row; push with scripts/announce.ts.
create table public.announcements (
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 1 and 60),        -- banner headline
  summary text check (length(summary) <= 120),                       -- line under it
  body text check (length(body) <= 4000),                            -- modal text; blank lines split paragraphs
  image_url text check (image_url ~ '^(https://|/[^/])'),
  cta_label text check (length(cta_label) <= 30),
  cta_target text check (cta_target ~ '^(https://|/($|[^/])|game:[a-z]+(/[a-z0-9-]+)?$)'), -- link, /path or game:<action>
  platforms text[] not null default '{desktop,mobile}' check (platforms <@ '{desktop,mobile}' and cardinality(platforms) > 0),
  -- Targeting (null: everyone); several set: all must hold.
  tracks text[] check (cardinality(tracks) > 0),
  devices text[] check (devices <@ '{keyboard,gamepad,wheel,touch,phone}' and cardinality(devices) > 0),
  audience text check (audience in ('new', 'returning')),  -- returning: finished a lap before
  signed_in boolean,                                        -- true: saved to Google; false: anonymous
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null default now() + interval '7 days',    -- a week by default
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check ((cta_label is null) = (cta_target is null))
);
create index announcements_live_idx on public.announcements (starts_at desc, ends_at);
alter table public.announcements enable row level security;
-- Players read only what is live now; writes go through the service role or SQL.
create policy "live announcements are public" on public.announcements for select to anon, authenticated
  using (starts_at <= now() and ends_at > now());
