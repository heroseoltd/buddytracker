-- RLS and RPC test suite. Run with supabase/tests/run.sh.
--
-- Every check either passes silently or aborts the script, so a zero exit code
-- means the whole suite passed. Each section states the property being proved,
-- not just the mechanics.
--
-- Runtime values travel through custom GUCs rather than psql variables, because
-- psql does not interpolate `:name` inside dollar-quoted blocks — and nearly
-- every check here needs to run inside one to use `assert`.
--
-- Fixed actors:
--   alice   11111111-…  party owner
--   bob     22222222-…  member
--   mallory 33333333-…  outsider
--   rl      44444444-…  brute-forcer

\set ON_ERROR_STOP on
\set QUIET on
\pset pager off

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'alice@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'bob@example.test'),
  ('33333333-3333-3333-3333-333333333333', 'mallory@example.test'),
  ('44444444-4444-4444-4444-444444444444', 'ratelimit@example.test');

\echo '  1. create_party issues an 8-char code and makes the caller owner'
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', false);

select set_config('test.party_id', party_id::text, false),
       set_config('test.invite_code', invite_code, false)
from public.create_party('Scafell Pike', 'Alice');

do $$
declare v_party uuid := current_setting('test.party_id')::uuid;
begin
  assert length(current_setting('test.invite_code')) = 8,
    format('invite code should be 8 chars, got %s', current_setting('test.invite_code'));
  assert public.is_party_owner(v_party), 'creator should be owner';
  assert public.is_party_member(v_party), 'creator should be a member';
end $$;

\echo '  2. reading memberships does not recurse through its own policy'
-- A policy on memberships that queried memberships would raise
-- "infinite recursion detected in policy for relation memberships" here.
do $$
declare v_count int;
begin
  select count(*) into v_count from memberships
  where party_id = current_setting('test.party_id')::uuid;
  assert v_count = 1, format('expected 1 membership, got %s', v_count);
end $$;

\echo '  3. a non-member sees no trace of the party'
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333"}', false);
do $$
declare v_party uuid := current_setting('test.party_id')::uuid;
        v_parties int; v_members int;
begin
  select count(*) into v_parties from parties where id = v_party;
  select count(*) into v_members from memberships where party_id = v_party;
  assert v_parties = 0, 'outsider could see the party row';
  assert v_members = 0, 'outsider could see the member list';
end $$;

\echo '  4. a wrong invite code is rejected'
do $$
declare v jsonb;
begin
  v := public.join_party('AAAAAAAA', 'Mallory');
  assert v->>'status' = 'invalid_or_expired_code', format('got %s', v);
end $$;

\echo '  5. joining with a valid code works and is idempotent'
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222"}', false);
do $$
declare v jsonb; v_name text;
        v_code text := current_setting('test.invite_code');
        v_party uuid := current_setting('test.party_id')::uuid;
begin
  v := public.join_party(v_code, 'Bob');
  assert v->>'status' = 'joined', format('got %s', v);
  assert (v->>'party_id')::uuid = v_party, 'joined the wrong party';

  -- Re-joining updates the display name rather than erroring.
  v := public.join_party(v_code, 'Bobby');
  assert v->>'status' = 'joined', format('rejoin got %s', v);

  select display_name into v_name from memberships
  where party_id = v_party and user_id = '22222222-2222-2222-2222-222222222222';
  assert v_name = 'Bobby', format('display name not updated, got %s', v_name);
end $$;

\echo '  6. lowercase codes are accepted — nobody types in caps on a hillside'
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333"}', false);
do $$
declare v jsonb;
begin
  v := public.join_party(lower(current_setting('test.invite_code')), 'Mallory');
  assert v->>'status' = 'joined', format('lowercase code rejected: %s', v);
end $$;

-- Undo: mallory is the outsider for the rest of the suite.
reset role;
delete from memberships where user_id = '33333333-3333-3333-3333-333333333333';
set role authenticated;

\echo '  7. members write their own position and see each other'
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', false);
insert into current_positions (party_id, user_id, lat, lng, altitude_source, pressure_hpa)
values (current_setting('test.party_id')::uuid, '11111111-1111-1111-1111-111111111111',
        54.4542, -3.2119, 'barometer', 978.2);

select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222"}', false);
insert into current_positions (party_id, user_id, lat, lng, altitude_source, pressure_hpa)
values (current_setting('test.party_id')::uuid, '22222222-2222-2222-2222-222222222222',
        54.4551, -3.2140, 'barometer', 981.7);

do $$
declare v_count int;
begin
  select count(*) into v_count from current_positions
  where party_id = current_setting('test.party_id')::uuid;
  assert v_count = 2, format('member should see both positions, saw %s', v_count);
