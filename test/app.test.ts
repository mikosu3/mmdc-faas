import { strFromU8, unzipSync } from 'fflate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import app from '../src/index.tsx'
import { getCreditHistory } from '../src/lib/credits.ts'
import { decodeSjis } from '../src/lib/sjis.ts'
import { type Client, ORIGIN, all, count, createWanted, emmBytes, env, fixture, guest, login, mpjBytes, uploadForm, xmlBytes } from './helpers.ts'

const creditInput = { name: 'モデル', distribution: 'im9', url: '', description: '', author_names: ['作者1', '作者2'] }
const authorInput = { name: 'ビームマン', disp_name: '', url: '', nico: '', twitter: '', pixiv: '', email: '' }
const flash = (response: Response) => decodeURIComponent(response.headers.get('Set-Cookie') ?? '')

async function upload(user: Client, name: string, files: Record<string, Uint8Array>) {
  const response = await user.post('/videos', uploadForm(name, files))
  expect(response.status).toBe(303)
  return (await all<{ id: number }>('SELECT MAX(id) AS id FROM videos'))[0]!.id
}

describe('アクセス制御', () => {
  it.each(['/authors', '/credits', '/wanteds', '/videos', '/ranks', '/users', '/emms/1', '/videos/1/zip', '/credits/autocomplete_author_name?term=a'])('未ログインでは %s を見られないこと', async (path) => {
    const response = await guest().get(path)
    expect(response.status).toBe(303)
    expect(response.headers.get('Location')).toBe('/')
  })
  it.each(['/', '/home/index', '/infos'])('未ログインでも %s を見られること', async (path) => {
    expect((await guest().get(path)).status).toBe(200)
  })
  it('一般ユーザーは管理画面を使えないこと', async () => {
    const user = await login()
    expect((await user.get('/users')).headers.get('Location')).toBe('/')
    expect((await user.post(`/users/${user.id}`, { uid: 'x', is_admin: '1' })).headers.get('Location')).toBe('/')
    expect((await user.get('/infos/new')).headers.get('Location')).toBe('/')
    expect(await all('SELECT is_admin FROM users')).toEqual([{ is_admin: 0 }])
  })
  it('別オリジンやOriginなしのPOSTを拒否すること', async () => {
    const user = await login()
    expect((await user.post('/authors', authorInput, 'https://evil.example')).status).toBe(403)
    expect((await user.post('/authors', authorInput, null)).status).toBe(403)
    expect(await count('authors')).toBe(0)
  })
  it('BANすると即座にログイン状態が切れること', async () => {
    const admin = await login({ admin: true })
    const user = await login()
    expect((await user.get('/videos')).status).toBe(200)
    await admin.post(`/users/${user.id}/ban`)
    expect((await user.get('/videos')).status).toBe(303)
    await admin.post(`/users/${admin.id}/ban`)
    expect((await admin.get('/users')).status).toBe(200)
  })
  it('ログアウトするとセッションが無効になること', async () => {
    const user = await login()
    await user.get('/logout')
    expect((await user.get('/videos')).status).toBe(303)
  })
  describe('セッションの期限', () => {
    const DAY = 24 * 60 * 60
    const LIFETIME = 14 * DAY
    const now = () => Math.floor(Date.now() / 1000)
    /** 期限までの残り秒数を指定してログインし、画面を1回開く */
    async function visit(remaining: number) {
      const user = await login()
      const expiresAt = now() + remaining
      await all('UPDATE sessions SET expires_at = ? WHERE user_id = ?', expiresAt, user.id)
      const response = await user.get('/videos')
      const [session] = await all<{ expires_at: number }>('SELECT expires_at FROM sessions WHERE user_id = ?', user.id)
      return { response, before: expiresAt, after: session!.expires_at }
    }
    it('前回の延長から1日を過ぎていれば、DBとCookieの期限を14日後に延ばすこと', async () => {
      const start = now()
      const { response, after } = await visit(13 * DAY - 60)
      expect(response.status).toBe(200)
      expect(after).toBeGreaterThanOrEqual(start + LIFETIME)
      expect(after).toBeLessThanOrEqual(now() + LIFETIME)
      expect(response.headers.get('Set-Cookie')).toMatch(/^mmdc_session=token\d+;/)
      expect(response.headers.get('Set-Cookie')).toContain(`Max-Age=${LIFETIME};`)
    })
    it('前回の延長から1日以内なら、期限を書き換えないこと', async () => {
      const { response, before, after } = await visit(13 * DAY + 60)
      expect(response.status).toBe(200)
      expect(after).toBe(before)
      expect(response.headers.get('Set-Cookie')).toBeNull()
    })
    it('期限が切れていれば、延長せず未ログインとして扱うこと', async () => {
      const { response, before, after } = await visit(-1)
      expect(response.status).toBe(303)
      expect(response.headers.get('Location')).toBe('/')
      expect(after).toBe(before)
    })
  })
  it('開発用ログインはlocalhost以外で使えないこと', async () => {
    await all(`INSERT INTO users (provider, uid, screen_name, created_at, updated_at) VALUES ('twitter', 'dev', 'dev', '', '')`)
    expect((await app.request(`${ORIGIN}/auth/dev`, {}, env)).status).toBe(404)
    expect((await app.request('http://localhost:8787/auth/dev', {}, env)).status).toBe(303)
  })
  it('開発用のユーザーがいなければ、登録方法を案内すること', async () => {
    expect(flash(await app.request('http://localhost:8787/auth/dev', {}, env))).toContain('db:seed:local')
    expect(await count('sessions')).toBe(0)
  })
  it('未ログインでログアウトしてもエラーにならないこと', async () => {
    expect((await guest().get('/logout')).headers.get('Location')).toBe('/')
  })
  it('存在しないデータの更新は404になること', async () => {
    const admin = await login({ admin: true })
    for (const path of ['/authors/99', '/credits/99', '/credits/new/99', '/users/99', '/users/99/ban', '/infos/99']) expect((await admin.post(path)).status).toBe(404)
    for (const path of ['/users/99/edit', '/infos/99/edit']) expect((await admin.get(path)).status).toBe(404)
  })
  it('存在しないページは404になること', async () => {
    const user = await login()
    for (const path of ['/nothing', '/home/index.rss', '/home/index.atom', '/infos/99', '/infos/abc']) expect((await guest().get(path)).status).toBe(404)
    for (const path of ['/authors/99/edit', '/credits/99/edit', '/credits/new/99', '/emms/99', '/videos/99/zip']) expect((await user.get(path)).status).toBe(404)
  })
})

describe('通知とエラー', () => {
  afterEach(() => vi.restoreAllMocks())
  const top = (cookie: string) => app.request(`${ORIGIN}/`, { headers: { Cookie: cookie } }, env)

  it('通知を種類に応じた色で、次の画面に1回だけ表示すること', async () => {
    const user = await login()
    const cases = [
      [await user.post('/authors', authorInput), 'alert-success', '作者情報を登録しました。'],
      [await user.post('/videos/destroy_all'), 'alert-danger', '削除する動画情報を選択してください。'],
    ] as const
    for (const [response, color, message] of cases) {
      const next = await top(response.headers.get('Set-Cookie')!.split(';')[0]!)
      const html = await next.text()
      expect(html).toContain(color)
      expect(html).toContain(message)
      expect(next.headers.get('Set-Cookie')).toMatch(/^flash=;.*Max-Age=0/)
    }
  })
  it.each(['broken', '{}', 'null'])('通知のCookieが壊れていても画面を表示すること: %s', async (value) => {
    const response = await top(`flash=${encodeURIComponent(value)}`)
    expect(response.status).toBe(200)
    expect(await response.text()).not.toContain('role="alert"')
  })
  it('DBの障害時は、詳細を見せずに500の画面を表示すること', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(env.DB, 'batch').mockRejectedValue(new Error('D1_ERROR: 内部の情報'))
    const response = await guest().get('/')
    expect(response.status).toBe(500)
    const html = await response.text()
    expect(html).toContain('予期せぬエラーが発生しました。')
    expect(html).not.toContain('内部の情報')
    expect(log).toHaveBeenCalled()
  })
  it('登録時のDBの障害を、重複と取り違えないこと', async () => {
    const user = await login()
    await user.post('/authors', authorInput)
    const [author] = await all('SELECT id FROM authors')
    const wanted = await createWanted()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const [path, body] of [['/authors', authorInput], [`/authors/${author.id}`, authorInput], [`/credits/new/${wanted}`, creditInput]] as const) {
      const batch = vi.spyOn(env.DB, 'batch').mockRejectedValueOnce(new Error('D1_ERROR: timeout'))
      expect((await user.post(path, body)).status).toBe(500)
      batch.mockRestore()
    }
    expect(await count('credits')).toBe(0)
  })
})

