-- Fix: pgcrypto lives in extensions on Supabase; security definer
-- functions with search_path = public cannot see gen_random_bytes.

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
  for i in 0 .. p_length - 1 loop
    v_out := v_out || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  return v_out;
end;
$$;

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
