-- Directed in-app trip invites (known Trailmates user ids only — not a public code).

create table if not exists public.party_invites (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.parties(id) on delete cascade,
  inviter_id uuid not null references auth.users(id) on delete cascade,
  invitee_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  expires_at timestamptz not null default (now() + interval '48 hours'),
  constraint party_invites_not_self check (inviter_id <> invitee_id)
);

create unique index if not exists party_invites_pending_unique
  on public.party_invites (party_id, invitee_id)
  where status = 'pending';

create index if not exists party_invites_invitee_pending
  on public.party_invites (invitee_id, created_at desc)
  where status = 'pending';

create index if not exists party_invites_party
  on public.party_invites (party_id, created_at desc);

alter table public.party_invites enable row level security;

drop policy if exists party_invites_select on public.party_invites;
create policy party_invites_select on public.party_invites
  for select using (
    invitee_id = auth.uid()
    or inviter_id = auth.uid()
    or public.is_party_member(party_id)
  );

-- Clients never insert/update directly — security definer RPCs only.
revoke insert, update, delete on public.party_invites from authenticated;
grant select on public.party_invites to authenticated;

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

  insert into party_invites (party_id, inviter_id, invitee_id)
  values (p_party_id, v_uid, p_invitee_id)
  on conflict (party_id, invitee_id) where status = 'pending'
  do update set
    inviter_id = excluded.inviter_id,
    created_at = now(),
    expires_at = now() + interval '48 hours',
    responded_at = null
  returning id into v_id;

  return jsonb_build_object(
    'status', 'invited',
    'invite_id', v_id,
    'party_name', v_party_name,
    'inviter_name', coalesce(v_inviter_name, 'Someone')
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

  -- Drop other pending invites for this person into the same party.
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

grant execute on function public.invite_to_party(uuid, uuid) to authenticated;
grant execute on function public.respond_party_invite(uuid, boolean) to authenticated;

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

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'party_invites'
    ) then
      alter publication supabase_realtime add table public.party_invites;
    end if;
  end if;
end $$;
