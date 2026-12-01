#!/bin/sh
set -eu
umask 077
origin=http://127.0.0.1:4317
profile="${XDG_CONFIG_HOME:-$HOME/.config}/sisi/chromium"
mkdir -p "$profile"
exec 9>"${XDG_RUNTIME_DIR:?}/sisi-kiosk.lock"
flock -n 9 || exit 0
while :; do
  if curl --noproxy '*' --fail --silent --max-time 2 "$origin/api/health" >/dev/null; then
    chromium --kiosk --incognito --password-store=basic \
      --no-first-run --noerrdialogs --hide-crash-restore-bubble \
      --user-data-dir="$profile" "$origin/" 9>&- || true
  fi
  sleep 3
done
