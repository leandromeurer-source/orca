#!/bin/bash
# Build the local Onça app from this worktree and install it in /Applications/Onça.app.
# Keeps the separate Onça profile (see ONCA-LOCAL.md). Close Onça before installing.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"

export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin${PATH:+:$PATH}"
export CSC_IDENTITY_AUTO_DISCOVERY=false

pnpm install --frozen-lockfile --prefer-offline
if [ -f mobile/package.json ]; then
  pnpm -C mobile install --frozen-lockfile --prefer-offline
fi
pnpm run build:desktop
pnpm run build:native
pnpm run ensure:electron-runtime
node config/scripts/desktop-distribution/macos/build-mac-local.mjs --arm64 --dir
node config/scripts/onca-local/install-mac-build.mjs