describe('CDNのCSS', () => {
  it.each(['/', '/nothing'])('%s: 改ざん検知のハッシュが付き、CSPで許可されていること', async (path) => {
    const response = await guest().get(path)
    const styleSrc = /style-src ([^;]*)/.exec(response.headers.get('Content-Security-Policy')!)![1]!.split(' ')
    const links = [...(await response.text()).matchAll(/<link [^>]*href="(https:[^"]+)"[^>]*>/g)]
    expect(links).toHaveLength(2)
    for (const [tag, href] of links) {
      expect(tag).toMatch(/integrity="sha384-[^"]{64}"/)
      expect(tag).toContain('crossorigin="anonymous"')
      expect(styleSrc.some((source) => href!.startsWith(source))).toBe(true)
    }
  })
})

describe('Xログイン', () => {
  afterEach(() => vi.unstubAllGlobals())
  async function callback(id: string, mutateState = '', failure: { token?: Response; me?: Response } = {}) {
    const start = await app.request(`${ORIGIN}/auth/twitter`, {}, env)
    const url = new URL(start.headers.get('Location')!)
    expect(url.origin + url.pathname).toBe('https://x.com/i/oauth2/authorize')
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/auth/twitter/callback`)
    const cookie = start.headers.get('Set-Cookie')!.split(';')[0]!
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      if (input.endsWith('/token')) {
        if (failure.token) return failure.token
        expect(new Headers(init.headers).get('Authorization')).toBe(`Basic ${btoa('test-client:test-secret')}`)
        return Response.json({ access_token: 'token' })
      }
      return failure.me ?? Response.json({ data: { id, name: '新しい名前', username: 'renamed' } })
    })
    return app.request(`${ORIGIN}/auth/twitter/callback?code=abc&state=${url.searchParams.get('state')}${mutateState}`, { headers: { Cookie: cookie } }, env)
  }
  it('移行済みユーザーをuidで見つけ、名前を更新すること', async () => {
    await all(`INSERT INTO users (id, provider, uid, screen_name, name, is_admin, created_at, updated_at) VALUES (5, 'twitter', '42', 'old', '旧', 1, '', '')`)
    const response = await callback('42')
    expect(response.headers.get('Set-Cookie')).toContain('mmdc_session=')
    expect(await all('SELECT id, screen_name, name, is_admin FROM users')).toEqual([{ id: 5, screen_name: 'renamed', name: '新しい名前', is_admin: 1 }])
    expect(await count('sessions')).toBe(1)
  })
  it('初めてのユーザーを一般ユーザーとして登録すること', async () => {
    await callback('43')
    expect(await all('SELECT uid, is_admin FROM users')).toEqual([{ uid: '43', is_admin: 0 }])
  })
  it.each([
    ['トークンの取得', () => ({ token: new Response('', { status: 400 }) })],
    ['ユーザーの取得', () => ({ me: new Response('', { status: 500 }) })],
    ['ユーザー情報の内容', () => ({ me: Response.json({ errors: [] }) })],
  ])('Xとの通信に失敗したら、ログインさせずに知らせること: %s', async (_, failure) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(flash(await callback('42', '', failure()))).toContain('時間を置いてもう一度')
    expect(log).toHaveBeenCalled()
    log.mockRestore()
    expect(await count('users')).toBe(0)
    expect(await count('sessions')).toBe(0)
  })
  it('ログインを始めた記録がなければ拒否すること', async () => {
    expect(flash(await guest().get('/auth/twitter/callback?code=abc&state=x'))).toContain('ログインできませんでした')
  })
  it('Xの設定がなければ、Xへ移動せずに知らせること', async () => {
    const response = await app.request(`${ORIGIN}/auth/twitter`, {}, { ...env, X_CLIENT_ID: undefined })
    expect(response.headers.get('Location')).toBe('/')
    expect(flash(response)).toContain('ログインの設定が完了していません')
  })
  it('stateが違うときやBAN済みのときはログインさせないこと', async () => {
    await callback('42', 'x')
    expect(await count('users')).toBe(0)
    await all(`INSERT INTO users (provider, uid, screen_name, is_ban, created_at, updated_at) VALUES ('twitter', '42', 'old', 1, '', '')`)
    expect(flash(await callback('42'))).toContain('ブロック')
    expect(await count('sessions')).toBe(0)
  })
})

describe('作者情報', () => {
  it('登録・更新・削除でき、更新情報が残ること', async () => {
    const user = await login()
    expect((await user.post('/authors', authorInput)).headers.get('Location')).toBe('/authors')
    const [author] = await all('SELECT * FROM authors')
    expect(author).toMatchObject({ name: 'ビームマン', disp_name: 'ビームマン', updated_by: user.id })
    await user.post(`/authors/${author.id}`, { ...authorInput, name: 'hoge' })
    expect(await all('SELECT link, item_name, is_create FROM histories ORDER BY id')).toEqual([
      { link: `/authors/${author.id}/edit`, item_name: 'ビームマン', is_create: 1 },
      { link: `/authors/${author.id}/edit`, item_name: 'hoge', is_create: 0 },
    ])
    expect(await (await user.get(`/authors/${author.id}/edit`)).text()).toContain('value="hoge"')
    await user.post(`/authors/${author.id}/delete`)
    expect(await count('authors')).toBe(0)
  })
  it('入力エラーと重複では登録せず、入力値を保って再表示すること', async () => {
    const user = await login()
    await user.post('/authors', { ...authorInput, name: 'abc' })
    const duplicated = await user.post('/authors', { ...authorInput, name: 'ABC', twitter: 'keepme' })
    expect(duplicated.status).toBe(422)
    const html = await duplicated.text()
    expect(html).toContain('名前はすでに存在します')
    expect(html).toContain('value="keepme"')
    expect((await user.post('/authors', { ...authorInput, name: '' })).status).toBe(422)
    expect(await count('authors')).toBe(1)
    expect(await count('histories')).toBe(1)
  })
  it('更新で名前が他の作者と重複するときは更新せず、入力値を保って再表示すること', async () => {
    const user = await login()
    for (const name of ['abc', 'xyz']) await user.post('/authors', { ...authorInput, name })
    const [author] = await all(`SELECT id FROM authors WHERE name = 'xyz'`)
    const duplicated = await user.post(`/authors/${author.id}`, { ...authorInput, name: 'ABC', twitter: 'keepme' })
    expect(duplicated.status).toBe(422)
    const html = await duplicated.text()
    expect(html).toContain('名前はすでに存在します')
    expect(html).toContain('value="ABC"')
    expect(html).toContain('value="keepme"')
    expect(await all('SELECT name FROM authors ORDER BY id')).toEqual([{ name: 'abc' }, { name: 'xyz' }])
    expect(await count('histories')).toBe(2)
  })
  it('更新の入力エラーでは更新しないこと', async () => {
    const user = await login()
    await user.post('/authors', authorInput)
    const [author] = await all('SELECT id FROM authors')
    expect((await user.post(`/authors/${author.id}`, { ...authorInput, name: '' })).status).toBe(422)
    expect(await all('SELECT name FROM authors')).toEqual([{ name: 'ビームマン' }])
  })
  it('登録画面を表示し、一覧には登録した連絡先のリンクだけを出すこと', async () => {
    const user = await login()
    expect(await (await user.get('/authors/new')).text()).toContain('<form method="post" action="/authors">')
    const links = ['https://www.nicovideo.jp/user/12', 'https://x.com/beam', 'https://www.pixiv.net/users/34', 'https://example.com/me', 'mailto:beam%40example.com']
    const shown = async () => {
      const html = await (await user.get('/authors')).text()
      return links.filter((link) => html.includes(`href="${link}"`))
    }
    await user.post('/authors', authorInput)
    expect(await shown()).toEqual([])
    await user.post('/authors', { ...authorInput, name: '連絡先あり', nico: '12', twitter: 'beam', pixiv: '34', url: 'https://example.com/me', email: 'beam@example.com' })
    expect(await shown()).toEqual(links)
  })
  it('ページが多いときは、離れたページを省略すること', async () => {
    const user = await login()
    await all(`INSERT INTO authors (name, disp_name, updated_by, created_at, updated_at) SELECT value, value, 1, '', '' FROM json_each(?)`, JSON.stringify(Array.from({ length: 331 }, (_, i) => `author${i}`)))
    const labels = async (page: number) => [...(await (await user.get(`/authors?page=${page}`)).text()).matchAll(/<li class="page-item[^>]*><[^>]*>([^<]*)</g)].map((match) => match[1]).join(' ')
    expect(await labels(1)).toBe('1 2 3 4 5 ... › »')
    expect(await labels(6)).toBe('« ‹ ... 2 3 4 5 6 7 8 9 10 ... › »')
    expect(await labels(12)).toBe('« ‹ ... 8 9 10 11 12')
  })
  it('使用中の作者は削除できないこと', async () => {
    const user = await login()
    await user.post(`/credits/new/${await createWanted()}`, creditInput)
    const [author] = await all('SELECT id FROM authors')
    expect(flash(await user.post(`/authors/${author.id}/delete`))).toContain('削除できません')
    expect(await count('authors')).toBe(2)
  })
  it('検索・並べ替え・ページ送りができること', async () => {
    const user = await login()
    await all(
      `INSERT INTO authors (name, disp_name, updated_by, created_at, updated_at) SELECT value, value, 1, '', '' FROM json_each(?)`,
      JSON.stringify([...Array.from({ length: 65 }, (_, i) => `author${String(i).padStart(3, '0')}`), 'とても長い日本語の作者名でも検索できることを確認する']),
    )
    const query = (q: Record<string, string>) => user.get(`/authors?${new URLSearchParams(q)}`).then((r) => r.text())
    expect(await query({})).toContain('1〜30件 / 66件')
    expect(await query({ page: '3' })).toContain('61〜66件 / 66件')
    expect(await query({ 'q[name_cont]': 'AUTHOR00' })).toContain('1〜10件 / 10件')
    expect(await query({ 'q[name_cont]': 'とても長い日本語の作者名でも検索できることを確認する' })).toContain('1〜1件 / 1件')
    expect(await query({ 'q[name_cont]': '%' })).toContain('0件')
    const desc = await query({ 'q[s]': 'name desc', 'q[name_cont]': 'author' })
    expect(desc.indexOf('author064')).toBeLessThan(desc.indexOf('author063'))
    expect(await query({ 'q[s]': 'id; DROP TABLE authors', page: '-1' })).toContain('1〜30件')
  })
})

describe('クレジット情報', () => {
  it('登録すると作者・履歴・貢献度が記録され、Wantedから消えること', async () => {
    const user = await login()
    await user.post('/authors', { ...authorInput, name: '作者1' })
    const wanted = await createWanted()
    expect((await user.post(`/credits/new/${wanted}`, creditInput)).headers.get('Location')).toBe('/wanteds')
    const [credit] = await all('SELECT * FROM credits')
    expect(credit).toMatchObject({ wanted_id: wanted, name: 'モデル', updated_by: user.id })
    expect(await all('SELECT a.name FROM authors_credits ac JOIN authors a ON a.id = ac.author_id ORDER BY ac.id')).toEqual([{ name: '作者1' }, { name: '作者2' }])
    expect(await count('authors_credit_logs')).toBe(2)
    const [added] = await all(`SELECT id FROM authors WHERE name = '作者2'`)
    expect(await all('SELECT link, item FROM histories ORDER BY id')).toEqual([
      { link: expect.stringMatching(/^\/authors\/\d+\/edit$/), item: '作者' },
      { link: `/authors/${added.id}/edit`, item: '作者' },
      { link: `/credits/${credit.id}/edit`, item: 'クレジット' },
    ])
    expect(await (await user.get('/wanteds')).text()).not.toContain(`/credits/new/${wanted}"`)
    expect(await (await user.get('/ranks')).text()).toContain('1pt')
    const list = await (await user.get(`/credits?${new URLSearchParams({ 'q[authors_name_cont]': '作者2' })}`)).text()
    expect(list).toContain('https://seiga.nicovideo.jp/seiga/im9')
    expect(await (await user.get(`/credits/${credit.id}/edit`)).text()).toContain('https://ext.seiga.nicovideo.jp/thumb/im9')
  })
  it('作者だけの変更では更新者・履歴・貢献度を動かさないこと', async () => {
    const [first, second] = [await login(), await login()]
    await first.post(`/credits/new/${await createWanted()}`, creditInput)
    const [{ id }] = (await all('SELECT id FROM credits')) as [{ id: number }]
    await second.post(`/credits/${id}`, { ...creditInput, author_names: '作者2' })
    expect(await all('SELECT updated_by FROM credits')).toEqual([{ updated_by: first.id }])
    expect(await count('authors_credits')).toBe(1)
    expect(await count('credit_logs')).toBe(1)
    await second.post(`/credits/${id}`, { ...creditInput, name: '改名' })
    expect(await all('SELECT name, updated_by FROM credits')).toEqual([{ name: '改名', updated_by: second.id }])
    expect(await count('credit_logs')).toBe(2)
  })
  it('変更履歴に、誰が何を変えたかを新しい順に表示すること', async () => {
    const [first, second] = [await login(), await login()]
    await first.post(`/credits/new/${await createWanted()}`, creditInput)
    const [{ id }] = (await all('SELECT id FROM credits')) as [{ id: number }]
    await second.post(`/credits/${id}`, { ...creditInput, author_names: '作者2', name: '<b>改名' })
    await first.post(`/credits/${id}`, { ...creditInput, author_names: '作者2', name: '<b>改名', description: '備考' })
    expect(await getCreditHistory(env.DB, id)).toMatchObject([
      { changes: [] },
      { changes: [{ label: '名前', before: 'モデル', after: '<b>改名' }, { label: '作者名', before: '作者1、作者2', after: '作者2' }] },
      { changes: [{ label: '名前', before: null, after: 'モデル' }, { label: '作者名', after: '作者1、作者2' }, { label: '配布先ID', after: 'im9' }] },
    ])
    const html = await (await second.get(`/credits/${id}/history`)).text()
    expect(html).toContain('<del>モデル</del>')
    expect(html).toContain('<ins>&lt;b&gt;改名</ins>')
    expect(html).toContain('@user')
    expect((await guest().get(`/credits/${id}/history`)).status).toBe(303)
    expect((await second.get('/credits/999999/history')).status).toBe(404)
  })
  it('登録済みのWantedへの二重登録を防ぐこと', async () => {
    const user = await login()
    const wanted = await createWanted()
    await user.post(`/credits/new/${wanted}`, creditInput)
    expect(flash(await user.post(`/credits/new/${wanted}`, { ...creditInput, name: '別' }))).toContain('登録済み')
    expect(await all('SELECT name FROM credits')).toEqual([{ name: 'モデル' }])
  })
  it('入力中に他の人が先に登録したら、後の登録を何も残さず取り消すこと', async () => {
    const [first, second] = [await login(), await login()]
    const wanted = await createWanted()
    // 登録済みかの確認と書き込みの間に、他の人の登録を割り込ませる
    const batch = env.DB.batch.bind(env.DB)
    const spy = vi.spyOn(env.DB, 'batch').mockImplementationOnce(async (statements) => {
      expect((await first.post(`/credits/new/${wanted}`, creditInput)).headers.get('Location')).toBe('/wanteds')
      return batch(statements) as never
    })
    const response = await second.post(`/credits/new/${wanted}`, { ...creditInput, name: '別', author_names: '作者3' }).finally(() => spy.mockRestore())
    expect(response.headers.get('Location')).toBe('/credits')
    expect(flash(response)).toContain('登録済み')
    expect(await all('SELECT name, updated_by FROM credits')).toEqual([{ name: 'モデル', updated_by: first.id }])
    expect(await all('SELECT name FROM authors ORDER BY id')).toEqual([{ name: '作者1' }, { name: '作者2' }])
    expect(await count('credit_logs')).toBe(1)
    expect(await count('histories')).toBe(3)
  })
  it('入力エラーなら作者も登録しないこと', async () => {
    const user = await login()
    expect((await user.post(`/credits/new/${await createWanted()}`, { ...creditInput, distribution: 'x' })).status).toBe(422)
    expect(await count('authors')).toBe(0)
  })
  it('HTMLをエスケープすること', async () => {
    const user = await login()
    await user.post(`/credits/new/${await createWanted('<img src=x>.pmx')}`, { ...creditInput, name: '<script>alert(1)</script>' })
    for (const path of ['/credits', '/']) expect(await (await user.get(path)).text()).not.toMatch(/<script>alert|<img src=x>/)
  })
  it('登録画面を表示し、登録済みなら編集画面へ送ること', async () => {
    const user = await login()
    const wanted = await createWanted()
    expect(await (await user.get(`/credits/new/${wanted}`)).text()).toContain(`action="/credits/new/${wanted}"`)
    await user.post(`/credits/new/${wanted}`, creditInput)
    const [credit] = await all('SELECT id FROM credits')
    expect((await user.get(`/credits/new/${wanted}`)).headers.get('Location')).toBe(`/credits/${credit.id}/edit`)
  })
  it.each([
    ['sm1', 'https://www.nicovideo.jp/watch/sm1', 'https://ext.nicovideo.jp/thumb/sm1'],
    ['nm2', 'https://www.nicovideo.jp/watch/nm2', 'https://ext.nicovideo.jp/thumb/nm2'],
    ['td3', 'https://3d.nicovideo.jp/works/td3', 'https://3d.nicovideo.jp/externals/widget?id=td3'],
  ])('配布先ID %s の種類に合うリンクと埋め込みを表示すること', async (distribution, link, thumbnail) => {
    const user = await login()
    await user.post(`/credits/new/${await createWanted()}`, { ...creditInput, distribution })
    const [credit] = await all('SELECT id FROM credits')
    expect(await (await user.get('/credits')).text()).toContain(`href="${link}"`)
    expect(await (await user.get(`/credits/${credit.id}/edit`)).text()).toContain(`src="${thumbnail}"`)
  })
  it('空欄がNULLで、配布先IDの形式も違う古いデータを扱えること', async () => {
    const user = await login()
    const [{ id }] = (await all(
      `INSERT INTO credits (wanted_id, name, distribution, updated_by, created_at, updated_at) VALUES (?, '古い', 'old1', ?, '2018-01-01 00:00:00', '2018-01-01 00:00:00') RETURNING id`,
      await createWanted(),
      user.id,
    )) as [{ id: number }]
    expect(await (await user.get('/credits')).text()).toContain('<td>old1</td>')
    const html = await (await user.get(`/credits/${id}/edit`)).text()
    expect(html).toContain('value="old1"')
    expect(html).not.toContain('<iframe')
    expect(html).not.toContain('null')
    expect(await (await user.get(`/credits/${id}/history`)).text()).toContain('変更履歴はありません。')
    // NULLと空欄は同じとみなし、作者だけの変更として扱う
    await all(`UPDATE credits SET distribution = 'sm1'`)
    expect((await user.post(`/credits/${id}`, { ...creditInput, name: '古い', distribution: 'sm1' })).status).toBe(303)
    expect(await count('credit_logs')).toBe(0)
  })
  it('変更履歴に、消した項目と削除された作者を表示すること', async () => {
    const user = await login()
    await user.post(`/credits/new/${await createWanted()}`, { ...creditInput, url: 'https://example.com/' })
    const [{ id }] = (await all('SELECT id FROM credits')) as [{ id: number }]
    await user.post(`/credits/${id}`, { ...creditInput, author_names: '作者2' })
    const [author] = await all(`SELECT id FROM authors WHERE name = '作者1'`)
    await user.post(`/authors/${author.id}/delete`)
    const html = await (await user.get(`/credits/${id}/history`)).text()
    expect(html).toContain('<del>https://example.com/</del></td><td class="">(なし)</td>')
    expect(html).toContain('<del>(削除された作者)、作者2</del>')
  })
  it('検索語が空なら、作者名の候補を返さないこと', async () => {
    const user = await login()
    await user.post('/authors', authorInput)
    for (const query of ['', '?term=', '?term=%20']) expect(await (await user.get(`/credits/autocomplete_author_name${query}`)).json()).toEqual([])
  })
  it('作者名の候補を返すこと', async () => {
    const user = await login()
    await user.post('/authors', authorInput)
    expect(await (await user.get(`/credits/autocomplete_author_name?term=${encodeURIComponent('ムマ')}`)).json()).toEqual(['ビームマン'])
  })
})

