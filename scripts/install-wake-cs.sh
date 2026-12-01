#!/bin/bash
# Prepare the offline Czech recognizer for the regular desktop user.
set -euo pipefail
root="$HOME/.local/share/sisi-hlas"
name=vosk-model-small-cs-0.4-rhasspy
mkdir -p "$root"
if [[ ! -f $root/$name/am/final.mdl ]]; then
  stage=$(mktemp -d "$root/.model.XXXXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  curl --proto '=https' -fsSL --retry 2 -o "$stage/model.zip" \
    "https://huggingface.co/rhasspy/vosk-models/resolve/e7ac2109d134b5f2404ba95389b2fb51916d4cab/cs/$name.zip"
  (cd "$stage" && echo '287c3bbefc8ad67b4ab9636eecef3d62acc3719990777d03e226db5a7f19fbda  model.zip' | sha256sum -c - && unzip -q model.zip)
  mv "$stage/$name" "$root/"
fi
if [[ ! -x "$root/venv/bin/python" ]]; then python3 -m venv "$root/venv"; fi
"$root/venv/bin/pip" install --index-url https://pypi.org/simple -r "$(dirname -- "$0")/wake-requirements.txt"
