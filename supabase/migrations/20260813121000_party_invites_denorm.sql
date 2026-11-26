-- Invitees are not members yet, so they cannot read parties/memberships.
-- Keep display fields on the invite row itself.

alter table public.party_invites
  add column if not exists party_name text,
  add column if not exists inviter_name text;

update public.party_invites i
set
  party_name = coalesce(i.party_name, p.name, 'Trip'),
  inviter_name = coalesce(
    i.inviter_name,
    (select m.display_name from memberships m
     where m.party_id = i.party_id and m.user_id = i.inviter_id
     order by m.joined_at desc limit 1),
    'Someone'
  )
from parties p
where p.id = i.party_id
  and (i.party_name is null or i.inviter_name is null);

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
