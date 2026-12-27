import { defineConfig } from '@playwright/test'

const PORT = 8799

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  outputDir: '.wrangler/e2e-results',
  // DBを共有するため1件ずつ動かす
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    // パソコンに入っているブラウザを使う。別のものを使うときはE2E_CHANNELで指定する(chrome、msedgeなど)
    channel: process.env.E2E_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : 'chrome'),
  },
  webServer: {
    command: `tsx e2e/server.ts ${PORT}`,
    url: `http://localhost:${PORT}/`,
    timeout: 60_000,
  },
})