describe('動画情報', () => {
  it('アップロードすると解析結果が集計・表示されること', async () => {
    const user = await login()
    const video = await upload(user, '動画', { '1.emm': emmBytes('m\\a.pmx', 'm\\b.pmx'), '2.emm': emmBytes('m\\a.pmx') })
    const html = await (await user.get('/videos')).text()
    expect(html).toContain('<td class="text-end">2</td><td class="text-end">0</td><td class="text-end">0</td><td class="text-end">2</td>')
    expect(await (await user.get(`/emms/video/${video}`)).text()).toContain('2.emm')
    const [emm] = await all('SELECT * FROM emms ORDER BY id')
    expect(emm).toMatchObject({ video_id: video, original_name: '1.emm' })
    expect(await (await user.get(`/emms/${emm.id}`)).text()).toContain('b.pmx')
  })
  it('登録画面に、選べる形式と上限を渡すこと', async () => {
    const html = await (await (await login()).get('/videos/new')).text()
    expect(html).toContain('accept=".emm,.xml,.mpj"')
    expect(html).toContain('data-max-files="20" data-max-bytes="31457280"')
  })
  it('モデルなどを1つも使っていないファイルは、0件と表示すること', async () => {
    const user = await login()
    const video = await upload(user, '空', { 'a.emm': emmBytes() })
    const zeros = '<td class="text-end">0</td>'.repeat(4)
    for (const path of ['/videos', `/emms/video/${video}`]) expect(await (await user.get(path)).text()).toContain(zeros)
  })
  it('個数か合計サイズの上限を超えたら登録しないこと', async () => {
    const user = await login()
    const many = await user.post('/videos', uploadForm('個数', Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`${i}.emm`, emmBytes('m\\a.pmx')]))))
    expect(many.status).toBe(422)
    expect(await many.text()).toContain('ファイルは20個までにしてください。')
    const large = await user.post('/videos', uploadForm('容量', { 'a.emm': new Uint8Array(30 * 1024 * 1024) }))
    expect(large.status).toBe(413)
    expect(await large.text()).toContain('ファイルが大きすぎます')
    expect(await count('videos')).toBe(0)
  })
  it('3人目が同じファイルを使った時点でWantedになること', async () => {
    const users = [await login(), await login(), await login(), await login()]
    await upload(users[0]!, '1', { 'a.emm': emmBytes('m\\a.pmx') })
    await upload(users[0]!, '1-2', { 'a.emm': emmBytes('m\\a.pmx') })
    await upload(users[1]!, '2', { 'a.emm': emmBytes('M\\A.pmx') })
    expect(await count('wanteds')).toBe(0)
    await upload(users[2]!, '3', { 'a.emm': emmBytes('m\\a.pmx', 'm\\only.pmx') })
    await upload(users[3]!, '4', { 'a.emm': emmBytes('m\\a.pmx') })
    const wanteds = await all('SELECT id, file_name FROM wanteds')
    expect(wanteds).toHaveLength(1)
    expect(await all('SELECT link, item, item_name FROM histories')).toEqual([{ link: `/credits/new/${wanteds[0].id}`, item: 'Wanted', item_name: 'a.pmx' }])
  })
  it('1つでも読めないファイルがあれば何も登録しないこと', async () => {
    const user = await login()
    const response = await user.post('/videos', uploadForm('動画', { 'ok.emm': emmBytes('m\\a.pmx'), 'bad.mpj': new Uint8Array([1, 2, 3]) }))
    expect(response.status).toBe(422)
    expect(await response.text()).toContain('bad.mpj')
    expect((await user.post('/videos', uploadForm('動画', {}))).status).toBe(422)
    expect((await user.post('/videos', uploadForm('', { 'ok.emm': emmBytes('m\\a.pmx') }))).status).toBe(422)
    expect(await count('videos')).toBe(0)
    expect(await count('mmd_objects')).toBe(0)
  })
  it('D1のバインド数上限を超える件数でも登録できること', async () => {
    const user = await login()
    await upload(user, '大量', { 'a.emm': emmBytes(...Array.from({ length: 2500 }, (_, i) => `m\\${i}.pmx`)) })
    expect(await count('mmd_objects')).toBe(2500)
  })
  it('zipの内容が旧形式どおりであること', async () => {
    const user = await login()
    await all(`INSERT INTO musts (video, name, author_name, category, created_at, updated_at) VALUES ('sm1', 'MMD', '樋口優', 'mmd', '', ''), ('sm2', 'MMDC', 'みこす', 'all', '', ''), ('sm3', 'MMM', 'mogg', 'mmm', '', '')`)
    await user.post(`/credits/new/${await createWanted('a.pmx', 'm')}`, { ...creditInput, name: 'モデル,A', author_names: ['乙', '甲'] })
    const video = await upload(user, "動画'1", { '1.emm': emmBytes('m\\a.pmx', 'm\\z.x'), '2.emm': emmBytes('m\\a.pmx') })
    const response = await user.get(`/videos/${video}/zip`)
    expect(response.headers.get('Content-Disposition')).toContain("filename*=UTF-8''%E5%8B%95%E7%94%BB%271_")
    const zip = unzipSync(new Uint8Array(await response.arrayBuffer()))
    expect(decodeSjis(zip['credit.csv']!)).toBe(
      '名前,作者,配布先,拡張子,ステータス\nMMD,樋口優,sm1,,○\nMMDC,みこす,sm2,,○\n"モデル,A",乙/甲,im9,pmx,○\nz.x,,,x,×\n',
    )
    expect(strFromU8(zip['tree.txt']!)).toBe('sm1 sm2 im9')
  })
  describe('アップローダーの必須クレジット', () => {
    const BOWLROLL = 'BowlRoll,BowlRoll,im4855495,,○'
    async function downloadZip(user: Client, files: Record<string, Uint8Array>) {
      const video = await upload(user, '動画', files)
      const zip = unzipSync(new Uint8Array(await (await user.get(`/videos/${video}/zip`)).arrayBuffer()))
      return { lines: decodeSjis(zip['credit.csv']!).trimEnd().split('\n'), tree: strFromU8(zip['tree.txt']!) }
    }
    /** 指定したURLのクレジットが付いたm/a.pmxを使う動画の、credit.csvの行とtree.txt */
    async function download(url: string, files: Record<string, Uint8Array> = { 'a.emm': emmBytes('m\\a.pmx') }) {
      const user = await login()
      expect((await user.post(`/credits/new/${await createWanted('a.pmx', 'm')}`, { ...creditInput, url })).status).toBe(303)
      return downloadZip(user, files)
    }
    it.each(['https://bowlroll.net/file/1', 'http://www.BowlRoll.net/file/1'])('URLにbowlroll.netが含まれるとき、BowlRollを1行だけ追加すること: %s', async (url) => {
      const { lines, tree } = await download(url)
      expect(lines.filter((line) => line === BOWLROLL)).toHaveLength(1)
      expect(tree).toBe('im4855495 im9')
    })
    it('ほかの必須クレジットの後に、emmでもmpjでも追加すること', async () => {
      await all(`INSERT INTO musts (id, video, name, author_name, category, created_at, updated_at) VALUES (2000, 'sm2', 'MMDC', 'みこす', 'all', '', '')`)
      const { lines } = await download('https://bowlroll.net/file/1', { 'a.emm': emmBytes('m\\a.pmx'), 'a.mpj': mpjBytes('m\\a.pmx') })
      expect(lines.slice(1)).toEqual(['MMDC,みこす,sm2,,○', BOWLROLL, 'モデル,作者1/作者2,im9,pmx,○'])
    })
    it.each(['', 'https://example.com/file/1'])('URLにbowlroll.netが含まれないとき、追加しないこと: 「%s」', async (url) => {
      const { lines, tree } = await download(url)
      expect(lines).toHaveLength(2)
      expect(tree).toBe('im9')
    })
    it('備考にだけbowlroll.netが含まれるとき、追加しないこと', async () => {
      const user = await login()
      await user.post(`/credits/new/${await createWanted('a.pmx', 'm')}`, { ...creditInput, description: 'https://bowlroll.net/file/1' })
      const { lines } = await downloadZip(user, { 'a.emm': emmBytes('m\\a.pmx') })
      expect(lines).not.toContain(BOWLROLL)
    })
    it('含まれるクレジットと含まれないクレジットが混ざっているとき、1行だけ追加すること', async () => {
      const user = await login()
      const urls = { 'a.pmx': 'https://bowlroll.net/file/1', 'b.pmx': 'https://bowlroll.net/file/2', 'c.pmx': 'https://example.com/', 'd.pmx': '' }
      for (const [name, url] of Object.entries(urls)) await user.post(`/credits/new/${await createWanted(name, 'm')}`, { ...creditInput, name, url })
      const { lines } = await downloadZip(user, { 'a.emm': emmBytes(...Object.keys(urls).map((name) => `m\\${name}`)) })
      expect(lines.filter((line) => line === BOWLROLL)).toHaveLength(1)
      expect(lines).toHaveLength(6)
    })
    it('BowlRollのクレジットがあっても、その動画で使っていなければ追加しないこと', async () => {
      const { lines } = await download('https://bowlroll.net/file/1', { 'a.emm': emmBytes('m\\other.pmx') })
      expect(lines.slice(1)).toEqual(['other.pmx,,,pmx,×'])
    })
    it('ほかのアップローダーも、mustsに行を足すだけで追加できること', async () => {
      await all(`INSERT INTO musts (video, name, author_name, category, url_keyword, created_at, updated_at) VALUES ('im1', '別サイト', '運営', 'uploader', 'example.com', '', '')`)
      const { lines } = await download('https://example.com/file/1')
      expect(lines.slice(1)).toEqual(['別サイト,運営,im1,,○', 'モデル,作者1/作者2,im9,pmx,○'])
    })
  })
  it('各形式のファイルをまとめて登録し、CSVに出力できること', async () => {
    const user = await login()
    const names = ['sample.emm', 'single.xml', 'single.mpj', 'multi.xml', 'multi.mpj']
    const video = await upload(user, '実物相当', Object.fromEntries(names.map((name) => [name, fixture(name)])))
    expect(await all('SELECT e.original_name, COUNT(*) AS n FROM emms e JOIN mmd_objects m ON m.emm_id = e.id GROUP BY e.id ORDER BY e.id')).toEqual([
      { original_name: 'sample.emm', n: 6 },
      { original_name: 'single.xml', n: 3 },
      { original_name: 'single.mpj', n: 3 },
      { original_name: 'multi.xml', n: 3 },
      { original_name: 'multi.mpj', n: 3 },
    ])
    const zip = unzipSync(new Uint8Array(await (await user.get(`/videos/${video}/zip`)).arrayBuffer()))
    const lines = decodeSjis(zip['credit.csv']!).trimEnd().split('\n')
    // 見出し + 12件(同名のxmlとmpjは同じ内容なので1回だけ)
    expect(lines).toHaveLength(13)
    expect(lines).toContain('ﾛﾎﾞ(軽量版).pmd,,,pmd,×')
  })
  it('他人の動画は閲覧も削除もできないこと', async () => {
    const [owner, other] = [await login(), await login()]
    const video = await upload(owner, '動画', { 'a.emm': emmBytes('m\\a.pmx') })
    const [emm] = await all('SELECT id FROM emms')
    for (const path of [`/videos/${video}/zip`, `/emms/${emm.id}`, `/emms/video/${video}`]) expect((await other.get(path)).status).toBe(404)
    await other.post('/videos/destroy_all', { ids: String(video) })
    expect(await all('SELECT is_show FROM videos')).toEqual([{ is_show: 1 }])
    await owner.post('/videos/destroy_all', { ids: String(video) })
    expect(await all('SELECT is_show FROM videos')).toEqual([{ is_show: 0 }])
    expect((await owner.get(`/videos/${video}/zip`)).status).toBe(404)
  })
  it('emmは自分のものでも個別に削除できないこと', async () => {
    const user = await login()
    await upload(user, '動画', { 'a.emm': emmBytes('m\\a.pmx') })
    const [emm] = await all('SELECT id FROM emms')
    expect((await user.post(`/emms/${emm.id}/delete`)).status).toBe(404)
    expect(await count('emms')).toBe(1)
    expect(await count('mmd_objects')).toBe(1)
  })
})

