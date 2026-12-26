#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p .runtime
exec 8>.runtime/s13-start.lock
flock -n 8
[[ ! -e .runtime/s13-preview.json ]] || { echo "Check existing .runtime/s13-preview.json"; exit 1; }
[[ "$(node -v)" = v24.22.1 && -f dist/server/index.js && -d node_modules ]] || { echo 'Require Node 24.22.1, npm ci and npm run build'; exit 1; }
docker image inspect postgres:17.12-bookworm --format '{{.Id}}'
port=${1:-43180}
[[ "$port" =~ ^[1-9][0-9]{3,4}$ ]] && ((port>=1024 && port<65536)) || exit 2
[[ -z "$(ss -H -ltn "sport = :$port")" ]] || { echo 'Port in use'; exit 1; }
window="S13-preview-$port"
tmux new-session -d -s "$window" -c "$PWD" "exec env PATH='$PATH' node scripts/s13/preview.mjs $port >>.runtime/s13-preview.log 2>&1"
for _ in {1..180}; do
 if ! tmux has-session -t "=$window" 2>/dev/null; then echo 'Startup failed. Check .runtime/s13-preview.log'; exit 1; fi
 if [[ -s .runtime/s13-preview.json ]]; then
  curl --noproxy '*' -fsS "http://127.0.0.1:$port/login" -o /dev/null
  cat .runtime/s13-preview.json
  echo
  exit 0
 fi
 sleep .5
done
echo 'Startup timeout. Inspect .runtime/s13-preview.log'; exit 1
