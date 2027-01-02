#!/bin/bash
# Invoked by a person from an isolated checkout with an independently prepared manifest.
set +x
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
if [[ $# != 1 || ! -t 0 || ! -t 1 ]]; then echo "Human terminal and one manifest path required."; exit 2; fi
manifest="$1"
node_path="$(command -v node)"
env -i PATH="$PATH" HOME="$HOME" "$node_path" scripts/company-translation-smoke.mjs "$manifest" --check
printf 'Confirm independent dedicated isolated key, one authorized paid request, current pricing and no production binding. Type ONE-REQUEST to continue: '
IFS= read -r confirm
[[ "$confirm" == ONE-REQUEST ]] || exit 2
printf 'Dedicated key (hidden): '
IFS= read -rs key
printf '\n'
trap 'unset key' EXIT
printf '%s' "$key" | env -i PATH="$PATH" HOME="$HOME" "$node_path" scripts/company-translation-smoke.mjs "$manifest" --human-run
