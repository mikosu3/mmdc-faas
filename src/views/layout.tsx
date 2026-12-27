import { raw } from 'hono/html'
import type { Child } from 'hono/jsx'
import type { Ctx, User } from '../env.ts'
import { type Flash, takeFlash } from '../lib/session.ts'
import { formatJst, startOfTodayUtc } from '../lib/time.ts'
import { Bootstrap } from './bootstrap.tsx'
import { External, Icon, number, truncate } from './parts.tsx'

type History = { id: number; link: string | null; item: string; item_name: string; is_create: number; created_at: string }

type Side = { histories: History[]; counts: Record<'wanted' | 'credit' | 'author' | 'wanted_today' | 'credit_today' | 'author_today', number> }

async function loadSide(db: D1Database): Promise<Side> {
  const [histories, counts] = await db.batch<any>([
    db.prepare('SELECT * FROM histories ORDER BY id DESC LIMIT 30'),
    db.prepare(
      `SELECT (SELECT COUNT(*) FROM wanteds w WHERE NOT EXISTS (SELECT 1 FROM credits c WHERE c.wanted_id = w.id)) AS wanted,
              (SELECT COUNT(*) FROM credits) AS credit,
              (SELECT COUNT(*) FROM authors) AS author,
              (SELECT COUNT(*) FROM wanteds w WHERE w.created_at >= ?1 AND NOT EXISTS (SELECT 1 FROM credits c WHERE c.wanted_id = w.id)) AS wanted_today,
              (SELECT COUNT(*) FROM credits WHERE created_at >= ?1) AS credit_today,
              (SELECT COUNT(*) FROM authors WHERE created_at >= ?1) AS author_today`,
    ).bind(startOfTodayUtc()),
  ])
  return { histories: histories!.results, counts: counts!.results[0] }
}

const MENU = [
  { path: '/videos', icon: 'film', label: '動画情報' },
  { path: '/wanteds', icon: 'chat-fill', label: 'Wanted' },
  { path: '/credits', icon: 'card-list', label: 'クレジット情報' },
  { path: '/authors', icon: 'person-fill', label: '作者情報' },
  { path: '/ranks', icon: 'flag-fill', label: 'ランキング' },
  { path: '/infos', icon: 'megaphone-fill', label: 'Info', admin: true },
  { path: '/users', icon: 'wrench', label: 'ユーザー', admin: true },
]

function Navbar({ user, path }: { user: User | null; path: string }) {
  return (
    <nav class="navbar navbar-expand-lg sticky-top" data-bs-theme="dark">
      <div class="container">
        <a href="/" class="navbar-brand">MMDクレジット</a>
        <button type="button" class="navbar-toggler" data-toggle-target="navbar" aria-expanded="false" aria-controls="navbar" aria-label="メニュー">
          <span class="navbar-toggler-icon" />
        </button>
        <div id="navbar" class="collapse navbar-collapse">
          <ul class="navbar-nav me-auto">
            {user &&
              MENU.filter((item) => !item.admin || user.is_admin).map((item) => {
                const active = path === item.path || path.startsWith(`${item.path}/`)
                return (
                  <li class="nav-item">
                    <a href={item.path} class={`nav-link${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined}>
                      <Icon name={item.icon} /> {item.label}
                    </a>
                  </li>
                )
              })}
          </ul>
          <ul class="navbar-nav">
            <li class="nav-item">
              {user ? (
                <a href="/logout" class="nav-link">
                  @{user.screen_name} ログアウト
                </a>
              ) : (
                <a href="/auth/twitter" class="nav-link">
                  <Icon name="box-arrow-in-right" /> ログイン
                </a>
              )}
            </li>
          </ul>
        </div>
      </div>
    </nav>
  )
}

function Sidebar({ side, user }: { side: Side; user: User | null }) {
  const stats = [
    ['Wanted', side.counts.wanted, side.counts.wanted_today],
    ['クレジット情報', side.counts.credit, side.counts.credit_today],
    ['作者情報', side.counts.author, side.counts.author_today],
  ] as const
  return (
    <>
      <h1>統計</h1>
      <table class="table table-hover">
        <tbody>
          {stats.map(([label, count, today]) => (
            <tr>
              <td>{label}</td>
              <td class="text-end">{number(count)}件</td>
              <td class="text-end">{today > 0 && <span class="badge text-bg-primary">+{number(today)}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>更新情報</h2>
      <dl>
        {side.histories.map((history) => (
          <>
            <dt>{formatJst(history.created_at)}</dt>
            <dd class="small">
              <p class={`badge text-bg-${history.item === 'クレジット' ? 'success' : history.item === '作者' ? 'primary' : 'info'}`}>{history.item}</p>
              {history.is_create ? ' 登録 ' : ' 更新 '}
              {user && history.link ? <a href={history.link}>{truncate(history.item_name, 20)}</a> : truncate(history.item_name, 20)}
            </dd>
          </>
        ))}
      </dl>
    </>
  )
}

function Layout(props: { user: User | null; path: string; side: Side; flash: Flash | null; children: Child }) {
  return (
    <html lang="ja">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="description" content="MMD動画作成で何かと大変なクレジット表記の作業をアシストします" />
        <title>MMDクレジット</title>
        <Bootstrap />
        <link rel="stylesheet" href="/app.css" />
        <script src="/app.js" defer />
      </head>
      <body>
        <Navbar user={props.user} path={props.path} />
        <div class="container main">
          <div class="row">
            <div class="col-md-9">
              {props.flash && (
                <div class={`alert alert-${props.flash.type === 'alert' ? 'danger' : 'success'} alert-dismissible`} role="alert">
                  <button type="button" class="btn-close" data-dismiss="alert" aria-label="閉じる" />
                  {props.flash.message}
                </div>
              )}
              {props.children}
            </div>
            <div class="col-md-3">
              <Sidebar side={props.side} user={props.user} />
            </div>
          </div>
        </div>
        <footer class="footer">
          <p class="small">© 2016 MMDC powered by <External href="https://tiger-star.net/">Tiger Star System</External></p>
        </footer>
      </body>
    </html>
  )
}

/** 共通レイアウトとサイドメニューを付けて画面を返す */
export async function render(c: Ctx, content: Child, status: 200 | 422 = 200) {
  const side = await loadSide(c.env.DB)
  const { pathname } = new URL(c.req.url)
  return c.html(
    <>
      {raw('<!DOCTYPE html>')}
      <Layout user={c.get('user')} path={pathname} side={side} flash={takeFlash(c)}>
        {content}
      </Layout>
    </>,
    status,
  )
}
