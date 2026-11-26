-- Buddy Tracker — initial schema.
--
-- Runs unmodified against a fresh Supabase project. To run it locally for
-- testing, apply supabase/tests/bootstrap_local.sql first; that file stubs the
-- parts of Supabase's `auth` schema this file depends on.
--
-- Verified by supabase/tests/rls_test.sql — see supabase/README.md.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table parties (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  invite_code text unique not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  -- Shared trip brief (any member may update via set_party_brief).
  brief_notes text check (brief_notes is null or length(brief_notes) <= 500),
  meet_at timestamptz,
  return_by timestamptz,
  emergency_contact_name text
    check (emergency_contact_name is null or length(trim(emergency_contact_name)) <= 80),
  emergency_contact_phone text
    check (emergency_contact_phone is null or length(trim(emergency_contact_phone)) <= 40)
);

create table memberships (
  party_id uuid not null references parties(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (length(trim(display_name)) between 1 and 40),
  role text not null default 'member' check (role in ('owner', 'member')),
  -- Lets a user go dark without leaving the party.
  is_sharing boolean not null default true,
  -- Quick status presets shared with the party (null = none).
  status text check (status is null or status in ('resting', 'at_camp', 'going_ahead', 'turning_back')),
  joined_at timestamptz not null default now(),
  -- Soft leave. A hard delete would orphan the current_positions row.
  left_at timestamptz,
  primary key (party_id, user_id)
);
create index memberships_user on memberships (user_id) where left_at is null;

create table current_positions (
  party_id uuid not null references parties(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  altitude double precision,
  altitude_source text check (altitude_source in ('barometer', 'gps')),
  -- Raw barometer reading. Buddy-to-buddy altitude difference comes from the
  -- pressure differential between two devices, which needs no sea-level
  -- reference; absolute altitude does, and we don't have one.
  pressure_hpa double precision,
  accuracy double precision,
  heading double precision,
  speed double precision,
  battery_level real check (battery_level between 0 and 1),
  updated_at timestamptz not null default now(),
  primary key (party_id, user_id)
);
create index current_positions_party on current_positions (party_id);

-- Append-only history, and the flush target for the offline queue. A backlog of
-- buffered pings cannot be replayed into a one-row-per-user table.
create table location_pings (
  id bigint generated always as identity primary key,
  party_id uuid not null references parties(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  altitude double precision,
  altitude_source text check (altitude_source in ('barometer', 'gps')),
  pressure_hpa double precision,
  -- Device clock at fix time, NOT insert time. A ping flushed an hour late must
  -- not claim to be current.
  recorded_at timestamptz not null
);
create index location_pings_party_time on location_pings (party_id, recorded_at desc);
create index location_pings_user on location_pings (user_id);

create table sos_events (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references parties(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('manual', 'no_movement', 'off_grid_relay')),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index sos_events_party_time on sos_events (party_id, created_at desc);

-- Replaces an acknowledged_by uuid[] column. An array is a read-modify-write
-- race (two acks in the same second lose one) and under RLS any member could
-- rewrite the whole array, including deleting someone else's ack.
create table sos_acknowledgements (
  sos_event_id uuid not null references sos_events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  acked_at timestamptz not null default now(),
  primary key (sos_event_id, user_id)
);

create table messages (
  id bigint generated always as identity primary key,
  party_id uuid not null references parties(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  text text not null check (length(text) between 1 and 2000),
  type text not null default 'free_text' check (type in ('free_text', 'preset', 'system')),
  created_at timestamptz not null default now()
);
create index messages_party_time on messages (party_id, created_at desc);

-- Directed invites to a known Trailmates user (past hiking buddy). Not a
-- guessable public code — car-park joins still use parties.invite_code.
create table party_invites (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references parties(id) on delete cascade,
  inviter_id uuid not null references auth.users(id) on delete cascade,
  invitee_id uuid not null references auth.users(id) on delete cascade,
  -- Denormalised so invitees (not yet members) can render the card under RLS.
  party_name text not null default 'Trip',
  inviter_name text not null default 'Someone',
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  expires_at timestamptz not null default (now() + interval '48 hours'),
  constraint party_invites_not_self check (inviter_id <> invitee_id)
);
create unique index party_invites_pending_unique
  on party_invites (party_id, invitee_id)
  where status = 'pending';
create index party_invites_invitee_pending
  on party_invites (invitee_id, created_at desc)
  where status = 'pending';
create index party_invites_party on party_invites (party_id, created_at desc);

-- Who has opened chat and seen a message. Junction table (not an array) so two
-- readers in the same second don't clobber each other under RLS.
create table message_reads (
  message_id bigint not null references messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  party_id uuid not null references parties(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index message_reads_party on message_reads (party_id, read_at desc);
create index message_reads_message on message_reads (message_id);

create table watch_links (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references parties(id) on delete cascade,
  code text unique not null,
  notify_on_sos boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  -- Turning "share progress" off must be instant, not a wait for expiry.
  revoked_at timestamptz
);
create index watch_links_party on watch_links (party_id);

create table map_markers (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references parties(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  type text not null check (type in (
    'hazard', 'water', 'camp', 'viewpoint',
    'meet_here', 'cars', 'summit', 'bail_out'
  )),
  -- Party-visible note. Null when the author hid the note (see private notes).
  note text check (note is null or length(note) <= 200),
  note_hidden boolean not null default false,
  -- Storage path in bucket marker-images, e.g. {party_id}/{marker_id}.jpg
  image_path text,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  created_at timestamptz not null default now(),
  -- When set on meet_here, this pin is an active party rally.
  rally_at timestamptz
);
create index map_markers_party on map_markers (party_id);

-- App-wide community pins (camps, water, etc.) — any signed-in user can read nearby.
create table community_markers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in (
    'hazard', 'water', 'camp', 'viewpoint',
    'meet_here', 'cars', 'summit', 'bail_out'
  )),
  note text check (note is null or length(note) <= 200),
  image_path text,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  created_at timestamptz not null default now()
);
create index community_markers_geo on community_markers (lat, lng);
create index community_markers_user on community_markers (user_id);

-- Public profile (name + avatar) for map pins.
create table profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (length(trim(display_name)) between 1 and 40),
  avatar_path text,
  updated_at timestamptz not null default now()
);

-- Shared GPX / planned route overlays for the whole party.
create table route_overlays (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references parties(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  coordinates jsonb not null,
  created_at timestamptz not null default now(),
  constraint route_overlays_coords_array check (jsonb_typeof(coordinates) = 'array')
);
create index route_overlays_party on route_overlays (party_id);

-- Author-only note text when note_hidden. Cascades with the marker.
create table map_marker_private_notes (
  marker_id uuid primary key references map_markers(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  note text not null check (length(note) <= 200)
);

create table push_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  expo_push_token text not null,
  updated_at timestamptz not null default now()
);

-- Written only by join_party(). No client ever reads or writes this.
create table join_attempts (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete cascade,
  invite_code text,
  succeeded boolean not null,
  attempted_at timestamptz not null default now()
);
create index join_attempts_user_time on join_attempts (user_id, attempted_at desc);
create index join_attempts_code_time on join_attempts (invite_code, attempted_at desc);

-- ---------------------------------------------------------------------------
-- Security definer helpers
--
-- A policy ON memberships that queries memberships recurses; Postgres raises
-- "infinite recursion detected in policy for relation memberships". These
-- functions are security definer, so their inner queries bypass RLS and break
-- the cycle. Every policy in this file goes through them.
-- ---------------------------------------------------------------------------

create or replace function public.is_party_member(p_party_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from memberships
    where party_id = p_party_id
      and user_id = auth.uid()
      and left_at is null
  );
$$;

create or replace function public.is_party_owner(p_party_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from memberships
    where party_id = p_party_id
      and user_id = auth.uid()
      and role = 'owner'
      and left_at is null
  );
$$;

create or replace function public.is_member_sharing(p_party_id uuid, p_user_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from memberships
    where party_id = p_party_id
      and user_id = p_user_id
      and left_at is null
      and is_sharing
  );
$$;

create or replace function public.sos_event_party(p_sos_event_id uuid)
returns uuid
language sql
security definer
set search_path = public
stable
as $$
  select party_id from sos_events where id = p_sos_event_id;
$$;

create or replace function public.message_party(p_message_id bigint)
returns uuid
language sql
security definer
set search_path = public
stable
as $$
  select party_id from messages where id = p_message_id;
$$;

-- ---------------------------------------------------------------------------
-- Invite codes
--
-- A leaked or guessed invite_code grants full party membership: everyone's live
-- position, chat write access, and the ability to fire a fake SOS. That is a
-- higher-value target than a watch link, so it gets real entropy.
--
-- Crockford base32 omits I, L, O and U, so a code read aloud over the wind has
-- no ambiguous characters. 8 chars = 40 bits, paired with a short default
-- expiry and the rate limiting in join_party().
-- ---------------------------------------------------------------------------

create or replace function public.generate_invite_code(p_length int default 8)
returns text
language plpgsql
set search_path = public, extensions
as $$
declare
  v_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_bytes bytea := gen_random_bytes(p_length);
  v_out text := '';
  i int;
begin
  -- 256 is an exact multiple of 32, so the modulo introduces no bias.
  for i in 0 .. p_length - 1 loop
    v_out := v_out || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPCs
--
-- There is deliberately no client-facing insert policy on parties or
-- memberships. Joining is a chicken-and-egg — to insert your membership row you
-- would have to already be a member — so both go through security definer
-- functions instead.
-- ---------------------------------------------------------------------------

create or replace function public.create_party(
  p_name text,
  p_display_name text,
  p_expires_in interval default interval '48 hours'
)
returns table (party_id uuid, invite_code text)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_code text;
  v_id uuid;
  v_attempt int := 0;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_code := public.generate_invite_code(8);
    begin
      insert into parties (name, invite_code, created_by, expires_at)
      values (p_name, v_code, auth.uid(), now() + p_expires_in)
      returning id into v_id;
      exit;
    exception when unique_violation then
      if v_attempt >= 5 then
        raise exception 'could_not_generate_invite_code';
      end if;
    end;
  end loop;

  insert into memberships (party_id, user_id, display_name, role)
  values (v_id, auth.uid(), p_display_name, 'owner');

  return query select v_id, v_code;
end;
$$;

-- Returns a status rather than raising, on purpose: raising would abort the
-- transaction and roll back the join_attempts row that the rate limiter depends
-- on. It also spares the client parsing error strings.
--
-- status: 'joined' | 'invalid_or_expired_code' | 'rate_limited' | 'not_authenticated'
create or replace function public.join_party(p_invite_code text, p_display_name text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(trim(p_invite_code));
  v_party_id uuid;
  v_recent_failures int;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'not_authenticated');
  end if;

  -- Per-user and per-code. Anonymous sign-in makes accounts free, so per-IP
  -- limiting still has to happen at the Edge Function layer — the database
  -- cannot see the caller's address.
  select count(*) into v_recent_failures
  from join_attempts
  where succeeded = false
    and attempted_at > now() - interval '15 minutes'
    and (user_id = v_uid or invite_code = v_code);

  if v_recent_failures >= 10 then
    insert into join_attempts (user_id, invite_code, succeeded)
    values (v_uid, v_code, false);
    return jsonb_build_object('status', 'rate_limited');
  end if;

  select id into v_party_id
  from parties
  where invite_code = v_code
    and (expires_at is null or expires_at > now());

  if v_party_id is null then
    insert into join_attempts (user_id, invite_code, succeeded)
    values (v_uid, v_code, false);
    return jsonb_build_object('status', 'invalid_or_expired_code');
  end if;

  insert into memberships (party_id, user_id, display_name)
  values (v_party_id, v_uid, p_display_name)
  on conflict (party_id, user_id) do update
    set display_name = excluded.display_name,
        left_at = null;

  insert into join_attempts (user_id, invite_code, succeeded)
  values (v_uid, v_code, true);

  return jsonb_build_object('status', 'joined', 'party_id', v_party_id);
end;
$$;

create or replace function public.leave_party(p_party_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  update memberships set left_at = now()
  where party_id = p_party_id and user_id = v_uid and left_at is null;

  -- Leaving stops sharing immediately rather than leaving a stale pin on the map.
  delete from current_positions where party_id = p_party_id and user_id = v_uid;
end;
$$;

create or replace function public.invite_to_party(p_party_id uuid, p_invitee_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_party_name text;
  v_inviter_name text;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'not_authenticated');
  end if;

  if p_invitee_id is null or p_invitee_id = v_uid then
    return jsonb_build_object('status', 'invalid_invitee');
  end if;

  if not public.is_party_member(p_party_id) then
    return jsonb_build_object('status', 'not_a_member');
  end if;

  select name into v_party_name from parties
  where id = p_party_id
    and (expires_at is null or expires_at > now());
  if v_party_name is null then
    return jsonb_build_object('status', 'party_unavailable');
  end if;

  if exists (
    select 1 from memberships
    where party_id = p_party_id and user_id = p_invitee_id and left_at is null
  ) then
    return jsonb_build_object('status', 'already_member');
  end if;

  select display_name into v_inviter_name
  from memberships
  where party_id = p_party_id and user_id = v_uid and left_at is null;

  v_inviter_name := coalesce(v_inviter_name, 'Someone');

  insert into party_invites (party_id, inviter_id, invitee_id, party_name, inviter_name)
  values (p_party_id, v_uid, p_invitee_id, v_party_name, v_inviter_name)
  on conflict (party_id, invitee_id) where status = 'pending'
  do update set
    inviter_id = excluded.inviter_id,
    party_name = excluded.party_name,
    inviter_name = excluded.inviter_name,
    created_at = now(),
    expires_at = now() + interval '48 hours',
    responded_at = null
  returning id into v_id;

  return jsonb_build_object(
    'status', 'invited',
    'invite_id', v_id,
    'party_name', v_party_name,
    'inviter_name', v_inviter_name
  );
end;
$$;

create or replace function public.respond_party_invite(p_invite_id uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_inv party_invites%rowtype;
  v_party parties%rowtype;
  v_display text;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'not_authenticated');
  end if;

  select * into v_inv from party_invites where id = p_invite_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  if v_inv.invitee_id <> v_uid then
    return jsonb_build_object('status', 'forbidden');
  end if;

  if v_inv.status <> 'pending' then
    return jsonb_build_object('status', 'not_pending', 'invite_status', v_inv.status);
  end if;

  if v_inv.expires_at is not null and v_inv.expires_at <= now() then
    update party_invites set status = 'expired', responded_at = now() where id = v_inv.id;
    return jsonb_build_object('status', 'expired');
  end if;

  if not p_accept then
    update party_invites
    set status = 'declined', responded_at = now()
    where id = v_inv.id;
    return jsonb_build_object('status', 'declined');
  end if;

  select * into v_party from parties where id = v_inv.party_id;
  if not found or (v_party.expires_at is not null and v_party.expires_at <= now()) then
    update party_invites set status = 'expired', responded_at = now() where id = v_inv.id;
    return jsonb_build_object('status', 'party_unavailable');
  end if;

  select coalesce(
    (select display_name from profiles where user_id = v_uid),
    (select display_name from memberships where user_id = v_uid order by joined_at desc limit 1),
    'Buddy'
  ) into v_display;

  insert into memberships (party_id, user_id, display_name)
  values (v_inv.party_id, v_uid, v_display)
  on conflict (party_id, user_id) do update
    set display_name = excluded.display_name,
        left_at = null;

  update party_invites
  set status = 'accepted', responded_at = now()
  where id = v_inv.id;

  update party_invites
  set status = 'cancelled', responded_at = now()
  where party_id = v_inv.party_id
    and invitee_id = v_uid
    and status = 'pending'
    and id <> v_inv.id;

  return jsonb_build_object(
    'status', 'accepted',
    'party_id', v_party.id,
    'invite_code', v_party.invite_code,
    'party_name', v_party.name
  );
end;
$$;

-- Trip brief: any member may update (parties UPDATE policy is owner-only).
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

-- The Profile "delete my data" path. Must actually work — this is continuous
-- location history on UK users.
create or replace function public.delete_my_data()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_pings bigint;
  v_messages bigint;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select count(*) into v_pings from location_pings where user_id = v_uid;
  select count(*) into v_messages from messages where user_id = v_uid;

  delete from location_pings where user_id = v_uid;
  delete from current_positions where user_id = v_uid;
  delete from sos_acknowledgements where user_id = v_uid;
  delete from message_reads where user_id = v_uid;
  delete from party_invites where inviter_id = v_uid or invitee_id = v_uid;
  delete from map_markers where user_id = v_uid;
  delete from community_markers where user_id = v_uid;
  delete from profiles where user_id = v_uid;
  delete from messages where user_id = v_uid;
  delete from push_tokens where user_id = v_uid;
  delete from sos_events where user_id = v_uid;
  delete from memberships where user_id = v_uid;

  -- Parties this user created that nobody is left in. Cascades take the rest.
  delete from parties p
  where p.created_by = v_uid
    and not exists (select 1 from memberships m where m.party_id = p.id);

  return jsonb_build_object(
    'status', 'deleted',
    'location_pings', v_pings,
    'messages', v_messages
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Retention
--
-- Scheduling lives in supabase/cron.sql so this file stays runnable without the
-- pg_cron extension. expires_at is worthless unless something enforces it.
-- ---------------------------------------------------------------------------

create or replace function public.purge_old_location_pings(p_retain_days int default 30)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare v_deleted bigint;
begin
  delete from location_pings
  where recorded_at < now() - make_interval(days => p_retain_days);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

create or replace function public.purge_expired_parties(p_grace interval default interval '7 days')
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare v_deleted bigint;
begin
  delete from parties
  where expires_at is not null
    and expires_at < now() - p_grace;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

create or replace function public.purge_old_join_attempts()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare v_deleted bigint;
begin
  delete from join_attempts where attempted_at < now() - interval '24 hours';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- The SOS system chat message comes from the database, not from clients. If
-- every subscribed client posted it, a five-person party would get five
-- identical messages — and nobody would post it at all if every app happened to
-- be backgrounded, which is the normal case for an SOS.
create or replace function public.sos_system_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  select display_name into v_name
  from memberships
  where party_id = new.party_id and user_id = new.user_id;

  insert into messages (party_id, user_id, text, type)
  values (new.party_id, new.user_id,
          coalesce(v_name, 'Someone') || ' triggered an SOS', 'system');

  return new;
end;
$$;

create trigger sos_posts_system_message
  after insert on sos_events
  for each row execute function public.sos_system_message();

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger current_positions_touch
  before insert or update on current_positions
  for each row execute function public.touch_updated_at();

create trigger push_tokens_touch
  before insert or update on push_tokens
  for each row execute function public.touch_updated_at();

-- What a client may change on a membership row directly. RLS decides which rows
-- may be updated but cannot compare OLD with NEW, so without this any member
-- could set role = 'owner' on their own row, and a removed member could clear
-- their own left_at.
--
-- Deliberately NOT security definer: current_user is then `authenticated` for a
-- direct client write and the function owner inside join_party() /
-- leave_party() / respond_party_invite(), which stay trusted.
create or replace function public.guard_membership_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if new.party_id is distinct from old.party_id
     or new.user_id is distinct from old.user_id
     or new.joined_at is distinct from old.joined_at then
    raise exception 'membership identity columns cannot be changed'
      using errcode = '42501';
  end if;

  if new.role is distinct from old.role then
    raise exception 'membership role cannot be changed directly'
      using errcode = '42501';
  end if;

  -- Leaving (null -> timestamp) is fine. Coming back goes through join_party().
  if old.left_at is not null and new.left_at is distinct from old.left_at then
    raise exception 'rejoining goes through join_party()'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger memberships_guard_update
  before update on memberships
  for each row execute function public.guard_membership_update();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table parties               enable row level security;
alter table memberships           enable row level security;
alter table current_positions     enable row level security;
alter table location_pings        enable row level security;
alter table sos_events            enable row level security;
alter table sos_acknowledgements  enable row level security;
alter table messages              enable row level security;
alter table message_reads         enable row level security;
alter table party_invites         enable row level security;
alter table watch_links           enable row level security;
alter table map_markers           enable row level security;
alter table community_markers     enable row level security;
alter table profiles              enable row level security;
alter table route_overlays        enable row level security;
alter table map_marker_private_notes enable row level security;
alter table push_tokens           enable row level security;
alter table join_attempts         enable row level security;

-- parties: readable by members. Created via create_party(), so no insert policy.
create policy parties_select on parties
  for select using (public.is_party_member(id));
create policy parties_update on parties
  for update using (public.is_party_owner(id)) with check (public.is_party_owner(id));
create policy parties_delete on parties
  for delete using (public.is_party_owner(id));

-- memberships: no self-insert policy. All joins go through join_party().
create policy memberships_select on memberships
  for select using (public.is_party_member(party_id));
create policy memberships_update_self on memberships
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy memberships_update_by_owner on memberships
  for update using (public.is_party_owner(party_id)) with check (public.is_party_owner(party_id));

-- current_positions: a member who has paused sharing disappears from everyone
-- else's map, but can still see their own row.
create policy current_positions_select on current_positions
  for select using (
    public.is_party_member(party_id)
    and (user_id = auth.uid() or public.is_member_sharing(party_id, user_id))
  );
create policy current_positions_insert on current_positions
  for insert with check (user_id = auth.uid() and public.is_party_member(party_id));
create policy current_positions_update on current_positions
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy current_positions_delete on current_positions
  for delete using (user_id = auth.uid());

-- location_pings: own rows only. Opening this up to the whole party is the v2
-- breadcrumb-trail feature and should be a deliberate decision, not a default —
-- it is every member's full movement history.
create policy location_pings_select_own on location_pings
  for select using (user_id = auth.uid());
create policy location_pings_insert on location_pings
  for insert with check (user_id = auth.uid() and public.is_party_member(party_id));
create policy location_pings_delete_own on location_pings
  for delete using (user_id = auth.uid());

-- sos_events
create policy sos_events_select on sos_events
  for select using (public.is_party_member(party_id));
create policy sos_events_insert on sos_events
  for insert with check (user_id = auth.uid() and public.is_party_member(party_id));
create policy sos_events_resolve on sos_events
  for update using (user_id = auth.uid() or public.is_party_owner(party_id))
  with check (user_id = auth.uid() or public.is_party_owner(party_id));

-- sos_acknowledgements: insert-only from clients, always as yourself.
create policy sos_acks_select on sos_acknowledgements
  for select using (public.is_party_member(public.sos_event_party(sos_event_id)));
create policy sos_acks_insert on sos_acknowledgements
  for insert with check (
    user_id = auth.uid()
    and public.is_party_member(public.sos_event_party(sos_event_id))
  );

-- messages: 'system' is reserved for the SOS trigger.
create policy messages_select on messages
  for select using (public.is_party_member(party_id));
create policy messages_insert on messages
  for insert with check (
    user_id = auth.uid()
    and public.is_party_member(party_id)
    and type in ('free_text', 'preset')
  );

-- message_reads: insert-only from clients, always as yourself.
create policy message_reads_select on message_reads
  for select using (public.is_party_member(party_id));
create policy message_reads_insert on message_reads
  for insert with check (
    user_id = auth.uid()
    and public.is_party_member(party_id)
    and party_id = public.message_party(message_id)
  );

-- party_invites: read for invitee/inviter/party; writes only via RPCs.
create policy party_invites_select on party_invites
  for select using (
    invitee_id = auth.uid()
    or inviter_id = auth.uid()
    or public.is_party_member(party_id)
  );

-- watch_links: owner-only, and never reachable by anon. Watch mode goes through
-- the get-party-watch-data Edge Function using the service role, so that a code
-- cannot be brute-forced against the table.
create policy watch_links_select on watch_links
  for select using (public.is_party_owner(party_id));
create policy watch_links_insert on watch_links
  for insert with check (public.is_party_owner(party_id));
create policy watch_links_update on watch_links
  for update using (public.is_party_owner(party_id)) with check (public.is_party_owner(party_id));
create policy watch_links_delete on watch_links
  for delete using (public.is_party_owner(party_id));

-- map_markers
create policy map_markers_select on map_markers
  for select using (public.is_party_member(party_id));
create policy map_markers_insert on map_markers
  for insert with check (user_id = auth.uid() and public.is_party_member(party_id));
create policy map_markers_update on map_markers
  for update using (user_id = auth.uid() or public.is_party_owner(party_id))
  with check (user_id = auth.uid() or public.is_party_owner(party_id));
create policy map_markers_delete on map_markers
  for delete using (user_id = auth.uid() or public.is_party_owner(party_id));

-- community_markers (app-wide)
create policy community_markers_select on community_markers
  for select to authenticated using (true);
create policy community_markers_insert on community_markers
  for insert to authenticated with check (user_id = auth.uid());
create policy community_markers_delete on community_markers
  for delete to authenticated using (user_id = auth.uid());

-- profiles (name + avatar)
create policy profiles_select on profiles
  for select to authenticated using (true);
create policy profiles_insert on profiles
  for insert to authenticated with check (user_id = auth.uid());
create policy profiles_update on profiles
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- route_overlays (shared GPX)
create policy route_overlays_select on route_overlays
  for select using (public.is_party_member(party_id));
create policy route_overlays_insert on route_overlays
  for insert with check (user_id = auth.uid() and public.is_party_member(party_id));
create policy route_overlays_delete on route_overlays
  for delete using (user_id = auth.uid() or public.is_party_owner(party_id));

-- Private marker notes: author only (never leak via party select).
create policy map_marker_private_notes_select on map_marker_private_notes
  for select using (user_id = auth.uid());
create policy map_marker_private_notes_insert on map_marker_private_notes
  for insert with check (user_id = auth.uid());
create policy map_marker_private_notes_update on map_marker_private_notes
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy map_marker_private_notes_delete on map_marker_private_notes
  for delete using (user_id = auth.uid());

-- push_tokens: strictly your own.
create policy push_tokens_all on push_tokens
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- join_attempts: no policies at all. Only join_party() touches it, and that is
-- security definer so it bypasses RLS.

-- ---------------------------------------------------------------------------
-- Grants
--
-- Tighter than Supabase's defaults on purpose: anon gets nothing. An anonymous
-- session upgrades to `authenticated` on sign-in, and the watch viewer never
-- holds a Supabase client at all.
-- ---------------------------------------------------------------------------

revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;

grant usage on schema public to anon, authenticated;

grant select, insert, update, delete on
  parties, memberships, current_positions, location_pings, sos_events,
  sos_acknowledgements, messages, message_reads, watch_links, map_markers, route_overlays,
  map_marker_private_notes, push_tokens, community_markers, profiles
to authenticated;

grant select on party_invites to authenticated;

grant usage, select on all sequences in schema public to authenticated;

grant execute on function
  public.create_party(text, text, interval),
  public.join_party(text, text),
  public.leave_party(uuid),
  public.delete_my_data(),
  public.set_party_brief(uuid, text, timestamptz, timestamptz, text, text),
  public.is_party_member(uuid),
  public.is_party_owner(uuid),
  public.is_member_sharing(uuid, uuid),
  public.sos_event_party(uuid),
  public.message_party(bigint),
  public.invite_to_party(uuid, uuid),
  public.respond_party_invite(uuid, boolean)
to authenticated;

-- Retention and code generation are server-side only. `public` has to be named:
-- Postgres grants EXECUTE on every new function to PUBLIC, and revoking from
-- anon / authenticated alone leaves both roles able to call these through
-- /rest/v1/rpc — purge_expired_parties('-100 years') would delete every party.
revoke execute on function
  public.generate_invite_code(int),
  public.purge_old_location_pings(int),
  public.purge_expired_parties(interval),
  public.purge_old_join_attempts()
from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Realtime
--
-- Postgres Changes re-checks RLS per subscriber per message and does not scale
-- indefinitely. Fine for a handful of people per party; if parties get large,
-- move the position feed to Broadcast-from-database triggers.
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;

  foreach t in array array['current_positions', 'memberships', 'messages', 'message_reads', 'party_invites', 'map_markers', 'route_overlays', 'sos_events', 'sos_acknowledgements', 'parties']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
