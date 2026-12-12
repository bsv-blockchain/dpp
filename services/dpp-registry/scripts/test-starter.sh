#!/bin/sh
# Install the published starter in a disposable directory. The registry
# dependencies and the local, licensed GS1 cache must already be provisioned.
set -eu
: "${DPP_GS1_ARTEFACTS_DIR:?Set DPP_GS1_ARTEFACTS_DIR to the offline GS1 cache}"
DPP_GS1_ARTEFACTS_DIR=$(cd "$DPP_GS1_ARTEFACTS_DIR" && pwd)
export DPP_GS1_ARTEFACTS_DIR

cd "$(dirname "$0")/.."
scratch=$(mktemp -d "${TMPDIR:-/tmp}/dpp-starter.XXXXXXXX")
trap 'rm -rf "$scratch"' EXIT
trap 'exit 1' HUP INT TERM
archive="$scratch/create-dpp-app.tgz"
version=0.1.0-beta.5
digest='LZzuVM69CMv3fLGa9GdpGJvbMfE6gbXKejMk+WPMCSU0RNUO0eB8YKHfLohEZXRNyKAe24P9izsjYhLKaJ6/Hg=='
curl --proto '=https' --fail --silent --show-error --max-time 120 \
  "https://registry.npmjs.org/@bsv/create-dpp-app/-/create-dpp-app-$version.tgz" -o "$archive"
node -e '
  const file = require("node:fs").readFileSync(process.argv[1])
  const actual = require("node:crypto").createHash("sha512").update(file).digest("base64")
  if (actual !== process.argv[2]) throw new Error("Starter tarball digest mismatch")
' "$archive" "$digest"
tar -xzf "$archive" -C "$scratch" package/template
export DPP_STARTER_ROOT="$scratch/package/template"
(
  cd "$DPP_STARTER_ROOT"
  npm install --workspace api --omit=dev --ignore-scripts --no-audit --no-fund
)
node --import tsx test/integration/starter.ts
