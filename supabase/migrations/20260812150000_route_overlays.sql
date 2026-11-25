-- Shared GPX / route overlays for the whole party.

create table if not exists public.route_overlays (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.parties(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  -- GeoJSON order: [[lng, lat], ...]
  coordinates jsonb not null,
  created_at timestamptz not null default now(),
  constraint route_overlays_coords_array check (jsonb_typeof(coordinates) = 'array')
);

create index if not exists route_overlays_party on public.route_overlays (party_id);

alter table public.route_overlays enable row level security;

create policy route_overlays_select on public.route_overlays
  for select using (public.is_party_member(party_id));

create policy route_overlays_insert on public.route_overlays
  for insert with check (
    public.is_party_member(party_id)
    and user_id = auth.uid()
  );

create policy route_overlays_delete on public.route_overlays
  for delete using (
    user_id = auth.uid()
    or public.is_party_owner(party_id)
  );

grant select, insert, delete on public.route_overlays to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'route_overlays'
    ) then
      alter publication supabase_realtime add table public.route_overlays;
    end if;
  end if;
end $$;
