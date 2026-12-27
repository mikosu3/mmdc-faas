import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { createMiddleware } from 'hono/factory'
import type { AppEnv, Ctx, User } from '../env.ts'

const COOKIE = 'mmdc_session'
const LIFETIME = 14 * 24 * 60 * 60

const isHttps = (c: Ctx) => new URL(c.req.url).protocol === 'https:'
const now = () => Math.floor(Date.now() / 1000)

export const cookieOptions = (c: Ctx, maxAge: number) =>
  ({ httpOnly: true, sameSite: 'Lax', path: '/', secure: isHttps(c), maxAge }) as const

export const randomToken = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function createSession(c: Ctx, userId: number) {
  const token = randomToken()
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()),
    c.env.DB.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').bind(await hashToken(token), userId, now() + LIFETIME),
  ])
  setCookie(c, COOKIE, token, cookieOptions(c, LIFETIME))
}

export async function destroySession(c: Ctx) {
  const token = getCookie(c, COOKIE)
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await hashToken(token)).run()
  deleteCookie(c, COOKIE, { path: '/', secure: isHttps(c) })
}

/** Cookieからログインユーザーを復元する。BANされたユーザーは未ログイン扱い */
export const loadUser = createMiddleware<AppEnv>(async (c, next) => {
  c.set('user', null)
  const token = getCookie(c, COOKIE)
  if (token) {
    const id = await hashToken(token)
    const row = await c.env.DB.prepare(
      `SELECT u.id, u.uid, u.screen_name, u.name, u.is_admin, u.is_ban, s.expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = ? AND s.expires_at > ? AND u.is_ban = 0`,
    )
      .bind(id, now())
      .first<User & { expires_at: number }>()
    if (row) {
      c.set('user', row)
      // 期限の延長は1日1回程度に抑え、毎リクエストの書き込みを避ける
      if (row.expires_at < now() + LIFETIME - 24 * 60 * 60) {
        await c.env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').bind(now() + LIFETIME, id).run()
        setCookie(c, COOKIE, token, cookieOptions(c, LIFETIME))
      }
    }
  }
  await next()
})

export const requireLogin = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get('user')) return redirectWith(c, '/', 'notice', 'ログインしてください。')
  await next()
})

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get('user')?.is_admin) return c.redirect('/', 303)
  await next()
})

/** requireLoginを通過したルートで使う */
export function currentUser(c: Ctx): User {
  const user = c.get('user')
  if (!user) throw new Error('ログインが必要なルートにrequireLoginが設定されていません')
  return user
}

export type Flash = { type: 'notice' | 'alert'; message: string }

export function redirectWith(c: Ctx, to: string, type: Flash['type'], message: string) {
  setCookie(c, 'flash', JSON.stringify({ type, message }), cookieOptions(c, 60))
  return c.redirect(to, 303)
}

export function takeFlash(c: Ctx): Flash | null {
  const raw = getCookie(c, 'flash')
  if (!raw) return null
  deleteCookie(c, 'flash', { path: '/', secure: isHttps(c) })
  try {
    const flash = JSON.parse(raw)
    return typeof flash?.message === 'string' ? { type: flash.type === 'alert' ? 'alert' : 'notice', message: flash.message } : null
  } catch {
    return null
  }
}