/** 動画の先頭のファイルについて、画面に出る状態をファイル名ごとに返す */
async function statuses(user: Client, video: number): Promise<Record<string, string>> {
  const [emm] = await all('SELECT id FROM emms WHERE video_id = ? ORDER BY id', video)
  const html = await (await user.get(`/emms/${emm.id}`)).text()
  const rows = html.matchAll(/<tr><td><span class="badge [^"]*">([^<]+)<\/span><\/td><td>[^<]*<\/td><td>(?:<a [^>]*>)?([^<]+)/g)
  return Object.fromEntries([...rows].map((row) => [row[2], row[1]]))
}

/** Wanted一覧の表に載っているID。更新情報の欄にもリンクが残るため、表の中だけを見る */
async function listedWanteds(user: Client): Promise<number[]> {
  const response = await user.get('/wanteds')
  expect(response.status).toBe(200)
  return [...(await response.text()).matchAll(/<td><a href="\/credits\/new\/(\d+)">/g)].map((match) => Number(match[1]))
}

type Sample = { name: string; objects: [full_path: string, folder_name: string, file_name: string, extension: string][] }
const MMM_SAMPLES: [string, Sample['objects']][] = [
  [
    'single',
    [
      ['D:/mmd/UserFile/MME/TestBloom_v0_5/TestBloom.x', 'TestBloom_v0_5', 'TestBloom.x', 'x'],
      ['D:/mmd/UserFile/Model/架空の車&バス/赤い車(ナンバー付き).pmx', '架空の車&バス', '赤い車(ナンバー付き).pmx', 'pmx'],
      ['D:/mmd/UserFile/MME/TestToon/設定例/標準/標準.fx', '標準', '標準.fx', 'fx'],
    ],
  ],
  [
    'multi',
    [
      ['D:/mmd/UserFile/Model/架空モデルＢ/モデルＢ_私服.pmx', '架空モデルＢ', 'モデルＢ_私服.pmx', 'pmx'],
      ['D:/mmd/UserFile/Model/架空モデルＢ/モデルＢ_制服.pmx', '架空モデルＢ', 'モデルＢ_制服.pmx', 'pmx'],
      ['D:/mmd/UserFile/BackGround/架空の建物ver0.94/本殿/01_天井.x', '本殿', '01_天井.x', 'x'],
    ],
  ],
]
const mmmSamples = (ext: string): Sample[] => MMM_SAMPLES.map(([name, objects]) => ({ name: `${name}.${ext}`, objects }))

