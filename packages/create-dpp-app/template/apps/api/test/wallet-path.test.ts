import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Setup } from '@bsv/wallet-toolbox'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loadConfig } from '../src/config.js'
import { openToolboxWallet, resolveWalletFile } from '../src/wallet.js'

let root: string
let api: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'dpp-wallet-path-')))
  api = join(root, 'apps', 'api')
  mkdirSync(api, { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function existing(file: string) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, 'wallet fixture')
}

it.each([{}, { WALLET_FILE: 'custom/funded.sqlite' }])('opens the same project wallet for the CLI and API with %j', (env) => {
  const file = loadConfig(env).wallet.filePath
  for (const cwd of [root, api]) expect(resolveWalletFile(file, root, cwd)).toBe(resolve(root, file))
  existing(resolve(root, file))
  for (const cwd of [root, api]) expect(resolveWalletFile(file, root, cwd)).toBe(resolve(root, file))
})

it('preserves an existing API workspace wallet until its operator moves it', () => {
  const file = 'custom/wallet.db'
  existing(resolve(api, file))
  for (const cwd of [root, api]) expect(resolveWalletFile(file, root, cwd)).toBe(resolve(api, file))
})

it('requires an explicit choice between existing wallets and honours either absolute path', () => {
  const file = 'wallet.sqlite'
  existing(join(root, file))
  existing(join(api, file))
  for (const cwd of [root, api]) {
    expect(() => resolveWalletFile(file, root, cwd)).toThrow(/absolute WALLET_FILE/)
    for (const dir of [root, api]) expect(resolveWalletFile(join(dir, file), root, cwd)).toBe(join(dir, file))
  }
})

it('recognises a symbolic link to the same wallet', () => {
  const file = 'wallet.sqlite'
  existing(join(api, file))
  symlinkSync(join(api, file), join(root, file))
  expect(resolveWalletFile(file, root, api)).toBe(join(api, file))
})

it('requires an absolute path for a previous wallet opened from an unrelated working directory', () => {
  const file = 'wallet.sqlite'
  const elsewhere = join(root, 'old-service-cwd')
  existing(join(elsewhere, file))
  expect(() => resolveWalletFile(file, root, elsewhere)).toThrow(/absolute WALLET_FILE/)
  expect(resolveWalletFile(join(elsewhere, file), root, elsewhere)).toBe(join(elsewhere, file))
})

it('hands the project-relative filename to SQLite when the API opens its wallet', async () => {
  const file = 'wallet-path-' + process.pid + '.sqlite'
  const stop = new Error('stop before opening SQLite')
  const open = vi.spyOn(Setup, 'createSQLiteKnex').mockImplementation(() => { throw stop })
  try {
    await expect(openToolboxWallet({ network: 'test', rootKeyHex: '11'.repeat(32), filePath: file })).rejects.toBe(stop)
    expect(open).toHaveBeenCalledWith(resolve(import.meta.dirname, '../../..', file))
  } finally {
    open.mockRestore()
  }
})

it('requires an explicit path for hard links that could have separate SQLite journals', () => {
  const file = 'wallet.sqlite'
  existing(join(api, file))
  linkSync(join(api, file), join(root, file))
  expect(() => resolveWalletFile(file, root, api)).toThrow(/absolute WALLET_FILE/)
})

it('preserves the explicit SQLite in-memory filename', () => {
  expect(resolveWalletFile(':memory:', root, api)).toBe(':memory:')
})
