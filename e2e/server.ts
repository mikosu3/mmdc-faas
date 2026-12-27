// ブラウザテスト用のサーバー。開発用のDBや.dev.varsには触れず、毎回空のDBから始める
import { spawn, spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'

const STATE = '.wrangler/e2e'
const wrangler = (...args: string[]) => ['node_modules/wrangler/bin/wrangler.js', ...args, '--persist-to', STATE]
const env = { ...process.env, CI: '1' }

rmSync(STATE, { recursive: true, force: true })
for (const args of [
  ['d1', 'migrations', 'apply', 'DB', '--local'],
  ['d1', 'execute', 'DB', '--local', '--file=seeds/dev.sql'],
]) {
  const { status } = spawnSync(process.execPath, wrangler(...args), { stdio: 'inherit', env })
  if (status !== 0) process.exit(1)
}

// 独自ドメインの設定(routes)があっても、localhostのまま動かす
const server = spawn(process.execPath, wrangler('dev', '--infer-origin-from-routes=false', '--port', process.argv[2]!, '--inspector-port', '0', '--env-file', '.dev.vars.example'), { stdio: 'inherit', env })
server.on('exit', (code) => process.exit(code ?? 1))
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.kill())
