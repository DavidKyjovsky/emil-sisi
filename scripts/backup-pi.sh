#!/bin/bash
# Contains secrets and family data. Keep the resulting archive private.
set -euo pipefail
umask 077
[[ $# == 1 && $1 == /* && ! -e $1 ]] || { echo 'Zadejte novou absolutní cestu k soukromé záloze .tar.gz.' >&2; exit 1; }
backup_path=$1
sudo -v
sudo test -f /var/lib/sisi/sisi.sqlite || { echo 'Data asistenta nebyla nalezena.' >&2; exit 1; }
active=false
systemctl is-active --quiet sisi.service && active=true
restart(){ if $active; then sudo systemctl start sisi.service; fi; }
trap restart EXIT
if $active; then sudo systemctl stop sisi.service; fi
# noclobber protects a concurrently created destination as well.
set -o noclobber
sudo tar -C / -czf - var/lib/sisi etc/sisi > "$backup_path"
chmod 600 "$backup_path"
echo "Soukromá záloha uložena: $backup_path"
