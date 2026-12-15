#!/usr/bin/env bash
# Run from the repository root with a clean output directory.
set -euo pipefail
if [[ $# != 1 && ( $# != 2 || ${2:-} != --check-inputs ) ]]; then
  echo 'Usage: rehearse-image.sh OUTPUT_DIRECTORY [--check-inputs]' >&2
  exit 1
fi
out=$(cd "${1:?Pass an output directory}" && pwd)
archive="$out/registry.oci.tar"
service=services/dpp-registry
revision=$(git rev-parse HEAD)
work=$(mktemp -d "$out/registry.XXXXXXXX")
container=
image=
cleanup() {
  if [[ -n "$container" ]]; then docker stop "$container" >/dev/null || true; fi
  if [[ -n "$image" ]]; then docker image rm "$image" >/dev/null 2>&1 || true; fi
  rm -rf "$work"
}
trap cleanup EXIT

# Read the labels, Docker context and test vectors from the same commit.
git archive "$revision" -- .nvmrc LICENSE NOTICE PATENTS release contracts fixtures "$service" | tar -x -C "$work"
cd "$work"
version=$(jq -er 'select(.private == true and .name == "dpp-registry") | .version' "$service/package.json")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9.-]+)?$ && ${#version} -le 128 ]] || {
  echo "Invalid registry version tag" >&2
  exit 1
}
set_id=$(jq -er '.dpp.releaseSet | select(test("^dpp-release-[a-z0-9-]+$"))' "$service/package.json")
# The registry can stay on a reviewed dependency set after the npm release advances.
declaration="release/$set_id.json"
if [[ ! -e "$declaration" ]]; then declaration="release/archive/$set_id.json"; fi
jq -es --arg id "$set_id" '
  length == 1 and .[0].releaseSet == $id and .[0].images.registry == "ghcr.io/bsv-blockchain"
' "$declaration" >/dev/null || { echo "Invalid registry release set in $declaration" >&2; exit 1; }
node=$(cat .nvmrc)
if [[ ${2:-} == --check-inputs ]]; then
  echo "DPP Registry $version uses $declaration at $revision"
  exit 0
fi

# GitHub displays the description on the multi-platform index. Include it
# and the independent service version in the bytes approved for publication.
description=$(sed -n 's/^[[:space:]]*org\.opencontainers\.image\.description="\([^"]*\)".*/\1/p' "$service/Dockerfile")
[[ "$description" == "Developer preview."* && ${#description} -le 512 ]] || {
  echo "Expected the registry developer preview description" >&2
  exit 1
}
docker buildx build -f "$service/Dockerfile" \
  --platform linux/amd64,linux/arm64 --output "type=oci,dest=$archive" \
  --annotation "index:org.opencontainers.image.description=$description" \
  --annotation "index:org.opencontainers.image.version=$version" \
  --build-arg "SOURCE_REVISION=$revision" \
  --label "org.opencontainers.image.version=$version" \
  --label "io.github.bsv-blockchain.dpp.release-set=$set_id" \
  --label "io.github.bsv-blockchain.dpp.package=dpp-registry" \
  --label "io.github.bsv-blockchain.dpp.node=$node" \
  --label "io.github.bsv-blockchain.dpp.source-state=committed" \
  --label "io.github.bsv-blockchain.dpp.licence-scope=Apache-2.0 for this repository's code. The base image and dependencies keep their own terms." .

skopeo inspect --raw "oci-archive:$archive" > "$work/index.json"
jq -e --arg description "$description" --arg version "$version" '
  .annotations["org.opencontainers.image.description"] == $description and
  .annotations["org.opencontainers.image.version"] == $version and
  ([.manifests[] | select(.annotations["vnd.docker.reference.type"] != "attestation-manifest")
  | .platform | .os + "/" + .architecture] | sort == ["linux/amd64","linux/arm64"])' "$work/index.json"
digest=$(sha256sum "$work/index.json" | cut -d' ' -f1)
fixture=fixtures/attestation-anchor-v1.json
passport=$(jq -r .claim.passportId "$fixture")
exporter=$(jq -r .anchor.anchoredBy "$fixture")
vector="$PWD/$service/fixtures/registry-archive-v1.json"

for arch in amd64 arm64; do
  echo "Checking linux/$arch"
  image="registry-rehearsal:$digest-$arch"
  skopeo --override-os linux --override-arch "$arch" copy "oci-archive:$archive" "docker-archive:$work/$arch.tar:$image"
  docker load -i "$work/$arch.tar"
  docker image inspect "$image" | jq -e --arg arch "$arch" --arg rev "$revision" --arg version "$version" '
    .[0] | .Architecture == $arch and .Config.User == "node" and
    .Config.Labels["org.opencontainers.image.revision"] == $rev and
    .Config.Labels["org.opencontainers.image.version"] == $version'
  args=(--rm --pull=never --platform "linux/$arch" --read-only --cap-drop ALL --security-opt no-new-privileges)
  docker run "${args[@]}" --network none --mount "type=bind,src=$vector,dst=/vector.json,readonly" \
    "$image" node dist/check.js /vector.json --passport "$passport" --exporter "$exporter" |
    jq -e '.structureValid and .signatureValid and .inventoryVerified'

  container=$(docker run "${args[@]}" --init -d -p 127.0.0.1::4000 "$image")
  base="http://$(docker port "$container" 4000/tcp)"
  curl -fs --retry 10 --retry-all-errors --retry-delay 1 --max-time 10 "$base/health" | jq -e '.status == "ready"'
  jq -c .claim "$fixture" > "$work/claim.json"
  for expected in 202 409; do
    status=$(curl -sS -o "$work/$expected.json" -w '%{http_code}' --json "@$work/claim.json" "$base/attestations")
    [[ "$status" == "$expected" ]] || { echo "Expected HTTP $expected, received $status" >&2; exit 1; }
  done
  jq -e --arg id "$(jq -r .anchor.attestationId "$fixture")" '.attestationId == $id and .anchored == false' "$work/202.json"
  jq -e '.error == "duplicate_attestation"' "$work/409.json"
  docker stop "$container" >/dev/null
  # Docker can return from stop before --rm has released the image.
  for ((attempt=0; attempt<50; attempt++)); do
    docker container inspect "$container" >/dev/null 2>&1 || break
    sleep 0.1
  done
  container=
  docker image rm "$image" >/dev/null
  image=
done

printf 'DPP Registry developer preview from %s (%s), linux/amd64 and linux/arm64\n\nTag dpp-registry:%s\n\n%s\n\nRun ID %s\n\nApproval %s\n' \
  "$revision" "$set_id" "$version" "$description" "${GITHUB_RUN_ID:-local}" "$digest" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
