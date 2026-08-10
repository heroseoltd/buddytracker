#!/usr/bin/env bash
#
# Runs schema.sql and the RLS suite against a throwaway Postgres 16.
#
#   supabase/tests/run.sh
#
# Needs the postgres server binaries. On Debian/Ubuntu: `apt install
# postgresql-16`. On macOS with Homebrew, set PGBIN to the keg's bin directory.
#
# initdb refuses to run as root, so when this runs as root it drops to
# $PGUSER_OS (default: the `postgres` system account). Run as a normal user and
# it just runs directly.

set -euo pipefail

PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PGPORT="${PGPORT:-54329}"
PGSOCKET="${PGSOCKET:-/tmp}"
PGUSER_OS="${PGUSER_OS:-postgres}"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPADIR="$(dirname "$HERE")"
WORKDIR="$(mktemp -d)"
DATADIR="$WORKDIR/pgdata"

if [ ! -x "$PGBIN/initdb" ]; then
  echo "initdb not found at $PGBIN/initdb — set PGBIN to your Postgres bin directory." >&2
  exit 1
fi

# Drop privileges only when we have them to drop.
if [ "$(id -u)" -eq 0 ]; then
  as_pg() { su "$PGUSER_OS" -c "$1"; }
  chmod 711 "$WORKDIR"
  chown "$PGUSER_OS" "$WORKDIR"
else
  as_pg() { bash -c "$1"; }
fi

cleanup() {
  as_pg "$PGBIN/pg_ctl -D $DATADIR stop -m immediate" >/dev/null 2>&1 || true
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

echo "→ initdb"
as_pg "$PGBIN/initdb -D $DATADIR -U postgres --auth=trust" >/dev/null

echo "→ starting postgres on port $PGPORT"
as_pg "$PGBIN/pg_ctl -D $DATADIR -o '-k $PGSOCKET -p $PGPORT -c listen_addresses=' -l $DATADIR/server.log start" >/dev/null

export PGHOST="$PGSOCKET" PGPORT PGUSER=postgres PGDATABASE=postgres

echo "→ bootstrapping local auth stubs"
psql -v ON_ERROR_STOP=1 -q -f "$HERE/bootstrap_local.sql"

echo "→ applying schema.sql"
# wal_level is 'replica' on a default cluster, so adding tables to the
# publication warns. Supabase runs with wal_level=logical; harmless here.
psql -v ON_ERROR_STOP=1 -q -f "$SUPADIR/schema.sql" 2>&1 \
  | grep -v -e 'wal_level is insufficient' -e 'Set wal_level to' || true

echo "→ running RLS suite"
psql -v ON_ERROR_STOP=1 -q -o /dev/null -f "$HERE/rls_test.sql"
