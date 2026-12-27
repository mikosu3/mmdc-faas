import { Hono } from 'hono'
import type { AppEnv, Ctx } from '../env.ts'
import { getRanks } from '../lib/ranking.ts'
import { render } from '../views/layout.tsx'
import { External, number, xUrl } from '../views/parts.tsx'

export const home = new Hono<AppEnv>()

const FEATURES = [
  ['merge', 'マージ', 'アップロードした複数のemmファイルからモデル、アクセサリ情報を取得し、重複を取り除きます。'],
  ['share', '共有', '他の人もよく使っているモデル、アクセサリの情報を共有し、配布先情報等を自動で取り込むことができます。'],
  ['dl', 'ダウンロード', '使用モデル、アクセサリ情報の一覧表(csv)とコンテンツツリー登録用テキストファイルを生成し、ダウンロードすることができます。'],
]

async function top(c: Ctx) {
  const [infos, ranks] = await Promise.all([
    c.env.DB.prepare('SELECT id, date, title FROM infos ORDER BY id DESC LIMIT 5').all<{ id: number; date: string | null; title: string }>(),
    getRanks(c.env.DB, 3),
  ])
  return render(
    c,
    <>
      <header class="jumbotron">
        <h1>MMDクレジット</h1>
        <p>MMDのモデル情報を共有しクレジットを楽にまとめよう！</p>
        {!c.get('user') && (
          <p>
            <a href="/auth/twitter" class="btn btn-x">
              <img src="/images/x.svg" width="24" height="24" alt="" /> Xでログイン
            </a>{' '}
            <small>当サイトを利用するにはログインが必要です。</small>
          </p>
        )}
      </header>
      <h2>お知らせ</h2>
      <table class="table table-hover">
        <tbody>
          {infos.results.map((info) => (
            <tr>
              <td width="120">{info.date?.replaceAll('-', '/')}</td>
              <td>
                <a href={`/infos/${info.id}`}>{info.title}</a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {infos.results.length === 5 && (
        <a href="/infos" class="small">
          全て見る
        </a>
      )}
      <hr />
      <h2>これは何？</h2>
      <p>MMD動画制作における制作者の負担を軽減する為、MMDクレジットでは下記の機能を提供します。</p>
      <p>他の制作者と情報共有することにより意外に大変なクレジット表記の作業を軽減しましょう！</p>
      <div class="row">
        {FEATURES.map(([image, title, text]) => (
          <div class="col-md-4">
            <div class="text-center">
              <img class="rounded" src={`/images/${image}.png`} alt="" />
            </div>
            <h3 class="text-center text-success">{title}</h3>
            <p>{text}</p>
          </div>
        ))}
      </div>
      <hr />
      <h2>まずは使ってみよう！</h2>
      <div class="row">
        <div class="col-md-8">
          <div class="ratio ratio-16x9">
            <iframe src="https://www.youtube.com/embed/Z8OI8K7uyF8" title="使い方の動画" loading="lazy" allowfullscreen />
          </div>
        </div>
        <div class="col-md-4">
          <h3 class="text-info">STEP1</h3>
          <p>
            まずは<a href="/auth/twitter">ログイン</a>しましょう。
          </p>
          <h3 class="text-info">STEP2</h3>
          <p>動画情報のページからEmmファイルをアップロードしましょう。</p>
          <h3 class="text-info">STEP3</h3>
          <p>動画情報の一覧からzipファイルをダウンロードできるようになります。</p>
        </div>
      </div>
      <hr />
      <h2>貢献度ランキング</h2>
      <div class="row">
        {ranks.map((rank) => (
          <div class="col-md-4">
            <div class="d-flex">
              <div class="flex-shrink-0 me-2">
                <img src={`/images/rank${rank.rank}.png`} class="rounded" width="35" alt={`${rank.rank}位`} />
              </div>
              <div class="flex-grow-1">
                <External href={xUrl(rank.screen_name)}>
                  {rank.name} (@{rank.screen_name})
                </External>
                <p>{number(rank.point)}pt</p>
              </div>
            </div>
          </div>
        ))}
      </div>
      <hr />
      <h2>ソースコードについて</h2>
      <div class="d-flex">
        <div class="flex-shrink-0 me-2">
          <External href="https://github.com/mikosu3/mmdc-faas">
            <img src="/images/GitHub-Mark-64px.png" width="32" height="32" alt="GitHub" class="rounded-circle" />
          </External>
        </div>
        <div class="flex-grow-1">
          <External href="https://github.com/mikosu3/mmdc-faas">GitHub</External>にてソースコードを公開しています。
          <br />
          よりよいシステムになるよう皆様からのプルリクエストお待ちしています。
        </div>
      </div>
    </>,
  )
}
home.get('/', top)
home.get('/home/index', top)
