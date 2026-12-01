#!/bin/bash
# Source after setting up a private temporary directory; install commands are provided by the caller.
ensure_pi_node() {
  local stage=$1 target=$2 candidate release digest
  shift 2
  local -a elevate=("$@")
  check_node() {
  "$1" -e 'const [m,n]=process.versions.node.split(".").map(Number); if (m<22 || (m===22 && n<13)) process.exit(1); new (require("node:sqlite").DatabaseSync)(":memory:").close()' >/dev/null 2>&1
}
node_bin=
for candidate in /usr/local/bin/node /usr/bin/node /opt/sisi/runtime/bin/node "$target/bin/node"; do
  if [[ -x $candidate ]] && check_node "$candidate"; then node_bin=$candidate; break; fi
done
if [[ -z $node_bin ]]; then
  [[ $(dpkg --print-architecture) == arm64 ]] || fail 'Automatická instalace Node potřebuje 64bitový Raspberry Pi OS (arm64). Karta zůstala beze změny.'
  release=node-v24.22.2-linux-arm64
  digest=eb187837a2230d4047161ac0be008584e16b46f726e9c9490ee35dc6b17d9ba8
  echo 'Stahuji ověřený Node.js 24 LTS pro Emila a Sisi.'
  curl --proto '=https' --tlsv1.2 --fail --show-error --silent --retry 2 -o "$stage/node.tar.xz" "https://nodejs.org/dist/v24.22.2/$release.tar.xz"
  (cd "$stage" && printf '%s  node.tar.xz\n' "$digest" | sha256sum -c -)
  tar -xJf "$stage/node.tar.xz" -C "$stage" "$release/bin/node" "$release/LICENSE"
  check_node "$stage/$release/bin/node" || fail 'Stažený Node.js na tomto systému neběží.'
  node_bin="$target/bin/node"
  "${elevate[@]}" install -d "$target/bin"
  "${elevate[@]}" install -m 0755 "$stage/$release/bin/node" "$node_bin"
  "${elevate[@]}" install -m 0644 "$stage/$release/LICENSE" "$target/LICENSE"
fi
}