end $$;

\echo '  8. a member cannot write a position on someone else''s behalf'
-- Targets a user with no existing row, so RLS is the only thing that can
-- reject it. Aiming at alice would collide on the primary key and prove
-- nothing about the policy.
do $$
begin
  begin
    insert into current_positions (party_id, user_id, lat, lng)
    values (current_setting('test.party_id')::uuid,
            '33333333-3333-3333-3333-333333333333', 0, 0);
    raise exception 'TEST FAILED: bob wrote a position for another user';
  exception when insufficient_privilege then
    null;
  end;
end $$;

\echo '  9. an outsider sees no positions'
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333"}', false);
do $$
declare v_count int;
begin
  select count(*) into v_count from current_positions;
  assert v_count = 0, format('outsider saw %s positions', v_count);
end $$;

\echo ' 10. pausing sharing hides you from the party but not from yourself'
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222"}', false);
update memberships set is_sharing = false
where party_id = current_setting('test.party_id')::uuid
  and user_id = '22222222-2222-2222-2222-222222222222';

do $$
declare v_count int;
begin
  select count(*) into v_count from current_positions
  where party_id = current_setting('test.party_id')::uuid;
  assert v_count = 2, format('bob should still see his own row, saw %s', v_count);
end $$;

select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', false);
do $$
declare v_count int; v_who uuid;
begin
  select count(*) into v_count from current_positions
  where party_id = current_setting('test.party_id')::uuid;
  assert v_count = 1, format('alice should no longer see bob, saw %s rows', v_count);

  select user_id into v_who from current_positions
  where party_id = current_setting('test.party_id')::uuid;
  assert v_who = '11111111-1111-1111-1111-111111111111',
    'the remaining row should be alice''s own';
end $$;

-- Resume sharing for the rest of the suite.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222"}', false);
update memberships set is_sharing = true
where party_id = current_setting('test.party_id')::uuid
  and user_id = '22222222-2222-2222-2222-222222222222';

\echo ' 11. location history is private to the person who recorded it'
insert into location_pings (party_id, user_id, lat, lng, recorded_at)
values (current_setting('test.party_id')::uuid, '22222222-2222-2222-2222-222222222222',
        54.4551, -3.2140, now() - interval '5 minutes');

select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', false);
do $$
declare v_count int;
begin
  select count(*) into v_count from location_pings;
  assert v_count = 0, format('alice read %s of bob''s pings', v_count);
end $$;

\echo ' 12. clients cannot forge a system message'
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222"}', false);
do $$
begin
  begin
    insert into messages (party_id, user_id, text, type)
    values (current_setting('test.party_id')::uuid,
            '22222222-2222-2222-2222-222222222222', 'Alice triggered an SOS', 'system');
    raise exception 'TEST FAILED: client inserted a system message';
  exception when insufficient_privilege then
    null;
  end;
end $$;

insert into messages (party_id, user_id, text, type)
values (current_setting('test.party_id')::uuid, '22222222-2222-2222-2222-222222222222',
        'Taking five at the col', 'free_text');

\echo ' 13. an SOS posts exactly one system message, from the database'
insert into sos_events (party_id, user_id, type, lat, lng)
values (current_setting('test.party_id')::uuid, '22222222-2222-2222-2222-222222222222',
        'manual', 54.4551, -3.2140);

do $$
declare v_count int; v_text text;
begin
  select count(*) into v_count from messages
  where party_id = current_setting('test.party_id')::uuid and type = 'system';
  assert v_count = 1, format('expected exactly 1 system message, got %s', v_count);

  select text into v_text from messages
  where party_id = current_setting('test.party_id')::uuid and type = 'system';
  assert v_text like 'Bobby%', format('system message should name the member, got: %s', v_text);
end $$;

\echo ' 14. concurrent acknowledgements both survive'
select set_config('test.sos_id', id::text, false) from sos_events
where party_id = current_setting('test.party_id')::uuid limit 1;

insert into sos_acknowledgements (sos_event_id, user_id)
values (current_setting('test.sos_id')::uuid, '22222222-2222-2222-2222-222222222222');

select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', false);
insert into sos_acknowledgements (sos_event_id, user_id)
values (current_setting('test.sos_id')::uuid, '11111111-1111-1111-1111-111111111111');

do $$
declare v_count int;
begin
  select count(*) into v_count from sos_acknowledgements
  where sos_event_id = current_setting('test.sos_id')::uuid;
  assert v_count = 2,
    format('expected 2 acks, got %s — this is the bug the array column had', v_count);
end $$;

