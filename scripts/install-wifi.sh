#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
desktop_user=$(id -un)
[[ $desktop_user =~ ^[a-z_][a-z0-9_-]*$ && $(id -u) != 0 ]] || { echo 'Spusťte jako uživatel plochy Raspberry.' >&2; exit 1; }
command -v nmcli >/dev/null
/usr/bin/python3 -I -c 'from gi.repository import GLib; GLib.KeyFile()'
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
printf '%s ALL=(root) NOPASSWD: /usr/local/libexec/sisi-wifi ""\n' "$desktop_user" > "$stage/sisi-wifi"
sudo visudo -cf "$stage/sisi-wifi" >/dev/null
sudo install -d -o root -g root -m 0755 /usr/local/libexec
sudo install -o root -g root -m 0755 scripts/wifi-helper.py /usr/local/libexec/sisi-wifi
sudo install -o root -g root -m 0440 "$stage/sisi-wifi" /etc/sudoers.d/sisi-wifi
echo 'Dotykové připojení k Wi-Fi je připravené.'