/** 対応している形式ごとの、ファイルの作り方とtest/fixturesのファイル */
const FORMATS: { ext: string; bytes: (...paths: string[]) => Uint8Array; samples: Sample[] }[] = [
  {
    ext: 'emm',
    bytes: emmBytes,
    samples: [
      {
        name: 'sample.emm',
        objects: [
          ['UserFile/Model/架空モデルＡ_v1.0/表示ソフト.pmx', '架空モデルＡ_v1.0', '表示ソフト.pmx', 'pmx'],
          ['UserFile/BackGround/テスト背景/教室#1.x', 'テスト背景', '教室#1.x', 'x'],
          ['UserFile/Model/ﾃｽﾄ・ﾛﾎﾞ ver1.2【配布用】/ﾛﾎﾞ(軽量版).pmd', 'ﾃｽﾄ・ﾛﾎﾞ ver1.2【配布用】', 'ﾛﾎﾞ(軽量版).pmd', 'pmd'],
          ['UserFile/MME/TestGlow_v1/TestGlow.x', 'TestGlow_v1', 'TestGlow.x', 'x'],
          ['UserFile/MME/TestToon/toon.fx', 'TestToon', 'toon.fx', 'fx'],
          ['UserFile/MME/TestToon/Shadow.fx', 'TestToon', 'Shadow.fx', 'fx'],
        ],
      },
    ],
  },
  { ext: 'xml', bytes: xmlBytes, samples: mmmSamples('xml') },
  { ext: 'mpj', bytes: mpjBytes, samples: mmmSamples('mpj') },
]

