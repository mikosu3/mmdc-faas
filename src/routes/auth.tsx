import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { Hono } from 'hono'
import type { AppEnv } from '../env.ts'
import { cookieOptions, createSession, destroySession, randomToken, redirectWith } from '../lib/session.ts'
import { nowUtc } from '../lib/time.ts'

export const auth = new Hono<AppEnv>()

const STATE_COOKIE = 'mmdc_oauth'
const redirectUri = (url: string) => `${new URL(url).origin}/auth/twitter/callback`

async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return btoa(String.fromCharCode(...new Uint8Array(digest))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

// X OAuth 2.0 Authorization Code Flow with PKCE
auth.get('/auth/twitter', async (c) => {
  if (!c.env.X_CLIENT_ID || !c.env.X_CLIENT_SECRET) return redirectWith(c, '/', 'alert', 'ログインの設定が完了していません。')
  const state = randomToken()
  const verifier = randomToken()
  setCookie(c, STATE_COOKIE, `${state}.${verifier}`, cookieOptions(c, 600))
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: c.env.X_CLIENT_ID,
    redirect_uri: redirectUri(c.req.url),
    scope: 'tweet.read users.read',
    state,
    code_challenge: await codeChallenge(verifier),
    code_challenge_method: 'S256',
  })
  return c.redirect(`https://x.com/i/oauth2/authorize?${params}`)
})

async function fetchProfile(clientId: string, secret: string, code: string, verifier: string, redirect: string) {
  const token = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${clientId}:${secret}`)}` },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier }),
  })
  if (!token.ok) throw new Error(`Xのトークン取得に失敗: ${token.status}`)
  const { access_token } = await token.json<{ access_token: string }>()
  const me = await fetch('https://api.x.com/2/users/me', { headers: { Authorization: `Bearer ${access_token}` } })
  if (!me.ok) throw new Error(`Xのユーザー取得に失敗: ${me.status}`)
  const { data } = await me.json<{ data?: { id: string; name: string; username: string } }>()
  if (!data?.id || !data.username) throw new Error('Xのユーザー情報が不正')
  return data
}

auth.get('/auth/twitter/callback', async (c) => {
  const [state, verifier] = (getCookie(c, STATE_COOKIE) ?? '').split('.')
  deleteCookie(c, STATE_COOKIE, { path: '/' })
  const code = c.req.query('code')
  if (!code || !state || !verifier || c.req.query('state') !== state) return redirectWith(c, '/', 'alert', 'ログインできませんでした。')

  let profile: Awaited<ReturnType<typeof fetchProfile>>
  try {
    profile = await fetchProfile(c.env.X_CLIENT_ID ?? '', c.env.X_CLIENT_SECRET ?? '', code, verifier, redirectUri(c.req.url))
  } catch (error) {
    console.error(error)
    return redirectWith(c, '/', 'alert', 'ログインできませんでした。時間を置いてもう一度お試しください。')
  }
  // uidはOAuth 1.0a時代と同じ値なので、移行した既存ユーザーにそのまま一致する
  const user = await c.env.DB.prepare(
    `INSERT INTO users (provider, uid, screen_name, name, lock_version, created_at, updated_at) VALUES ('twitter', ?1, ?2, ?3, 0, ?4, ?4)
     ON CONFLICT (provider, uid) DO UPDATE SET screen_name = ?2, name = ?3, updated_at = ?4 RETURNING id, is_ban`,
  )
    .bind(profile.id, profile.username, profile.name, nowUtc())
    .first<{ id: number; is_ban: number }>()
  if (!user || user.is_ban) return redirectWith(c, '/', 'alert', 'お使いのアカウントはブロックされています。')
  await createSession(c, user.id)
  return c.redirect('/', 303)
})

// Xのアプリ設定なしで動作確認するためのログイン。デプロイ先のホスト名では動かない
auth.get('/auth/dev', async (c) => {
  if (!c.env.DEV_LOGIN_UID || !['localhost', '127.0.0.1'].includes(new URL(c.req.url).hostname)) return c.notFound()
  const user = await c.env.DB.prepare('SELECT id FROM users WHERE uid = ?').bind(c.env.DEV_LOGIN_UID).first<{ id: number }>()
  if (!user) return redirectWith(c, '/', 'alert', 'DEV_LOGIN_UIDのユーザーがいません。npm run db:seed:local を実行してください。')
  await createSession(c, user.id)
  return c.redirect('/', 303)
})

auth.get('/logout', async (c) => {
  await destroySession(c)
  return c.redirect('/', 303)
})
