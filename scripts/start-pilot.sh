#!/bin/bash
# Nonpersistent trial service, no sudo and no boot/desktop changes.
set -euo pipefail
umask 077
fail(){ echo "$*" >&2; exit 1; }
[[ $(uname -s) == Linux && -r /proc/device-tree/model ]] && grep -aq 'Raspberry Pi' /proc/device-tree/model || fail 'Tato zkouška patří na Raspberry Pi s Linuxem.'
(( EUID != 0 )) || fail 'Spusťte jako běžný uživatel Raspberry Pi.'
cd -- "$(dirname -- "$0")/.."
base=$PWD
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
systemctl --user show-environment >/dev/null || fail 'Chybí uživatelská služba systemd; přihlaste se přímo pod běžným účtem Pi.'
if systemctl --user is-active --quiet sisi-pilot.service; then echo 'Zkušební služba už běží.'; exit 0; fi
port=4317
if ss -Hltn "sport = :$port" | grep -q .; then fail 'Port 4317 je obsazen; současná služba zůstala beze změny.'; fi
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
source scripts/pi-node.sh
ensure_pi_node "$stage" "$HOME/.local/share/sisi-runtime"
pilot_data="${XDG_STATE_HOME:-$HOME/.local/state}/sisi-pilot"
mkdir -p -m 0700 "$pilot_data"
systemd-run --user --collect --unit=sisi-pilot --property="WorkingDirectory=$base" --property=UMask=0077 \
  --setenv="SISI_DATA_DIR=$pilot_data" --setenv="PORT=$port" --setenv=BROWSER_EXECUTABLE=/usr/bin/chromium \
  "$node_bin" "$base/server.mjs"
for ((i=0;i<15;i++)); do
  if systemctl --user is-active --quiet sisi-pilot.service && curl --noproxy '*' -fs --max-time 1 "http://127.0.0.1:$port/api/health" | grep -q '"service":"sisi"'; then
    echo 'Zkouška běží. Na displeji Pi otevřete http://127.0.0.1:4317/ (správa: /sprava).'
    echo 'Zastavení: systemctl --user stop sisi-pilot.service'
    exit 0
  fi
  sleep 1
done
fail 'Služba neodpověděla. Podrobnosti: journalctl --user -u sisi-pilot.service -n 20'
