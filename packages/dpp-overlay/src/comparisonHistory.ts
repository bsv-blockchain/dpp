import { createHash } from 'node:crypto'
import { closeSync, fsyncSync, linkSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'

type Seen = Map<string, boolean>
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const format = 'dpp-index-retention@1'

/** Remember the union, even when a peer is behind. One peer losing data must never resolve the other's incident. */
export class ComparisonHistory {
  private readonly retained: Seen = new Map()
  private previous?: string
  alerting = false

  constructor(private readonly file?: string, private readonly scope = '', initialise = false, private readonly retraction?: string) {
    if (initialise && !file) throw new Error('COMPARE_INITIALISE requires COMPARE_STATE_FILE')
    if (retraction && (!file || initialise)) throw new Error('COMPARE_RETRACTION requires a prior checkpoint')
    if (!file) return
    try {
      if (initialise) {
        if (lstatSync(file, { throwIfNoEntry: false })) throw new Error()
        return
      }
      if (!lstatSync(file).isFile()) throw new Error()
      this.previous = readFileSync(file, 'utf8')
      const { entries, alerting } = JSON.parse(this.previous)
      if (typeof alerting !== 'boolean' || !Array.isArray(entries)) throw new Error()
      for (const [key, proved] of entries) {
        if (typeof key !== 'string' || !/^tm_(dpp|attestation|uora_dpp)\/[0-9a-f]{64}\.\d+$/.test(key) ||
          typeof proved !== 'boolean') throw new Error()
        this.retained.set(key, proved)
      }
      // Re-encoding also checks the version, scope, checksum and absence of duplicate entries.
      if (this.encode(alerting) !== this.previous) throw new Error()
      if (retraction && this.retained.get('tm_dpp/' + retraction) !== false) throw new Error()
      this.alerting = alerting
    } catch {
      throw new Error('Cannot initialise or resume comparison state. Check the file, peer pair and initialisation setting.')
    }
  }

  compare(topic: string, left: Seen, right: Seen) {
    const retraction = topic === 'tm_dpp' ? this.retraction : undefined
    const prefix = topic + '/'
    for (const seen of [left, right]) {
      for (const [id, proved] of seen) {
        const key = prefix + id
        this.retained.set(key, proved || this.retained.get(key) === true)
      }
    }
    const losses = (seen: Seen) => {
      const missing: string[] = []
      const lostProof: string[] = []
      for (const [key, proved] of this.retained) {
        if (!key.startsWith(prefix)) continue
        const id = key.slice(prefix.length)
        if (id === retraction) continue
        if (!seen.has(id)) missing.push(id)
        else if (proved && !seen.get(id)) lostProof.push(id)
      }
      return { missing: missing.sort(), lostProof: lostProof.sort() }
    }
    const a = losses(left)
    const b = losses(right)
    return { left: a, right: b, retraction, ok: !(a.missing.length || a.lostProof.length || b.missing.length || b.lostProof.length) }
  }

  private encode(alerting: boolean) {
    const data = { format, scope: hash(this.scope), alerting, entries: [...this.retained] }
    return JSON.stringify({ ...data, checksum: hash(JSON.stringify(data)) }) + '\n'
  }

  /** One writer per private file. A stale temporary file after interruption requires operator inspection. */
  save(alerting: boolean, reconciled = false) {
    this.alerting = alerting
    if (!this.file || (this.previous === undefined && this.retained.size === 0)) return
    if (reconciled && this.retraction) this.retained.delete('tm_dpp/' + this.retraction)
    const next = this.encode(alerting)
    const temporary = this.file + '.pending'
    let renamed = false
    const fd = openSync(temporary, 'wx', 0o600)
    try {
      try {
        writeFileSync(fd, next)
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      if (this.previous === undefined) {
        linkSync(temporary, this.file)
      } else {
        if (!lstatSync(this.file).isFile() || readFileSync(this.file, 'utf8') !== this.previous) throw new Error('State changed')
        renameSync(temporary, this.file)
        renamed = true
      }
      this.previous = next
    } finally {
      if (!renamed) unlinkSync(temporary)
    }
  }
}
