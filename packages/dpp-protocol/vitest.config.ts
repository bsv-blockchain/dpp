import { configDefaults, defineConfig } from 'vitest/config'

const oneColor = 'test/oneColor'

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'protocol', exclude: [...configDefaults.exclude, `${oneColor}/**`] } },
      // Signing and replaying wallet histories can take longer than five seconds on a busy runner.
      { test: { name: '1color', dir: oneColor, testTimeout: 15_000 } },
    ],
  },
})
