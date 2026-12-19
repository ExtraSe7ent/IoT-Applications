#!/usr/bin/env bash
# Issues the broker's TLS certificate, signed by our own local CA.
#
#   ./make-certs.sh                 keep the CA, issue a new server certificate
#   ./make-certs.sh extra.name 10.0.0.9   also put these names / IPs in the certificate
#   ./make-certs.sh --new-ca        start over with a new CA (the ESP32 and every
#                                   client must then be given the new ca.crt)
#
# Run it again whenever the MacBook's IP on the hotspot changes.
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$DIR/certs"
CA_DAYS=1825      # 5 years: the CA is baked into the firmware, so it should rarely change
SERVER_DAYS=397   # Apple platforms reject server certificates valid for longer

umask 077
mkdir -p "$OUT"
chmod 700 "$OUT"

if [[ "${1:-}" == "--new-ca" ]]; then
  shift
  rm -f "$OUT/ca.key" "$OUT/ca.crt" "$OUT/ca.srl"
fi

if [[ ! -f "$OUT/ca.key" ]]; then
  echo "Creating a new local CA"
  openssl req -x509 -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
    -keyout "$OUT/ca.key" -out "$OUT/ca.crt" -days "$CA_DAYS" \
    -subj "/CN=Greenhouse Local CA" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
fi

# Names and addresses the broker can be reached by.
names=("greenhouse.local" "localhost")
host="$(scutil --get LocalHostName 2>/dev/null || true)"
[[ -n "$host" ]] && names+=("$host.local")
ips=("127.0.0.1")
while read -r ip; do
  [[ "$ip" == 127.* || "$ip" == 169.254.* ]] || ips+=("$ip")
done < <(ifconfig | awk '/inet / {print $2}')
for extra in "$@"; do
  if [[ "$extra" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then ips+=("$extra"); else names+=("$extra"); fi
done

san=""
for n in "${names[@]}"; do san+="DNS:$n,"; done
for i in "${ips[@]}"; do san+="IP:$i,"; done
san="${san%,}"

ext="$(mktemp)"
trap 'rm -f "$ext" "$OUT/server.csr"' EXIT
cat > "$ext" <<EOF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=$san
EOF

openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
  -keyout "$OUT/server.key" -out "$OUT/server.csr" -subj "/CN=greenhouse.local" 2>/dev/null
openssl x509 -req -in "$OUT/server.csr" -CA "$OUT/ca.crt" -CAkey "$OUT/ca.key" -CAcreateserial \
  -out "$OUT/server.crt" -days "$SERVER_DAYS" -sha256 -extfile "$ext" 2>/dev/null

# The broker runs as uid 1883 inside Docker and must read its own key; nothing else is relaxed.
chmod 644 "$OUT/ca.crt" "$OUT/server.crt"
chmod 640 "$OUT/server.key"

openssl verify -CAfile "$OUT/ca.crt" "$OUT/server.crt" >/dev/null
echo "Server certificate valid for: $san"
echo "Restart the broker to load it: docker compose -f \"$DIR/docker-compose.yml\" restart"
