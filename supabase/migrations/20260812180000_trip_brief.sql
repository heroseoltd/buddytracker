-- Shared trip brief on parties + rally_at on map markers.

alter table public.parties
  add column if not exists brief_notes text
    check (brief_notes is null or length(brief_notes) <= 500),
  add column if not exists meet_at timestamptz,
  add column if not exists return_by timestamptz,
  add column if not exists emergency_contact_name text
    check (emergency_contact_name is null or length(trim(emergency_contact_name)) <= 80),
  add column if not exists emergency_contact_phone text
    check (emergency_contact_phone is null or length(trim(emergency_contact_phone)) <= 40);

alter table public.map_markers
  add column if not exists rally_at timestamptz;

-- Any active member can replace the trip brief (parties UPDATE RLS stays owner-only).
-- Always sends a full snapshot: null clears that field.
create or replace function public.set_party_brief(
  p_party_id uuid,
  p_brief_notes text default null,
  p_meet_at timestamptz default null,
  p_return_by timestamptz default null,
  p_emergency_contact_name text default null,
  p_emergency_contact_phone text default null
)
returns public.parties
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.parties;
  v_notes text;
  v_name text;
  v_phone text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not public.is_party_member(p_party_id) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;

  v_notes := nullif(btrim(coalesce(p_brief_notes, '')), '');
  if v_notes is not null and char_length(v_notes) > 500 then
    raise exception 'brief_notes_too_long';
  end if;

  v_name := nullif(btrim(coalesce(p_emergency_contact_name, '')), '');
  if v_name is not null and char_length(v_name) > 80 then
    raise exception 'emergency_contact_name_too_long';
  end if;

  v_phone := nullif(btrim(coalesce(p_emergency_contact_phone, '')), '');
  if v_phone is not null and char_length(v_phone) > 40 then
    raise exception 'emergency_contact_phone_too_long';
  end if;

  update public.parties
  set
    brief_notes = v_notes,
    meet_at = p_meet_at,
    return_by = p_return_by,
    emergency_contact_name = v_name,
    emergency_contact_phone = v_phone
  where id = p_party_id
  returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.set_party_brief(
  uuid, text, timestamptz, timestamptz, text, text
) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'parties'
    ) then
      alter publication supabase_realtime add table public.parties;
    end if;
  end if;
end $$;
