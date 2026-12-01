#!/bin/bash
# Run once as the desktop user on the dedicated Raspberry Pi.
set -euo pipefail
fail() { echo "$*" >&2; exit 1; }
[[ $(uname -s) == Linux && -r /proc/device-tree/model ]] && grep -aq 'Raspberry Pi' /proc/device-tree/model || fail 'Spusťte na Raspberry Pi OS Desktop s labwc.'
(( EUID != 0 )) || fail 'Spusťte jako běžný uživatel plochy. Instalátor použije sudo.'
desktop_user=$(id -un)
[[ $desktop_user =~ ^[a-z_][a-z0-9_-]*$ ]] || fail 'Uživatelské jméno není podporované.'
cd -- "$(dirname -- "$0")/.."
[[ $(dpkg --print-architecture) == arm64 ]] || fail 'Je nutný 64bitový systém (arm64).'
source /etc/os-release
[[ ${VERSION_CODENAME:-} == trixie ]] || fail 'Tento instalátor podporuje Raspberry Pi OS Desktop Trixie (Debian 13).'
[[ -e /etc/init.d/lightdm ]] || fail 'Použijte verzi Desktop, nikoliv Lite.'
if [[ ${1:-} == --check ]]; then
  for command in labwc chromium curl flock raspi-config systemctl wpctl pw-record python3 npm ffmpeg espeak-ng baresip nmcli; do
    command -v "$command" >/dev/null || fail "Chybí $command; doplní jej plná instalace."
  done
  for module in g711 alsa srtp aufile account menu ctrl_tcp; do
    [[ -f /usr/lib/baresip/modules/$module.so ]] || fail "Chybí modul Baresip: $module"
  done
  echo 'Základní předpoklady systému jsou splněné. Mikrofon a telefonování je ještě nutné vyzkoušet.'
  exit 0
fi
[[ $# == 0 ]] || fail 'Použití: bash scripts/install-pi.sh [--check]'
sudo -v
if sudo test -f /var/lib/sisi/sisi.sqlite; then
  bash scripts/backup-pi.sh "$HOME/emil-sisi-before-install-$(date +%Y%m%d-%H%M%S).tar.gz"
fi
sudo apt-get update
sudo apt-get install -y --no-install-recommends ca-certificates curl xz-utils unzip git npm python3 python3-venv python3-gi \
  chromium labwc lightdm raspi-config pipewire pipewire-bin pipewire-pulse wireplumber alsa-utils libasound2-plugins \
  network-manager ffmpeg espeak-ng baresip-core baresip-data
python3 scripts/generate-assets.py

for command in labwc chromium curl flock raspi-config systemctl wpctl pw-record unzip python3 npm; do
  command -v "$command" >/dev/null || fail "Chybí $command. Použijte Raspberry Pi OS Desktop s labwc a Chromiem."
done
[[ -e /etc/init.d/lightdm ]] || fail 'Přihlášení na plochu vyžaduje LightDM z Raspberry Pi OS Desktop.'
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
source scripts/pi-node.sh
ensure_pi_node "$stage" /opt/sisi/runtime sudo
mkdir "$stage/browser"
cp package.json package-lock.json "$stage/browser/"
npm ci --prefix "$stage/browser" --ignore-scripts --no-audit --no-fund
(cd "$stage/browser" && "$node_bin" --input-type=module -e "await import('playwright')")
# Only ship program files. Configuration and private databases survive reinstalls.
sudo install -d /opt/sisi/{lib,public,scripts,audio} /etc/sisi /etc/chromium/policies/managed
sudo install -m 0644 server.mjs package.json package-lock.json /opt/sisi/
sudo install -d /opt/sisi/node_modules
sudo cp -R "$stage/browser/node_modules/playwright" "$stage/browser/node_modules/playwright-core" /opt/sisi/node_modules/
sudo install -m 0644 lib/*.mjs lib/assistant-guide.md /opt/sisi/lib/
sudo install -m 0644 public/* /opt/sisi/public/
sudo install -m 0644 audio/*.wav /opt/sisi/audio/
sudo install -m 0644 scripts/wakeword.py scripts/wake-cs.py scripts/read-podcast.py /opt/sisi/scripts/
sudo install -m 0755 scripts/kiosk.sh /opt/sisi/scripts/
sudo install -m 0644 config/chromium-sisi.json /etc/chromium/policies/managed/sisi.json
bash scripts/install-wifi.sh
bash scripts/install-wake-cs.sh
printf 'WAKE_PYTHON="%s"\nWAKE_MODEL_PATH="%s"\n' "$HOME/.local/share/sisi-hlas/venv/bin/python" "$HOME/.local/share/sisi-hlas/vosk-model-small-cs-0.4-rhasspy" > "$stage/cesky-hlas.env"
sudo install -m 0644 "$stage/cesky-hlas.env" /etc/sisi/cesky-hlas.env
unit="$stage/sisi.service"
sed -e "s/@DESKTOP_USER@/$desktop_user/g" -e "s/@DESKTOP_UID@/$(id -u)/g" -e "s|@NODE_BIN@|$node_bin|g" config/sisi.service.in > "$unit"
sudo install -m 0644 "$unit" /etc/systemd/system/sisi.service

mkdir -p "$HOME/.config/labwc"
autostart="$HOME/.config/labwc/autostart"
kiosk_line='/opt/sisi/scripts/kiosk.sh &'
if [[ ! -e $autostart && -r /etc/xdg/labwc/autostart ]]; then
  cp /etc/xdg/labwc/autostart "$autostart"
fi
if ! grep -Fqx "$kiosk_line" "$autostart" 2>/dev/null; then
  printf '\n%s\n' "$kiosk_line" >> "$autostart"
fi
sudo raspi-config nonint do_boot_behaviour B4
grep -Fxq "autologin-user=$desktop_user" /etc/lightdm/lightdm.conf || fail 'V nastavení Raspberry Pi OS povolte automatické přihlášení pro tento účet a instalátor zopakujte.'
sudo systemctl daemon-reload
sudo systemctl enable sisi.service
sudo systemctl restart sisi.service
for ((attempt=1; attempt<=20; attempt++)); do
  if curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:4317/api/health 2>/dev/null | grep -q '"service":"sisi"' && systemctl is-active --quiet sisi.service; then
    echo 'Sisi běží. Z počítače správce připojte soukromý SSH tunel a otevřete http://127.0.0.1:4320/sprava. Na Pi se po restartu zobrazí sama.'
    exit 0
  fi
  sleep 1
done
fail 'Služba neodpověděla. Podrobnosti ukáže journalctl -u sisi.service -n 30.'
