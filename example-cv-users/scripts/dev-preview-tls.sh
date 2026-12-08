#!/bin/bash
set -euo pipefail
umask 077

cd -- "$(dirname -- "$0")/.."
install -d -m 700 .runtime/dev-preview
cd .runtime/dev-preview
for output in ca.pem server.pem server.key; do
  if [[ -e "$output" || -L "$output" ]]; then
    echo "Preview identity already exists. Move the old identity aside before generating a replacement." >&2
    exit 1
  fi
done

temporary=$(mktemp -d ./identity.XXXXXXXX)
trap 'rm -r -- "$temporary"' EXIT
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -sha256 -days 30 \
  -subj '/CN=Example CV OVH Dev Preview' \
  -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' \
  -addext 'nameConstraints=critical,permitted;IP:127.0.0.1/255.255.255.255,permitted;DNS:localhost' \
  -keyout "$temporary/ca.key" -out "$temporary/ca.pem"
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -sha256 \
  -subj '/CN=127.0.0.1' -keyout "$temporary/server.key" -out "$temporary/server.csr"
openssl x509 -req -in "$temporary/server.csr" -CA "$temporary/ca.pem" -CAkey "$temporary/ca.key" \
  -set_serial 1 -days 29 -sha256 -extfile <(printf '%s\n' \
    'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature' \
    'extendedKeyUsage=serverAuth' 'subjectAltName=IP:127.0.0.1,DNS:localhost') -out "$temporary/server.pem"
openssl verify -CAfile "$temporary/ca.pem" -verify_ip 127.0.0.1 "$temporary/server.pem"
for output in ca.pem server.pem server.key; do
  ln -- "$temporary/$output" "$output"
done
openssl x509 -in ca.pem -noout -fingerprint -sha256 -enddate
