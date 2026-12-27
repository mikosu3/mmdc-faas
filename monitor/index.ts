// トップページの死活監視。5分ごとに確認し、状態が変わったときだけメールで知らせる
import { formatJst } from '../src/lib/time.ts'

export type MonitorEnv = {
  STATE: Pick<KVNamespace, 'get' | 'put'>
  EMAIL: { send: (message: { to: string; from: string; subject: string; text: string }) => Promise<unknown> }
  TARGET_URL: string
  ALERT_FROM: string
  ALERT_TO?: string
}
type State = { up: boolean; since: number }

const STATE_KEY = 'top'
const TIMEOUT = 15_000
const RETRY_WAIT = 20_000

/** 正常ならnull、異常なら理由を返す。DBの障害はエラー画面(500)として返るので、ステータスで分かる */
export async function check(url: string, fetcher: typeof fetch = fetch): Promise<string | null> {
  try {
    const response = await fetcher(url, { redirect: 'manual', cache: 'no-store', headers: { 'User-Agent': 'mmdc-monitor' }, signal: AbortSignal.timeout(TIMEOUT) })
    const body = await response.text()
    if (response.status !== 200) return `ステータスコード ${response.status}`
    return body.includes('MMDクレジット') ? null : 'ページの内容が想定と違う'
  } catch (error) {
    return error instanceof Error && error.name === 'TimeoutError' ? `${TIMEOUT / 1000}秒以内に応答がない` : `接続できない(${error instanceof Error ? error.message : error})`
  }
}

type Options = { fetcher?: typeof fetch; wait?: (ms: number) => Promise<unknown>; now?: number }

export async function monitor(env: MonitorEnv, { fetcher, wait = (ms) => scheduler.wait(ms), now = Date.now() }: Options = {}) {
  let reason = await check(env.TARGET_URL, fetcher)
  if (reason) {
    // 一時的な通信の乱れで知らせないよう、少し待ってもう一度確かめる
    await wait(RETRY_WAIT)
    reason = await check(env.TARGET_URL, fetcher)
  }
  const up = !reason
  if (reason) console.error(`監視: 異常 ${reason}`)

  const previous = await env.STATE.get<State>(STATE_KEY, 'json')
  if ((previous?.up ?? true) !== up) {
    if (!env.ALERT_TO) throw new Error('ALERT_TOが未設定のため通知できません')
    const minutes = previous ? Math.round((now - previous.since) / 60_000) : 0
    await env.EMAIL.send({
      to: env.ALERT_TO,
      from: env.ALERT_FROM,
      subject: up ? '【復旧】MMDクレジット' : '【障害】MMDクレジットに接続できません',
      text: `${up ? `復旧しました。停止していた時間は約${minutes}分です。` : `トップページを2回続けて確認できませんでした。\n理由: ${reason}`}\n\n日時: ${formatJst(new Date(now).toISOString().slice(0, -1))}\nURL: ${env.TARGET_URL}\n`,
    })
  }
  // 送信に失敗したらここまで来ないので、次の確認でもう一度知らせる
  if (previous?.up !== up) await env.STATE.put(STATE_KEY, JSON.stringify({ up, since: now } satisfies State))
}

export default {
  scheduled: (_controller, env) => monitor(env),
} satisfies ExportedHandler<MonitorEnv>