describe.each(FORMATS)('$ext のアップロードからWanted、クレジットまで', ({ ext, bytes, samples }) => {
  const file = (...paths: string[]) => ({ [`a.${ext}`]: bytes(...paths) })
  const sample = () => ({ [samples[0]!.name]: fixture(samples[0]!.name) })
  const model = () => file('m\\a.pmx')
  const wantedKeys = () => all('SELECT folder_name, file_name, extension FROM wanteds ORDER BY id')

  /** 3人がm/a.pmxを使い、Wantedになった状態を作る */
  async function reachWanted() {
    const users = [await login(), await login(), await login()] as const
    const videos: number[] = []
    for (const user of users) videos.push(await upload(user, '動画', model()))
    const [wanted] = await all<{ id: number }>('SELECT id FROM wanteds')
    expect(wanted).toBeDefined()
    return { users, videos, wanted: wanted!.id }
  }

  it.each(samples)('$name: 動画・ファイル名・使用ファイルがDBに正しく登録されること', async ({ name, objects }) => {
    const user = await login()
    const video = await upload(user, 'テスト動画', { [name]: fixture(name) })
    expect(await all('SELECT id, name, user_id, is_show FROM videos')).toEqual([{ id: video, name: 'テスト動画', user_id: user.id, is_show: 1 }])
    const emms = await all('SELECT id, video_id, original_name FROM emms')
    expect(emms).toEqual([{ id: expect.any(Number), video_id: video, original_name: name }])
    expect(await all('SELECT emm_id, full_path, folder_name, file_name, extension FROM mmd_objects ORDER BY id')).toEqual(
      objects.map(([full_path, folder_name, file_name, extension]) => ({ emm_id: emms[0].id, full_path, folder_name, file_name, extension })),
    )
  })

  it('同じファイルを使うユーザーが他にいなければWantedに登録されないこと', async () => {
    const user = await login()
    const video = await upload(user, '動画', sample())
    // 同じ人が何度アップロードしても1人と数える
    await upload(user, '動画2', sample())
    await upload(user, '動画3', sample())
    expect(await count('wanteds')).toBe(0)
    expect(await count('histories')).toBe(0)
    expect(new Set(Object.values(await statuses(user, video)))).toEqual(new Set(['未解決']))
  })

  it('ファイル名とフォルダ名の片方だけが同じ場合は、3人いてもWantedに登録されないこと', async () => {
    for (const path of ['m1\\a.pmx', 'm2\\a.pmx', 'm3\\a.pmx']) await upload(await login(), '動画', file(path))
    for (const path of ['n\\1.pmx', 'n\\2.pmx', 'n\\3.pmx']) await upload(await login(), '動画', file(path))
    expect(await count('wanteds')).toBe(0)
  })

  it('すでに2人が使っているファイルを3人目がアップロードすると、そのファイルだけWantedに登録されること', async () => {
    await upload(await login(), '動画', model())
    await upload(await login(), '動画', model())
    const third = await login()
    const video = await upload(third, '動画', file('m\\a.pmx', 'm\\only.pmx'))
    expect(await wantedKeys()).toEqual([{ folder_name: 'm', file_name: 'a.pmx', extension: 'pmx' }])
    expect(await statuses(third, video)).toEqual({ 'a.pmx': 'Wanted', 'only.pmx': '未解決' })
    const [wanted] = await all('SELECT id FROM wanteds')
    expect(await listedWanteds(third)).toEqual([wanted.id])
  })

  it('アップロード時は2人でも、後から3人目がアップロードすると自分の動画もWantedに変わること', async () => {
    await upload(await login(), '動画', model())
    const me = await login()
    const video = await upload(me, '自分の動画', model())
    expect(await count('wanteds')).toBe(0)
    expect(await statuses(me, video)).toEqual({ 'a.pmx': '未解決' })
    await upload(await login(), '動画', model())
    expect(await count('wanteds')).toBe(1)
    expect(await statuses(me, video)).toEqual({ 'a.pmx': 'Wanted' })
  })

  it('全員が動画情報を削除しても、Wantedは消えないこと', async () => {
    const { users, videos, wanted } = await reachWanted()
    for (const [i, user] of users.entries()) await user.post('/videos/destroy_all', { ids: String(videos[i]) })
    // 削除そのものが成功していること
    expect(await all('SELECT is_show FROM videos ORDER BY id')).toEqual([{ is_show: 0 }, { is_show: 0 }, { is_show: 0 }])

    expect(await all('SELECT id FROM wanteds')).toEqual([{ id: wanted }])
    const other = await login()
    expect(await listedWanteds(other)).toEqual([wanted])
    // 削除後に新しく使った人にもWantedと表示され、二重には登録されない
    expect(await statuses(other, await upload(other, '動画', model()))).toEqual({ 'a.pmx': 'Wanted' })
    expect(await all('SELECT id FROM wanteds')).toEqual([{ id: wanted }])
  })

  it('誰かがWantedの情報を埋めるとクレジットになり、使っている全員の動画が解決になること', async () => {
    const { users, videos, wanted } = await reachWanted()
    const informant = await login()
    expect((await informant.post(`/credits/new/${wanted}`, creditInput)).headers.get('Location')).toBe('/wanteds')
    expect(await all('SELECT wanted_id, name, distribution, updated_by FROM credits')).toEqual([
      { wanted_id: wanted, name: 'モデル', distribution: 'im9', updated_by: informant.id },
    ])
    for (const [i, user] of users.entries()) expect(await statuses(user, videos[i]!)).toEqual({ 'a.pmx': '解決' })
    expect(await listedWanteds(informant)).toEqual([])
    expect(await (await informant.get('/credits')).text()).toContain('a.pmx')
  })

  it('クレジットになったものは、Wantedに戻らないこと', async () => {
    const { users, videos, wanted } = await reachWanted()
    await users[0].post(`/credits/new/${wanted}`, creditInput)
    const [credit] = await all<{ id: number }>('SELECT id FROM credits')
    const expectCredit = async () => {
      expect(await all('SELECT id, wanted_id FROM credits')).toEqual([{ id: credit!.id, wanted_id: wanted }])
      expect(await all('SELECT id FROM wanteds')).toEqual([{ id: wanted }])
      expect(await listedWanteds(users[0])).toEqual([])
    }
    // クレジットを消す操作はなく、登録画面を開いても編集画面へ移る
    const admin = await login({ admin: true })
    expect((await admin.post(`/credits/${credit!.id}/delete`)).status).toBe(404)
    expect((await users[1].get(`/credits/new/${wanted}`)).headers.get('Location')).toBe(`/credits/${credit!.id}/edit`)
    await expectCredit()
    // 内容を空にする更新は受け付けない
    expect((await users[1].post(`/credits/${credit!.id}`, { ...creditInput, name: '', distribution: '', author_names: '' })).status).toBe(422)
    await users[1].post(`/credits/${credit!.id}`, { ...creditInput, name: '改名' })
    await expectCredit()
    // 使っていた全員が動画情報を削除しても残る
    for (const [i, user] of users.entries()) await user.post('/videos/destroy_all', { ids: String(videos[i]) })
    await expectCredit()
    // さらに3人が使っても、Wantedではなく解決になる
    for (const user of [await login(), await login(), await login()]) {
      expect(await statuses(user, await upload(user, '動画', model()))).toEqual({ 'a.pmx': '解決' })
    }
    await expectCredit()
  })
})

