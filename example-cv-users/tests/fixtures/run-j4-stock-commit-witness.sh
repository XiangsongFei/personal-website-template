#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# Reuse the artifacts emitted by stage-j4-linux-tools.sh. No remote DB credentials.
app=$(realpath -- "$(dirname -- "$0")/../..")
cd "$app"
: "${J4_LINUX_TOOLS:?Supply the tools.json from the isolated J4 Linux tool fixture}"
: "${J4_LINUX_STORAGE_SOURCE:?Supply the pinned J4 Linux Stock Storage fixture directory}"
stock=$(realpath -- "$J4_LINUX_STORAGE_SOURCE")
pg_tools=$(node --input-type=module - "$J4_LINUX_TOOLS" "$stock" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { j4LinuxStockStorageInputs } from './scripts/j2/stock-storage.mjs';
const [manifest,storage]=process.argv.slice(2);
j4LinuxStockStorageInputs(storage);
const tools=JSON.parse(readFileSync(manifest,'utf8'));
const directory=dirname(tools.pg_ctl.path);
for(const name of ['initdb','pg_ctl','psql','pg_dump','pg_restore']){
 const record=tools[name];
 assert.equal(record.path,directory+'/'+name);
 assert.equal(realpathSync(record.path),record.path);
 assert.equal(createHash('sha256').update(readFileSync(record.path)).digest('hex'),record.sha256);
}
console.log(directory);
JS
)
uid=$(id -u)
runtime="/run/user/$uid"
[[ -d "$runtime" && -O "$runtime" && ! -L "$runtime" ]]
source_root=$(mktemp -d "$runtime/ecv-stock-witness.XXXXXXXX")
restore_root=$(mktemp -d "$runtime/ecv-stock-witness.XXXXXXXX")
mkdir -p -m 700 "$app/.runtime"
out=$(mktemp -d "$app/.runtime/j4-stock-witness.XXXXXXXX")
port=54683

cleanup() {
  for root in "$source_root" "$restore_root"; do
    if [[ -f "$root/db/postmaster.pid" ]]; then
      "$pg_tools/pg_ctl" -D "$root/db" -m fast -w stop >/dev/null
    fi
  done
}
trap cleanup EXIT

start_cluster() {
  local root=$1
  "$pg_tools/initdb" -D "$root/db" -U postgres --auth-local=trust --auth-host=reject --no-locale -E UTF8 >/dev/null
  "$pg_tools/pg_ctl" -D "$root/db" -l "$root/pg.log" -o "-c listen_addresses= -c unix_socket_permissions=0700 -k $root -p $port" -w start >/dev/null
}
start_cluster "$source_root"
node tests/fixtures/j4-stock-commit-witness.mjs "$source_root" "$out" "$stock" "$port"
"$pg_tools/pg_dump" --format=custom -h "$source_root" -p "$port" -U postgres postgres > "$out/storage.dump"
cp -a "$source_root/objects" "$restore_root/objects"
"$pg_tools/pg_ctl" -D "$source_root/db" -m fast -w stop >/dev/null

start_cluster "$restore_root"
"$pg_tools/psql" -Xq -v ON_ERROR_STOP=1 -h "$restore_root" -p "$port" -U postgres -d postgres <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE authenticator NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE ROLE ecv_s49_storage_service NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
CREATE ROLE supabase_storage_admin LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
GRANT anon,authenticated TO supabase_storage_admin;
GRANT ecv_s49_storage_service TO supabase_storage_admin WITH INHERIT FALSE,SET TRUE;
CREATE ROLE goal_stock_scope NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
CREATE ROLE goal_stock_observer LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
SQL
"$pg_tools/pg_restore" --exit-on-error --single-transaction -h "$restore_root" -p "$port" -U postgres -d postgres "$out/storage.dump"
node tests/fixtures/j4-stock-commit-witness.mjs "$restore_root" "$out" "$stock" "$port" --restore
sha256sum "$out/evidence.json" "$out/restore-evidence.json" "$out/storage.dump"
