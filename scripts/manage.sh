#!/bin/bash
set -euo pipefail
[[ $# == 1 && $1 != -* && $1 != *[[:space:]]* ]] || { echo 'Použití: bash scripts/manage.sh uživatel@adresa-raspberry' >&2; exit 1; }
echo 'Správu otevřete na http://127.0.0.1:4320/sprava. Toto okno ponechte otevřené; Ctrl+C spojení ukončí.'
exec ssh -N -T -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -L 127.0.0.1:4320:127.0.0.1:4317 "$1"
