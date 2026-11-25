-- Keep delete-my-data in sync with community pins + profiles.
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
