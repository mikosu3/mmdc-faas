import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker, { check, monitor, type MonitorEnv } from '../monitor/index.ts'

const OK = () => new Response('<title>MMDクレジット</title>')
const ERROR = () => new Response('予期せぬエラーが発生しました。', { status: 500 })
const START = Date.UTC(2026, 11, 28, 0, 0)

let store: Map<string, string>
let mails: { to: string; from: string; subject: string; text: string }[]
let env: MonitorEnv
let sendFails: boolean

beforeEach(() => {
  store = new Map()
  mails = []
  sendFails = false
  env = {
    STATE: {
      get: async (key: string) => JSON.parse(store.get(key) ?? 'null'),
      put: async (key: string, value: string) => void store.set(key, value),
    } as unknown as MonitorEnv['STATE'],
    EMAIL: {
      send: async (mail) => {
        if (sendFails) throw new Error('送信失敗')
        mails.push(mail)
      },
    },
    TARGET_URL: 'https://mmdc.test/',
    ALERT_FROM: 'monitor@mmdc.test',
    ALERT_TO: 'admin@mmdc.test',
  }
})

/** responsesを順番に返しながら1回分の監視を行い、確認した回数を返す */
async function run(responses: (() => Response)[], minutes = 0) {
  let calls = 0
  const fetcher = (async () => responses[calls++]!()) as unknown as typeof fetch
  await monitor(env, { fetcher, wait: async () => {}, now: START + minutes * 60_000 })
  return calls
}

describe('死活監視', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('定期実行で、設定したURLを確認して状態を保存すること', async () => {
    const fetch = vi.fn(async (_url: string) => OK())
    vi.stubGlobal('fetch', fetch)
    await worker.scheduled({} as ScheduledController, env)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://mmdc.test/'])
    expect(JSON.parse(store.get('top')!)).toMatchObject({ up: true })
  })

  it('正常な間は通知しないこと', async () => {
    expect(await run([OK])).toBe(1)
    expect(await run([OK], 5)).toBe(1)
    expect(mails).toEqual([])
  })

  it('1回だけの失敗では通知しないこと', async () => {
    expect(await run([ERROR, OK])).toBe(2)
    expect(mails).toEqual([])
  })

  it('続けて失敗すると1回だけ障害を通知し、復旧も1回だけ通知すること', async () => {
    await run([OK])
    await run([ERROR, ERROR], 5)
    await run([ERROR, ERROR], 10)
    expect(mails).toHaveLength(1)
    expect(mails[0]).toMatchObject({ to: 'admin@mmdc.test', from: 'monitor@mmdc.test', subject: '【障害】MMDクレジットに接続できません' })
    expect(mails[0]!.text).toContain('ステータスコード 500')
    expect(mails[0]!.text).toContain('2026/12/28 09:05:00')

    await run([OK], 25)
    await run([OK], 30)
    expect(mails).toHaveLength(2)
    expect(mails[1]!.subject).toBe('【復旧】MMDクレジット')
    expect(mails[1]!.text).toContain('約20分')
  })

  it('最初の確認から落ちている場合も通知すること', async () => {
    await run([ERROR, ERROR])
    expect(mails).toHaveLength(1)
  })

  it('メールの送信に失敗したら、次の確認でもう一度知らせること', async () => {
    sendFails = true
    await expect(run([ERROR, ERROR])).rejects.toThrow('送信失敗')
    sendFails = false
    await run([ERROR, ERROR], 5)
    expect(mails).toHaveLength(1)
  })

  it('通知先が未設定ならエラーにし、状態を変えないこと', async () => {
    env.ALERT_TO = undefined
    await expect(run([ERROR, ERROR])).rejects.toThrow('ALERT_TO')
    expect(store.size).toBe(0)
  })

  it('つながらない、応答がない、内容が違う場合を異常とみなすこと', async () => {
    const reject = (error: Error) => (async () => Promise.reject(error)) as unknown as typeof fetch
    expect(await check('https://mmdc.test/', reject(new Error('refused')))).toContain('接続できない')
    expect(await check('https://mmdc.test/', reject(new DOMException('', 'TimeoutError')))).toContain('応答がない')
    expect(await check('https://mmdc.test/', (async () => new Response('別のページ')) as unknown as typeof fetch)).toContain('内容')
    expect(await check('https://mmdc.test/', (async () => new Response(null, { status: 302 })) as unknown as typeof fetch)).toContain('302')
  })
})