\echo ' 15. you cannot acknowledge as somebody else, or from outside the party'
do $$
begin
  begin
    insert into sos_acknowledgements (sos_event_id, user_id)
    values (current_setting('test.sos_id')::uuid, '22222222-2222-2222-2222-222222222222');
    raise exception 'TEST FAILED: alice acked on bob''s behalf';
  exception
    when insufficient_privilege then null;
    when unique_violation then null;  -- bob already acked; either rejection is fine
  end;
end $$;

select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333"}', false);
do $$
begin
  begin
    insert into sos_acknowledgements (sos_event_id, user_id)
    values (current_setting('test.sos_id')::uuid, '33333333-3333-3333-3333-333333333333');
    raise exception 'TEST FAILED: outsider acknowledged an SOS';
  exception when insufficient_privilege then null;
  end;
end $$;

\echo ' 16. watch links are visible to the party owner only'
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', false);
insert into watch_links (party_id, code, notify_on_sos, expires_at)
values (current_setting('test.party_id')::uuid, encode(gen_random_bytes(16), 'hex'),
        true, now() + interval '2 days');

do $$
declare v_count int;
begin
  select count(*) into v_count from watch_links
  where party_id = current_setting('test.party_id')::uuid;
  assert v_count = 1, format('owner should see their watch link, saw %s', v_count);
end $$;

select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222"}', false);
do $$
declare v_count int;
begin
  select count(*) into v_count from watch_links;
  assert v_count = 0, format('non-owner member saw %s watch links', v_count);
end $$;

do $$
begin
  begin
    insert into watch_links (party_id, code)
    values (current_setting('test.party_id')::uuid, 'sneaky-code');
    raise exception 'TEST FAILED: non-owner created a watch link';
  exception when insufficient_privilege then null;
  end;
end $$;

\echo ' 17. an expired party cannot be joined'
reset role;
update parties set expires_at = now() - interval '1 hour'
where id = current_setting('test.party_id')::uuid;

set role authenticated;
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333"}', false);
do $$
declare v jsonb;
begin
  v := public.join_party(current_setting('test.invite_code'), 'Mallory');
  assert v->>'status' = 'invalid_or_expired_code',
    format('expired party accepted a join: %s', v);
end $$;

reset role;
update parties set expires_at = now() + interval '2 days'
where id = current_setting('test.party_id')::uuid;
set role authenticated;

\echo ' 18. repeated bad codes get rate limited'
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444"}', false);
do $$
declare v jsonb; i int;
begin
  for i in 1..10 loop
    v := public.join_party('ZZZZZZZ' || i::text, 'Attacker');
    assert v->>'status' = 'invalid_or_expired_code',
      format('attempt %s should be a plain rejection, got %s', i, v);
  end loop;

  v := public.join_party('ZZZZZZZX', 'Attacker');
  assert v->>'status' = 'rate_limited', format('11th attempt should be rate limited, got %s', v);

  -- Still limited even when the code is real: the limiter is on the caller.
  v := public.join_party(current_setting('test.invite_code'), 'Attacker');
  assert v->>'status' = 'rate_limited', format('valid code slipped past the limiter: %s', v);
end $$;

\echo ' 19. leaving clears your pin and hides you from the roster'
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222"}', false);
select public.leave_party(current_setting('test.party_id')::uuid);

do $$
declare v_count int;
begin
  select count(*) into v_count from current_positions
  where party_id = current_setting('test.party_id')::uuid
    and user_id = '22222222-2222-2222-2222-222222222222';
  assert v_count = 0, 'leaving should remove the position row';
end $$;

select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', false);
do $$
declare v_active int;
begin
  select count(*) into v_active from memberships
  where party_id = current_setting('test.party_id')::uuid and left_at is null;
  assert v_active = 1, format('only alice should remain active, got %s', v_active);
end $$;

\echo ' 20. a departed member loses access'
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222"}', false);
do $$
declare v_count int;
begin
  select count(*) into v_count from current_positions
  where party_id = current_setting('test.party_id')::uuid;
  assert v_count = 0, format('departed member still saw %s positions', v_count);
end $$;

\echo ' 21. delete_my_data removes the caller''s history'
do $$
declare v jsonb; v_left int;
begin
  v := public.delete_my_data();
  assert v->>'status' = 'deleted', format('got %s', v);

  select count(*) into v_left from location_pings
  where user_id = '22222222-2222-2222-2222-222222222222';
  assert v_left = 0, format('%s pings survived deletion', v_left);
end $$;

