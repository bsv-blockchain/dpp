#!/bin/sh
# Sourced by test-recovery.sh for the published image only.
setup_image() {
  network="dpp-recovery-${run:?}"
  registry_image=$(docker compose --env-file /dev/null -p "$network" -f ../../deploy/compose.registry.yml config --images)
  digest=${registry_image#ghcr.io/bsv-blockchain/dpp-registry@sha256:}
  case "$digest" in
    *[!0-9a-f]*|'') fail 'The Compose preset must pin a published registry digest.' ;;
  esac
  [ "$digest" != "$registry_image" ] && [ "${#digest}" -eq 64 ] || fail 'Invalid registry digest.'
  printf 'Using %s\n' "$registry_image"
  # Match the owner of the private bind mount on Linux. Keep the key files at 0600.
  owner="$(id -u):$(id -g)"
  dir=/drill
  mount="type=bind,src=${scratch:?},dst=$dir"
  if [ -n "${DPP_GS1_ARTEFACTS_DIR:-}" ]; then
    DPP_GS1_ARTEFACTS_DIR=$(cd "$DPP_GS1_ARTEFACTS_DIR" && pwd)
    export DPP_GS1_ARTEFACTS_DIR
  fi
  printf 'networks:\n  claims:\n    external: true\n    name: %s\n' "$network" >"${work:?}/network.yml"
}

# Run the fixture driver and CLI separately from the HTTP service. The image
# already contains Node, the SDK, the database driver and all four entry points.
run_node() {
  # Let init read the grant shipped in the image. Only the test driver needs
  # the full signed fixtures from the checkout.
  entry=$1
  set -- "$registry_image" node "$@"
  if [ "$entry" = --input-type=module ]; then
    fixture=attestation-anchor-v1.json
    if [ -n "${DPP_GS1_ARTEFACTS_DIR:-}" ]; then fixture=vectors/dpp/epcis-lifecycle/v1.json; fi
    set -- --mount "type=bind,src=$PWD/scripts/recovery-fixture.mjs,dst=/repo/services/dpp-registry/scripts/recovery-fixture.mjs,readonly" \
      --mount "type=bind,src=$PWD/../../fixtures/$fixture,dst=/repo/fixtures/$fixture,readonly" "$@"
  fi
  if [ -n "${DPP_GS1_ARTEFACTS_DIR:-}" ]; then
    set -- --mount "type=bind,src=$DPP_GS1_ARTEFACTS_DIR,dst=/gs1,readonly" -e DPP_GS1_ARTEFACTS_DIR=/gs1 "$@"
  fi
  docker run --rm -i --read-only --cap-drop ALL --security-opt no-new-privileges \
    --user "$owner" --network "$network" --mount "$mount" "$@"
}

start_image() {
  name="$network-$1-registry"
  export DPP_REGISTRY_CONFIG="$scratch/$1/server"
  set -- -f ../../deploy/compose.registry.yml -f ../../deploy/compose.registry-persistent.yml
  if [ -n "${DPP_GS1_ARTEFACTS_DIR:-}" ]; then
    set -- "$@" -f ../../deploy/compose.registry-epcis.yml
  fi
  # Compose run leaves the service ports unpublished. Only the disposable
  # client on this internal network needs HTTP access.
  server=$(docker compose --env-file /dev/null -p "$network" "$@" -f "$work/network.yml" \
    run --rm --no-deps --pull never -d --user "$owner" --name "$name" registry)
  [ "$(docker inspect --format '{{.Config.Image}}' "$server")" = "$registry_image" ] ||
    fail 'The service image differs from the registry pin.'
  address=$name:4000
  tries=0
  until docker logs "$server" 2>&1 | grep -q '"event":"ready"'; do
    docker inspect "$server" >/dev/null 2>&1 || fail "Registry startup failed at $address."
    tries=$((tries + 1))
    [ "$tries" -lt 150 ] || fail 'Registry readiness timed out.'
    sleep 0.2
  done
}

offline_reader() {
  # Give the checker the public snapshots, admission and receipt only.
  mkdir "$scratch/evidence"
  cp "$scratch/identity.json" "$scratch/admission.json" "$scratch/receipt.json" \
    "$scratch"/admitted-*.json "$scratch"/source-*.json "$scratch"/restarted-*.json \
    "$scratch"/restored-*.json "$scratch/evidence/"
  network=none
  mount="type=bind,src=$scratch/evidence,dst=$dir,readonly"
}
