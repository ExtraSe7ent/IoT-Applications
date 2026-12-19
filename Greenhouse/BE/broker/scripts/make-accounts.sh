#!/usr/bin/env bash
# Creates the broker accounts with random passwords.
#   secrets/accounts.env  plain passwords, read by the server, the simulator and the tests
#   secrets/passwd        hashed copy, read by Mosquitto
# Refuses to overwrite existing accounts unless --rotate is given (the ESP32 holds its password).
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
SECRETS="$DIR/secrets"
IMAGE="eclipse-mosquitto:2.0.22"
USERS=(node-farmhouse-01 server monitor)

umask 077
mkdir -p "$SECRETS"
chmod 700 "$SECRETS"

if [[ -f "$SECRETS/accounts.env" && "${1:-}" != "--rotate" ]]; then
  echo "Accounts already exist; run with --rotate to replace every password." >&2
  exit 1
fi

new_password() { openssl rand -base64 33 | tr -d '/+=\n' | cut -c1-32; }

: > "$SECRETS/accounts.env"
: > "$SECRETS/passwd"
for user in "${USERS[@]}"; do
  pass="$(new_password)"
  var="$(echo "$user" | tr 'a-z-' 'A-Z_' | sed 's/_FARMHOUSE_01//')"
  printf '%s_USER=%s\n%s_PASS=%s\n' "$var" "$user" "$var" "$pass" >> "$SECRETS/accounts.env"
  printf '%s:%s\n' "$user" "$pass" >> "$SECRETS/passwd"
done

# Hash in place (-U) so no password ever appears on a command line.
docker run --rm --user "$(id -u):$(id -g)" -v "$SECRETS:/s" "$IMAGE" mosquitto_passwd -U /s/passwd
chmod 640 "$SECRETS/passwd"

echo "Accounts written: ${USERS[*]}"
echo "Restart the broker to load them: docker compose -f \"$DIR/docker-compose.yml\" restart"