reset role;
do $$
declare v_msgs int; v_members int;
begin
  select count(*) into v_msgs from messages
  where user_id = '22222222-2222-2222-2222-222222222222';
  assert v_msgs = 0, format('%s messages survived deletion', v_msgs);

  select count(*) into v_members from memberships
  where user_id = '22222222-2222-2222-2222-222222222222';
  assert v_members = 0, format('%s memberships survived deletion', v_members);
end $$;

\echo ' 22. retention purges only what is past its TTL'
insert into location_pings (party_id, user_id, lat, lng, recorded_at) values
  (current_setting('test.party_id')::uuid, '11111111-1111-1111-1111-111111111111',
   54.45, -3.21, now() - interval '40 days'),
  (current_setting('test.party_id')::uuid, '11111111-1111-1111-1111-111111111111',
   54.45, -3.21, now() - interval '31 days'),
  (current_setting('test.party_id')::uuid, '11111111-1111-1111-1111-111111111111',
   54.45, -3.21, now() - interval '2 days');

do $$
declare v_deleted bigint; v_left int;
begin
  v_deleted := public.purge_old_location_pings(30);
  assert v_deleted = 2, format('expected to purge 2 pings, purged %s', v_deleted);

  select count(*) into v_left from location_pings;
  assert v_left = 1, format('expected 1 ping to survive, %s left', v_left);
end $$;

\echo ' 23. invite codes avoid ambiguous characters and spread across the alphabet'
do $$
declare
  v_code text;
  i int;
  v_seen text := '';
  v_distinct int;
begin
  for i in 1..200 loop
    v_code := public.generate_invite_code(8);
    assert length(v_code) = 8, format('bad length: %s', v_code);
    assert v_code !~ '[ILOU]', format('ambiguous character in code: %s', v_code);
    assert v_code ~ '^[0-9A-Z]{8}$', format('unexpected character in code: %s', v_code);
    v_seen := v_seen || v_code;
  end loop;

  -- 1600 draws from a 32-symbol alphabet. Seeing fewer than 25 distinct symbols
  -- would mean the generator is not spreading across the alphabet.
  select count(distinct c) into v_distinct from regexp_split_to_table(v_seen, '') c;
  assert v_distinct >= 25, format('invite code alphabet looks skewed: %s symbols', v_distinct);
end $$;

\echo ' 24. clients cannot execute the server-only functions'
-- has_function_privilege counts the default grant to PUBLIC, which is the one
-- that was missed: revoking from anon / authenticated alone is not enough.
do $$
declare
  v_role text;
  v_fn text;
begin
  foreach v_role in array array['anon', 'authenticated'] loop
    foreach v_fn in array array[
      'public.purge_expired_parties(interval)',
      'public.purge_old_location_pings(int)',
      'public.purge_old_join_attempts()',
      'public.generate_invite_code(int)'
    ] loop
      assert not has_function_privilege(v_role, v_fn, 'execute'),
        format('%s must not be able to execute %s', v_role, v_fn);
    end loop;
  end loop;
end $$;

\echo ' 25. a member cannot promote themselves to owner'
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', false);
select set_config('test.guard_party', party_id::text, false),
       set_config('test.guard_code', invite_code, false)
from public.create_party('Guard test', 'Alice');

select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333"}', false);
do $$
declare
  v_party uuid := current_setting('test.guard_party')::uuid;
  v_result jsonb;
  v_blocked boolean := false;
begin
  v_result := public.join_party(current_setting('test.guard_code'), 'Mallory');
  assert v_result->>'status' = 'joined', format('join failed: %s', v_result);

  begin
    update memberships set role = 'owner'
    where party_id = v_party and user_id = '33333333-3333-3333-3333-333333333333';
  exception when insufficient_privilege then
    v_blocked := true;
  end;

  assert v_blocked, 'setting your own role should be rejected';
  assert not public.is_party_owner(v_party), 'mallory must not have become owner';
end $$;

\echo ' 26. a removed member cannot un-remove themselves'
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', false);
update memberships set left_at = now()
where party_id = current_setting('test.guard_party')::uuid
  and user_id = '33333333-3333-3333-3333-333333333333';

select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333"}', false);
do $$
declare
  v_party uuid := current_setting('test.guard_party')::uuid;
begin
  assert not public.is_party_member(v_party), 'owner removal should take effect';

  -- Either the row is invisible to a non-member (no rows updated) or the guard
  -- trigger rejects it. Both are fine; what matters is the outcome.
  begin
    update memberships set left_at = null
    where party_id = v_party and user_id = '33333333-3333-3333-3333-333333333333';
  exception when insufficient_privilege then
    null;
  end;

  assert not public.is_party_member(v_party), 'mallory must still be out of the party';
end $$;
reset role;

\echo ''
\echo 'All checks passed.'