it('emm・xml・mpjと形式が違っても、同じファイルを使う人が3人になればWantedに登録されること', async () => {
  const uploads: [Client, number][] = []
  for (const { ext, bytes } of FORMATS) {
    expect(await count('wanteds')).toBe(0)
    const user = await login()
    uploads.push([user, await upload(user, '動画', { [`a.${ext}`]: bytes('m\\a.pmx') })])
  }
  expect(await count('wanteds')).toBe(1)
  for (const [user, video] of uploads) expect(await statuses(user, video)).toEqual({ 'a.pmx': 'Wanted' })
})

describe('Wantedになる人数の数え方', () => {
  /** 全形式を2個ずつ。どれも同じm/a.pmxを使う */
  const sixFiles = () =>
    Object.fromEntries(FORMATS.flatMap(({ ext, bytes }) => [1, 2].map((n) => [`${n}.${ext}`, bytes('m\\a.pmx')])))

  it('1人が1回に複数のemm・xml・mpjをアップロードしても、1人と数えること', async () => {
    const user = await login()
    await upload(user, '動画', sixFiles())
    expect(await count('mmd_objects')).toBe(6)
    expect(await count('wanteds')).toBe(0)
  })

  it('1人が何回にも分けて複数アップロードしても、1人と数えること', async () => {
    const user = await login()
    for (const name of ['1', '2', '3']) await upload(user, name, sixFiles())
    expect(await count('mmd_objects')).toBe(18)
    expect(await count('wanteds')).toBe(0)
  })

  it('2人が何度アップロードしてもWantedにならず、3人目で1件だけ登録されること', async () => {
    const [first, second, third] = [await login(), await login(), await login()]
    for (const user of [first, second, first, second]) {
      await upload(user, '動画', sixFiles())
      expect(await count('wanteds')).toBe(0)
    }
    await upload(third, '動画', sixFiles())
    expect(await all('SELECT folder_name, file_name FROM wanteds')).toEqual([{ folder_name: 'm', file_name: 'a.pmx' }])
    // 3人目のファイルが6個あっても、更新情報は1件だけ
    expect(await all('SELECT item, item_name FROM histories')).toEqual([{ item: 'Wanted', item_name: 'a.pmx' }])
  })
})

