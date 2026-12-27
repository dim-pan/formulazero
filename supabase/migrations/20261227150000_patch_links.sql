-- Which player each patch.gg account is. Written and read only by the patch-session function (service role).
create table public.patch_links (
  player_id text primary key,
  user_id uuid not null unique references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.patch_links enable row level security;
revoke all on public.patch_links from anon, authenticated;
grant select, insert, delete on public.patch_links to service_role;
