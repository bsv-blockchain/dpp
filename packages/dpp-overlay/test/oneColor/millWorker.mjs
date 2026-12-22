// Run the replacement in a clean Node process with the same sources as
// the test. Only resolve local TypeScript imports within these packages.
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'

const packages = ['dpp-overlay', 'dpp-protocol'].map(name => new URL('../../../' + name + '/', import.meta.url).href)
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL?.endsWith('.ts')) {
      const url = new URL(specifier.slice(0, -3) + '.ts', context.parentURL)
      if (packages.some(root => url.href.startsWith(root)) && existsSync(url)) {
        return { url: url.href, shortCircuit: true }
      }
    }
    return next(specifier, context)
  },
})
if (process.argv[2] === 'store') await import('./millStoreWorker.ts')
else if (process.argv[2] === 'archive') await import('./millArchiveWorker.ts')
else if (process.argv[2] === 'transfer') await import('./millTransferWorker.ts')
else await import('./millReplacement.ts')
