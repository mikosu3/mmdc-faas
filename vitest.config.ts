import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

// VS Codeのターミナルは「c:」と小文字で始まることがあり、そのままだとclientのテストが動かない
process.chdir(realpathSync.native('.'))

// テストはWorkers上で動きファイルを読めないため、ここで読んで渡す
const fixtures = Object.fromEntries(
  readdirSync('test/fixtures')
    .filter((name) => !name.endsWith('.md'))
    .map((name) => [name, readFileSync(`test/fixtures/${name}`, 'base64')]),
)

export default defineConfig(async () => ({
  test: {
    coverage: {
      // Workers上ではv8方式が使えない
      provider: 'istanbul' as const,
      include: ['src/**/*.{ts,tsx}', 'monitor/**/*.ts'],
      reporter: ['text'],
    },
    projects: [
      {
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
        test: { name: 'worker', include: ['test/**/*.test.ts'], setupFiles: ['./test/setup.ts'] },
      },
      // ブラウザで動くコードは、Workersではなく擬似的なブラウザで試す
      { test: { name: 'client', include: ['src/client/**/*.test.ts'], environment: 'happy-dom' } },
    ],
  },
}))
