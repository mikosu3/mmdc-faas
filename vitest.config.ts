import { readFileSync, readdirSync } from 'node:fs'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

// テストはWorkers上で動きファイルを読めないため、ここで読んで渡す
const fixtures = Object.fromEntries(
  readdirSync('test/fixtures')
    .filter((name) => !name.endsWith('.md'))
    .map((name) => [name, readFileSync(`test/fixtures/${name}`, 'base64')]),
)

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations('migrations'),
          TEST_FIXTURES: fixtures,
          X_CLIENT_ID: 'test-client',
          X_CLIENT_SECRET: 'test-secret',
          DEV_LOGIN_UID: 'dev',
        },
      },
    }),
  ],
  test: { include: ['test/**/*.test.ts'], setupFiles: ['./test/setup.ts'] },
}))
