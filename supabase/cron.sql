-- Retention scheduling. Separate from schema.sql because pg_cron must be
-- enabled on the project first (Supabase dashboard → Database → Extensions),
-- and because the local test harness has no pg_cron.
--
-- Nothing here is optional. parties.expires_at and a location_pings TTL are
-- both worthless as stored values — they only mean anything once something
-- enforces them.

create extension if not exists pg_cron;

-- Re-runnable: unschedule first so applying this file twice is safe.
do $$
declare
  j text;
begin
  foreach j in array array['bt-purge-location-pings', 'bt-purge-expired-parties', 'bt-purge-join-attempts']
  loop
    if exists (select 1 from cron.job where jobname = j) then
      perform cron.unschedule(j);
    end if;
  end loop;
end $$;

-- Location history TTL: 30 days. This is continuous movement data on UK users;
-- shorten it rather than lengthen it if the decision is ever revisited.
select cron.schedule(
  'bt-purge-location-pings',
  '17 3 * * *',
  $$select public.purge_old_location_pings(30)$$
);

-- Parties are deleted a week after expiry, which cascades their positions,
-- messages, markers and watch links.
select cron.schedule(
  'bt-purge-expired-parties',
  '32 3 * * *',
  $$select public.purge_expired_parties()$$
);

-- The rate limiter only looks back 15 minutes, so a day of history is plenty.
select cron.schedule(
  'bt-purge-join-attempts',
  '*/30 * * * *',
  $$select public.purge_old_join_attempts()$$
);