describe('4バイト文字(MySQLのutf8mb4に相当)', () => {
  // 絵文字、結合した絵文字、第3・第4水準の漢字
  const MB4 = '😀👨‍👩‍👧𠮷𩸽'
  it('作者・クレジット・備考・お知らせ・ユーザー名に保存でき、そのまま表示されること', async () => {
    const admin = await login({ admin: true })
    await admin.post(`/credits/new/${await createWanted()}`, { ...creditInput, name: `名前${MB4}`, description: `備考${MB4}`, author_names: `作者${MB4}` })
    await admin.post('/infos', { date: '2026-01-01', title: `題${MB4}`, note: `本文${MB4}` })
    await admin.post(`/users/${admin.id}`, { name: `利用者${MB4}` })
    expect(await all('SELECT name, description FROM credits')).toEqual([{ name: `名前${MB4}`, description: `備考${MB4}` }])
    expect(await all('SELECT name, disp_name FROM authors')).toEqual([{ name: `作者${MB4}`, disp_name: `作者${MB4}` }])
    expect(await all('SELECT title, note FROM infos')).toEqual([{ title: `題${MB4}`, note: `本文${MB4}` }])
    expect(await all('SELECT name FROM users')).toEqual([{ name: `利用者${MB4}` }])
    const [credit] = await all('SELECT id FROM credits')
    const html = await (await admin.get(`/credits/${credit.id}/edit`)).text()
    for (const text of [`名前${MB4}`, `備考${MB4}`, `作者${MB4}`]) expect(html).toContain(text)
  })
  it('4バイト文字で検索でき、別の絵文字とは区別すること', async () => {
    const user = await login()
    for (const name of ['寿司🍣', 'ビール🍺']) expect((await user.post('/authors', { ...authorInput, name })).status).toBe(303)
    expect(await (await user.get(`/authors?${new URLSearchParams({ 'q[name_cont]': '🍣' })}`)).text()).toContain('1〜1件 / 1件')
  })
  it.each(['xml', 'mpj'])('%sのファイル名・フォルダ名に使われていても、照合してWantedになること', async (ext) => {
    const { bytes } = FORMATS.find((format) => format.ext === ext)!
    for (let i = 0; i < 3; i++) await upload(await login(), `動画${MB4}`, { [`${MB4}.${ext}`]: bytes(`${MB4}\\𠮷野😀.pmx`, `${MB4}\\𠮷野${i}🍺.pmx`) })
    expect(await all('SELECT folder_name, file_name FROM wanteds')).toEqual([{ folder_name: MB4, file_name: '𠮷野😀.pmx' }])
    expect(await all('SELECT DISTINCT v.name, e.original_name FROM videos v JOIN emms e ON e.video_id = v.id')).toEqual([{ name: `動画${MB4}`, original_name: `${MB4}.${ext}` }])
  })
})

describe('お知らせ・ユーザー管理', () => {
  it('管理者がお知らせを登録・更新・削除できること', async () => {
    const admin = await login({ admin: true })
    const location = (await admin.post('/infos', { date: '2018-01-01', title: 'お知らせ', note: '本文' })).headers.get('Location')!
    expect(await (await guest().get(location)).text()).toContain('本文')
    await admin.post(location, { date: '2018-01-02', title: '変更', note: '' })
    expect(await all('SELECT date, title FROM infos')).toEqual([{ date: '2018-01-02', title: '変更' }])
    await (await login()).post(`${location}/delete`)
    expect(await count('infos')).toBe(1)
    await admin.post(`${location}/delete`)
    expect(await count('infos')).toBe(0)
  })
  it('登録画面の日付は、日本時間の今日になっていること', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 0, 1, 15) })
    try {
      const html = await (await (await login({ admin: true })).get('/infos/new')).text()
      expect(html).toContain('<form method="post" action="/infos">')
      expect(html).toContain('value="2026-01-02"')
    } finally {
      vi.useRealTimers()
    }
  })
  it('お知らせの入力エラーでは保存せず、入力値を保って再表示すること', async () => {
    const admin = await login({ admin: true })
    const created = await admin.post('/infos', { date: '1月1日', title: '', note: '書きかけ' })
    expect(created.status).toBe(422)
    const html = await created.text()
    for (const text of ['日付を入力してください', 'タイトルを入力してください', '書きかけ', 'action="/infos"']) expect(html).toContain(text)
    expect(await count('infos')).toBe(0)

    const location = (await admin.post('/infos', { date: '2018-01-01', title: '元', note: '' })).headers.get('Location')!
    const updated = await admin.post(location, { date: '2018-01-01', title: '', note: '書きかけ' })
    expect(updated.status).toBe(422)
    expect(await updated.text()).toContain(`action="${location}"`)
    expect(await all('SELECT title, note FROM infos')).toEqual([{ title: '元', note: '' }])
  })
  it('お知らせの登録・編集への入口を、管理者にだけ表示すること', async () => {
    const admin = await login({ admin: true })
    const location = (await admin.post('/infos', { date: '2018-01-01', title: '題', note: '本文' })).headers.get('Location')!
    for (const [path, link] of [['/infos', '/infos/new'], [location, `${location}/edit`]] as const) {
      expect(await (await admin.get(path)).text()).toContain(`href="${link}"`)
      for (const other of [guest(), await login()]) expect(await (await other.get(path)).text()).not.toContain(`href="${link}"`)
    }
    const html = await (await admin.get(`${location}/edit`)).text()
    for (const text of [`action="${location}"`, 'value="2018-01-01"', 'value="題"', '本文']) expect(html).toContain(text)
  })
  it('本文がNULLのお知らせも表示・編集できること', async () => {
    const admin = await login({ admin: true })
    const [info] = await all(`INSERT INTO infos (date, title, note, created_at, updated_at) VALUES ('2018-01-01', '題', NULL, '', '') RETURNING id`)
    for (const path of [`/infos/${info.id}`, `/infos/${info.id}/edit`]) {
      const response = await admin.get(path)
      expect(response.status).toBe(200)
      expect(await response.text()).not.toContain('null')
    }
  })
  it('トップページに最新の5件を表示し、5件あるときだけ一覧へ案内すること', async () => {
    const add = (title: string) => all(`INSERT INTO infos (date, title, created_at, updated_at) VALUES ('2018-01-02', ?, '', '')`, title)
    const top = async () => (await guest().get('/')).text()
    for (let i = 1; i <= 4; i++) await add(`お知らせ${i}`)
    expect(await top()).not.toContain('全て見る')
    for (let i = 5; i <= 6; i++) await add(`お知らせ${i}`)
    const html = await top()
    expect(html).toContain('全て見る')
    expect(html).toContain('2018/01/02')
    expect([...html.matchAll(/お知らせ(\d)/g)].map((match) => match[1])).toEqual(['6', '5', '4', '3', '2'])
  })
  it('ランキングで自分の行だけを強調すること', async () => {
    const [me, other] = [await login(), await login()]
    for (const [i, user] of [me, other].entries()) await user.post(`/credits/new/${await createWanted(`${i}.pmx`)}`, creditInput)
    const html = await (await me.get('/ranks')).text()
    expect(html.match(/<tr class="table-success">/g)).toHaveLength(1)
    expect(html.match(/<tr class="">/g)).toHaveLength(1)
  })
  it('名前が空のユーザーにも、編集画面へのリンクを表示すること', async () => {
    const admin = await login({ admin: true })
    await all(`UPDATE users SET name = ''`)
    expect(await (await admin.get('/users')).text()).toContain(`<a href="/users/${admin.id}/edit">(名前なし)</a>`)
  })
  it('管理者がユーザーを検索・更新でき、自分はBANできないこと', async () => {
    const admin = await login({ admin: true })
    const user = await login()
    expect(await (await admin.get(`/users?${new URLSearchParams({ 'q[id_eq]': String(user.id) })}`)).text()).toContain('1〜1件 / 1件')
    expect(await (await admin.get(`/users?${new URLSearchParams({ 'q[is_ban_eq]': 'true' })}`)).text()).toContain('0件')
    await admin.post(`/users/${user.id}`, { name: '新', is_ban: '1' })
    expect(await all('SELECT name, is_ban FROM users WHERE id = ?', user.id)).toEqual([{ name: '新', is_ban: 1 }])
    expect((await admin.post(`/users/${admin.id}`, { name: 'x', is_ban: '1' })).status).toBe(422)
    expect(await all('SELECT is_ban FROM users WHERE id = ?', admin.id)).toEqual([{ is_ban: 0 }])
  })
  it('管理者でも、画面からはUidと管理者権限を変更できないこと', async () => {
    const admin = await login({ admin: true })
    const user = await login()
    const select = () => all('SELECT id, uid, is_admin FROM users ORDER BY id')
    const before = await select()
    const html = await (await admin.get(`/users/${user.id}/edit`)).text()
    expect(html).toContain('name="is_ban"')
    expect(html).not.toMatch(/name="(uid|is_admin)"/)
    // 入力欄がなくても直接送ることはできるため、無視されることを確かめる
    expect((await admin.post(`/users/${user.id}`, { name: '新', uid: 'other', is_admin: '1' })).status).toBe(303)
    expect((await admin.post(`/users/${admin.id}`, { name: '管理者' })).status).toBe(303)
    expect(await all('SELECT name FROM users ORDER BY id')).toEqual([{ name: '管理者' }, { name: '新' }])
    expect(await select()).toEqual(before)
  })
})
