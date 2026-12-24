// Exercise the web client's storage and timers without rendering or contacting a wallet.
import { afterEach, expect, it, vi } from 'vitest'
import { observeRegistration, registrationKeys } from '../../web/src/lib/registrations'

afterEach(() => vi.useRealTimers())

it('restores one reference per item after navigation and keeps account, brand and network separate', () => {
  const saved = new Map<string, string>()
  const storage: Storage = {
    get length() { return saved.size },
    key: i => [...saved.keys()][i] ?? null,
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => { saved.set(key, value) },
    removeItem: key => { saved.delete(key) },
    clear: () => saved.clear(),
  }
  const open = (user = 'alice', brand = 'sample', network: 'main' | 'test' = 'test') =>
    registrationKeys(user, brand, network, storage)
  open().save('one')
  open().save('two')
  expect(open('bob').list()).toEqual([])
  expect(open('alice', 'other').list()).toEqual([])
  expect(open('alice', 'sample', 'main').list()).toEqual([])
  expect(open().list()).toEqual(['one', 'two'])
  open().forget('one')
  expect(open().list()).toEqual(['two'])
})

it('stops after six checks, cancels on navigation and stops as soon as the original result is known', async () => {
  vi.useFakeTimers()
  const check = vi.fn().mockRejectedValue(new Error('temporary outage'))
  const update = vi.fn()
  const cancel = observeRegistration(check, update)
  cancel()
  await vi.runAllTimersAsync()
  expect(update).not.toHaveBeenCalled()
  check.mockClear()
  observeRegistration(check, update)
  await vi.runAllTimersAsync()
  expect(check).toHaveBeenCalledTimes(6)
  expect(update).toHaveBeenLastCalledWith(undefined, true)
  check.mockClear().mockResolvedValueOnce({ status: 'pending' }).mockResolvedValueOnce({ status: 'accepted' })
  observeRegistration(check, update)
  await vi.runAllTimersAsync()
  expect(check).toHaveBeenCalledTimes(2)
  expect(update).toHaveBeenLastCalledWith({ status: 'accepted' }, true)
})
