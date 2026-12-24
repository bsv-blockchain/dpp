import type { Health, RegistrationReceipt } from './api'

// One key per item so two tabs never replace each other's receipt. Product fields stay on the server.
export function registrationKeys(userId: string, brandId: string, network: Health['network'], storage?: Storage) {
  const prefix = 'dpp-registration:' + JSON.stringify([userId, brandId, network]) + ':'
  // When the browser blocks storage the live page can still show and check the server receipt.
  try { storage ??= window.localStorage } catch { storage = undefined }
  return {
    save(id: string) {
      try { storage?.setItem(prefix + id, 'pending') } catch { storage = undefined }
    },
    forget(id: string) { storage?.removeItem(prefix + id) },
    list() {
      const ids: string[] = []
      if (!storage) return ids
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i)
        if (key?.startsWith(prefix)) ids.push(key.slice(prefix.length))
      }
      return ids
    },
  }
}

/** Poll only the status route, with at most one outstanding request. Navigation cancels the next check. */
export function observeRegistration(
  check: () => Promise<RegistrationReceipt>,
  update: (receipt: RegistrationReceipt | undefined, stopped: boolean) => void,
) {
  let attempts = 0
  let stopped = false
  let timer: ReturnType<typeof setTimeout>
  async function poll() {
    const receipt = await check().catch(() => undefined)
    if (stopped) return
    const done = ++attempts >= 6 || (receipt != null && receipt.status !== 'pending')
    update(receipt, done)
    if (!done) timer = setTimeout(poll, 3000)
  }
  void poll()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
