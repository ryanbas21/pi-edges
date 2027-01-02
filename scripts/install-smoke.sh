#!/usr/bin/env bash
# Installs pi-edges the way pi does (fresh resolution, no peers, no dev deps)
# and fails unless pi registers /edges. Run `pnpm build` first.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
pi_version="$(node -p 'require(process.argv[1]).devDependencies["@earendil-works/pi-coding-agent"]' "$repo/package.json")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
install=(npm install --omit=dev --legacy-peer-deps --no-audit --no-fund)

# A separate pi install: the repo's pnpm shim sets NODE_PATH, which would let
# the extension borrow dependencies (such as redis) that users do not have.
unset NODE_PATH
npm install --prefix "$work/pi" --no-audit --no-fund "@earendil-works/pi-coding-agent@$pi_version"
pi="$work/pi/node_modules/.bin/pi"

check() {
  local name="$1" package="$2" out
  export HOME="$work/home-$name"
  mkdir -p "$HOME" "$work/project-$name"
  cd "$work/project-$name"
  "$pi" install "$package"
  out="$(echo '{"type":"get_commands"}' | timeout 120 "$pi" --mode rpc --no-session 2>&1)" || true
  if ! grep -q '"name":"edges"' <<<"$out"; then
    echo "$name install: /edges was not registered" >&2
    echo "$out" >&2
    exit 1
  fi
  echo "$name install: ok"
}

# npm: the packed tarball, installed as a dependency.
cd "$repo"
npm pack --pack-destination "$work" >/dev/null
mkdir "$work/consumer"
cd "$work/consumer"
echo '{"private":true}' > package.json
"${install[@]}" "$work"/pi-edges-*.tgz
check npm "$work/consumer/node_modules/pi-edges"

# git: a fresh clone of HEAD; `prepare` builds dist during install.
git clone -q "$repo" "$work/clone"
cd "$work/clone"
"${install[@]}"
check git "$work/clone"
