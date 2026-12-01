#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
[[ -z $(git status --porcelain --untracked-files=normal) ]] || { echo 'Nejprve zkontrolujte a commitněte změny.' >&2; exit 1; }
node scripts/audit-public.mjs
version=$(node -p 'JSON.parse(require("fs").readFileSync("package.json")).version')
[[ $version =~ ^[0-9A-Za-z.-]+$ ]] || exit 1
mkdir -p artifacts
archive="emil-sisi-$version.tar.gz"
git archive --format=tar --prefix="emil-sisi-$version/" HEAD | gzip -n > "artifacts/$archive"
(cd artifacts && shasum -a 256 "$archive" > SHA256SUMS)
echo "Připraveno: artifacts/$archive a artifacts/SHA256SUMS"
