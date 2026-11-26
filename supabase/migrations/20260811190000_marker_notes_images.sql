-- Marker notes can be hidden from the party (private to author).
-- Optional photo stored in Storage bucket marker-images.

alter table public.map_markers
  add column if not exists note_hidden boolean not null default false,
  add column if not exists image_path text;

-- When note_hidden, the shared note column stays null; author text lives here.
create table if not exists public.map_marker_private_notes (
  marker_id uuid primary key references public.map_markers(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  note text not null check (length(note) <= 200)
);

alter table public.map_marker_private_notes enable row level security;

create policy map_marker_private_notes_select on public.map_marker_private_notes
  for select using (user_id = auth.uid());
create policy map_marker_private_notes_insert on public.map_marker_private_notes
  for insert with check (user_id = auth.uid());
create policy map_marker_private_notes_update on public.map_marker_private_notes
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy map_marker_private_notes_delete on public.map_marker_private_notes
  for delete using (user_id = auth.uid());

grant select, insert, update, delete on public.map_marker_private_notes to authenticated;

-- Public-read bucket; paths are party_id/marker_id.ext (unguessable uuid).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'marker-images',
  'marker-images',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists marker_images_select on storage.objects;
drop policy if exists marker_images_insert on storage.objects;
drop policy if exists marker_images_update on storage.objects;
drop policy if exists marker_images_delete on storage.objects;

create policy marker_images_select on storage.objects
  for select using (bucket_id = 'marker-images');

create policy marker_images_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'marker-images'
    and (storage.foldername(name))[1] is not null
    and public.is_party_member(((storage.foldername(name))[1])::uuid)
  );

create policy marker_images_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'marker-images'
    and public.is_party_member(((storage.foldername(name))[1])::uuid)
  )
  with check (
    bucket_id = 'marker-images'
    and public.is_party_member(((storage.foldername(name))[1])::uuid)
  );

create policy marker_images_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'marker-images'
    and public.is_party_member(((storage.foldername(name))[1])::uuid)
  );
