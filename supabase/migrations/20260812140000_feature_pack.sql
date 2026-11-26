-- Feature pack: meet-here / sticky waypoints + optional member status.

-- Expand map marker types (meet_here + named sticky waypoints).
alter table public.map_markers drop constraint if exists map_markers_type_check;
alter table public.map_markers
  add constraint map_markers_type_check
  check (type in (
    'hazard', 'water', 'camp', 'viewpoint',
    'meet_here', 'cars', 'summit', 'bail_out'
  ));

-- Quick status presets shared with the party (null = none).
alter table public.memberships
  add column if not exists status text
  check (status is null or status in ('resting', 'going_ahead', 'turning_back'));
