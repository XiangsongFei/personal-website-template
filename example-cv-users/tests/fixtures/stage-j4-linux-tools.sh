#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

pg_image='postgres@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7'
auth_image='ghcr.io/supabase/gotrue@sha256:ba8c0c82c574756c835c696df2a2c698020cc408a42034013d3712e34de7964d'
rest_image='ghcr.io/supabase/postgrest@sha256:5ce030c153500fe90ba157da4da8ba99ab51d3bc7b95e071bd0b544b67a632f7'
stock_image='ghcr.io/supabase/storage-api@sha256:2034544efee8df8b60d76c720538e4bd9796978b9d983e22470b282b42097698'

[[ $(uname -sm) == 'Linux x86_64' ]]
docker info --format '{{range .SecurityOptions}}{{println .}}{{end}}' | grep -Fxq 'name=rootless'
for image in "$pg_image" "$auth_image" "$rest_image" "$stock_image"; do
  [[ $(docker image inspect --format '{{.Architecture}}' "$image") == amd64 ]]
done

mkdir -p -m 700 "$PWD/.runtime"
root=$(mktemp -d "$PWD/.runtime/j4-linux.XXXXXXXX")
containers=()
trap 'if ((${#containers[@]})); then docker rm "${containers[@]}" >/dev/null; fi' EXIT
stage() {
  container=$(docker create --pull=never --network none "$1")
  containers+=("$container")
}

mkdir -p "$root/usr/lib/postgresql" "$root/usr/share/postgresql" "$root/deps" "$root/bin" "$root/stock"
stage "$pg_image"
docker cp "$container:/usr/lib/postgresql/17" "$root/usr/lib/postgresql/17"
docker cp "$container:/usr/share/postgresql/17" "$root/usr/share/postgresql/17"
docker cp "$container:/usr/share/postgresql/postgresql.conf.sample" "$root/usr/share/postgresql/postgresql.conf.sample"
for lib in libldap-2.5.so.0 liblber-2.5.so.0 libicui18n.so.72 libicuuc.so.72 libicudata.so.72 libpq.so.5; do
  docker cp -L "$container:/usr/lib/x86_64-linux-gnu/$lib" "$root/deps/$lib"
done
for tool in initdb pg_ctl postgres psql pg_dump pg_restore; do
  printf '#!/bin/sh\nroot=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)\nexport LD_LIBRARY_PATH="$root/deps"\nexec "$root/usr/lib/postgresql/17/bin/%s" "$@"\n' "$tool" > "$root/bin/$tool"
  chmod 700 "$root/bin/$tool"
done

stage "$auth_image"
docker cp "$container:/usr/local/bin/auth" "$root/auth"
docker cp "$container:/usr/local/etc/auth/migrations" "$root/migrations"
cat > "$root/bin/auth" <<'AUTH'
#!/bin/sh
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
export GOTRUE_DB_MIGRATIONS_PATH="$root/migrations"
exec "$root/auth" "$@"
AUTH
chmod 700 "$root/bin/auth"
stage "$rest_image"
docker cp "$container:/bin/postgrest" "$root/bin/rest"

stage "$stock_image"
docker cp "$container:/app/." "$root/stock"
stock_node="$root/stock/toolchain/node-v26.13.0-linux-x64"
mkdir -p "$stock_node/bin" "$stock_node/lib"
docker cp "$container:/usr/local/bin/node" "$stock_node/bin/node.elf"
docker cp -L "$container:/lib/ld-musl-x86_64.so.1" "$stock_node/lib/ld-musl-x86_64.so.1"
for lib in libatomic.so.1 libstdc++.so.6 libgcc_s.so.1; do
  docker cp -L "$container:/usr/lib/$lib" "$stock_node/lib/$lib"
done
cat > "$stock_node/bin/node" <<'STOCK'
#!/bin/sh
set -eu
here=$(dirname "$0")
exec "$here/../lib/ld-musl-x86_64.so.1" --library-path "$here/../lib" "$here/node.elf" "$@"
STOCK
chmod 700 "$stock_node/bin/node"

node --input-type=module - "$root" <<'JS'
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const root=process.argv[2];
const names=['initdb','pg_ctl','postgres','psql','pg_dump','pg_restore','auth','rest'];
const manifest=Object.fromEntries(names.map(name=>{
  const path=join(root,'bin',name);
  return [name,{path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}];
}));
writeFileSync(join(root,'tools.json'),JSON.stringify(manifest)+'\n',{flag:'wx',mode:0o600});
JS
printf '%s\n' "$root"
