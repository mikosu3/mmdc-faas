import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import type { AppEnv } from './env.ts'
import { loadUser, requireAdmin, requireLogin } from './lib/session.ts'
import { auth } from './routes/auth.tsx'
import { authors } from './routes/authors.tsx'
import { credits } from './routes/credits.tsx'
import { emms } from './routes/emms.tsx'
import { home } from './routes/home.tsx'
import { infos } from './routes/infos.tsx'
import { ranks } from './routes/ranks.tsx'
import { users } from './routes/users.tsx'
import { videos } from './routes/videos.tsx'
import { wanteds } from './routes/wanteds.tsx'
import { BOOTSTRAP, BOOTSTRAP_ICONS } from './views/bootstrap.tsx'
import { errorPage } from './views/error.tsx'

const app = new Hono<AppEnv>()

app.use(
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      // Bootstrapはボタンなどの記号をCSSにdata:の画像で埋め込んでいる
      imgSrc: ["'self'", 'data:'],
      styleSrc: ["'self'", BOOTSTRAP, BOOTSTRAP_ICONS],
      fontSrc: [BOOTSTRAP_ICONS],
      frameSrc: ['https://www.youtube.com', 'https://ext.nicovideo.jp', 'https://ext.seiga.nicovideo.jp', 'https://3d.nicovideo.jp'],
      objectSrc: ["'none'"],
      baseUri: ["'none'"],
      frameAncestors: ["'none'"],
    },
    // YouTubeの埋め込みはリファラーがないと再生を拒否する
    referrerPolicy: 'strict-origin-when-cross-origin',
    // OAuthや外部サイトへのリンクを妨げないよう既定値から外す
    crossOriginResourcePolicy: false,
  }),
)

// CSRF対策: 状態を変えるリクエストは同一オリジンからのみ受け付ける
app.use(async (c, next) => {
  if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('Origin') !== new URL(c.req.url).origin) return errorPage(c, 403)
  await next()
})

app.use(loadUser)

for (const path of ['authors', 'credits', 'emms', 'ranks', 'users', 'videos', 'wanteds']) app.use(`/${path}/*`, requireLogin)
app.use('/users/*', requireAdmin)

app.route('/', home)
app.route('/', auth)
app.route('/authors', authors)
app.route('/credits', credits)
app.route('/emms', emms)
app.route('/infos', infos)
app.route('/ranks', ranks)
app.route('/users', users)
app.route('/videos', videos)
app.route('/wanteds', wanteds)

app.notFound((c) => errorPage(c, 404))
app.onError((error, c) => {
  console.error(error)
  return errorPage(c, 500)
})

export default app
