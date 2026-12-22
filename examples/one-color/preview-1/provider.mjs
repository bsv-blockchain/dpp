// Restore the original preview.1 files only in the packers' temporary
// compilation directories. Check each reviewed digest before packing.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { hash } from '../wallet/handover/integrity.mjs'

const reviewed = {
  provider: {
    'packages/dpp-overlay/experimental/oneColor/client.js': 'c2fcb2ead3c94ef92a020cfeca5b5d44e8c86ae2f8e882e5f6494defc46930d4',
    'packages/dpp-overlay/experimental/oneColor/colour.js': '7e162a2249e7ed2c795efcbbfc430e330a8e7e586bda8a13ae74a6fd21e23d2a',
    'packages/dpp-overlay/src/index.js': '5060eb73c96d701cce22d3412e2d34fa0406905df0954a2d4b535d837e69e741',
    'packages/dpp-overlay/src/sync.js': 'd8a94a1f2fb0af695305a33b18c02609c8471e53e2088e2e5ab31dfe593bb2ed',
  },
  writer: {
    'packages/dpp-overlay/experimental/oneColor/delivery.js': 'fcae2d7c70f1191e97dbf8483c7f2c2bc641965324f1419708434be7c1a2a04a',
    'packages/dpp-protocol/experimental/oneColor/publication.js': 'c8968d1b6da19ced549f88cdc28e6ae35621165acd0c07d5508cdf776e0840c6',
    'packages/dpp-protocol/experimental/oneColor/walletReview.js': 'c6fd96969035ee92349a6ec0c0e8897bc8d40720c5b8fe06be446704d75f5679',
    'packages/dpp-protocol/experimental/oneColor/writer.js': '77d9060de3006a5dd34eb49ccf198cfa4ca2e51a1b41b8b15d43fe122cd3ffcb',
  },
  allocation: {
    'packages/dpp-overlay/test/oneColor/network.js': '2a16cf3583c19082cb7c41368b36540d0cdfe0637aa15bdb498479b2a35b7fa8',
    'packages/dpp-protocol/experimental/oneColor/allocation.js': '48e3295d4617f5ad7bbb41f94771ef1f7b9817a0d7a1770e7f3e07751572f89e',
    'packages/dpp-protocol/test/oneColor/rice.js': '8658b1bb5523694ff6a169eeff56eaee9622eeaafef4f8e1715567928a8945a6',
  },
  declarations: {
    'packages/dpp-overlay/experimental/oneColor/client.d.ts': '0f3c084f7a692c7025640befc179ac9f805cb24f3139b6a9cb82637eaca797d5',
    'packages/dpp-overlay/experimental/oneColor/colour.d.ts': '9edf6345dc0d9e7759d948f866f193af807e986f5033204a96856a03c2cfb3f8',
    'packages/dpp-overlay/experimental/oneColor/delivery.d.ts': 'c27784a10bd55bb296d3dc795937edcfbf570043f11f1c44b0edde088043cb62',
    'packages/dpp-overlay/src/index.d.ts': 'd3e214894ab9b992413c99492bcf1a682a6faf26fa10c08a87c83edafc8f4532',
    'packages/dpp-overlay/src/sync.d.ts': '6a957250c8066fe613134fdcae4794ca1e82915f1323c1b4b3dff835b96adeb7',
    'packages/dpp-protocol/experimental/oneColor/publication.d.ts': 'fdcdc6f5425f5d0565344a3c5d00016bc4dc4bdb3c5e336f267e3c7cdb68dc71',
    'packages/dpp-protocol/experimental/oneColor/walletReview.d.ts': '921d5f3952ad10b7a0409916dbf2dcd0dee67bd3ed419ad55ee79172a46b54e2',
    'packages/dpp-protocol/experimental/oneColor/writer.d.ts': '00b2a21676545ffe9c7e76ccacb4637badcbc1d5afb9eb3e9b9dcd11c21ade57',
  },
}

export function restorePreviewProvider(directory, parts = ['provider']) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  for (const part of parts) {
    assert(Object.hasOwn(reviewed, part))
    execFileSync('git', ['apply', '--no-index', join(import.meta.dirname, part + '.patch')], { cwd: directory, env })
    for (const [name, digest] of Object.entries(reviewed[part])) {
      assert.equal(hash(join(directory, name)), digest, 'Changed preview file ' + name)
    }
  }
}
