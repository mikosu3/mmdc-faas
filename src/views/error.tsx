import { raw } from 'hono/html'
import type { Ctx } from '../env.ts'
import { Bootstrap } from './bootstrap.tsx'

const PAGES = {
  403: ['そのページは表示できません', 'そのページは表示が認められていません。'],
  404: ['お探しのページは見つかりませんでした。', 'お探しのページは非表示か削除されました。'],
  413: ['ファイルが大きすぎます', 'ファイルを分けてアップロードしてください。'],
  500: ['予期せぬエラーが発生しました。', '時間を置いても解決しない場合は管理者へ連絡してください。'],
} as const

/** DB障害時にも表示できるよう、共通レイアウトは使わない */
export function errorPage(c: Ctx, status: keyof typeof PAGES) {
  const [title, message] = PAGES[status]
  return c.html(
    <>
      {raw('<!DOCTYPE html>')}
      <html lang="ja">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{title}</title>
          <Bootstrap />
          <link rel="stylesheet" href="/app.css" />
        </head>
        <body>
          <div class="container text-center">
            <img src="/images/error.png" alt="" class="img-fluid d-block mx-auto" />
            <h1 class="h3">{title}</h1>
            <p>{message}</p>
            <p>
              <a href="/">トップへ戻る</a>
            </p>
          </div>
        </body>
      </html>
    </>,
    status,
  )
}
