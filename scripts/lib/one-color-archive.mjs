import assert from 'node:assert/strict'
import { chmodSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import release from '../../release/archive/dpp-release-2026-12.json' with { type: 'json' }

// The first handover ships its own locked consumer. Only its DPP packages
// come from this archived release. Check other dependencies against the build.
export const previewVersions = new Map(release.packages.map(({ name, version }) => [name, version]))

// npm pack records file modes. Apply the reviewed modes to disposable copies
// inside the private staging directory, leaving the caller's umask untouched.
export function setArchiveModes(stage, ownerOnly = []) {
  const files = new Set()
  for (const entry of readdirSync(stage, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    assert(entry.isFile(), 'Expected a regular file in the archive staging directory')
    files.add(join(entry.parentPath, entry.name))
  }
  const restricted = new Set(ownerOnly.map(name => join(stage, name)))
  for (const path of restricted) assert(files.has(path), 'Missing owner-only archive entry ' + path)
  for (const path of files) chmodSync(path, restricted.has(path) ? 0o600 : 0o644)
}
