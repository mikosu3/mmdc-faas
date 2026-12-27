import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AppEnv, Ctx } from '../env.ts'
import { idParam, text } from '../lib/form.ts'
import { ParseError, SUPPORTED_EXTENSIONS, parseUpload } from '../lib/parser.ts'
import { search } from '../lib/search.ts'
import { currentUser, redirectWith } from '../lib/session.ts'
import { formatJst, nowUtc } from '../lib/time.ts'
import { validateVideoName } from '../lib/validate.ts'
import { type ParsedFile, buildCreditZip, getTotals, registerVideo } from '../lib/videos.ts'
import { errorPage } from '../views/error.tsx'
import { render } from '../views/layout.tsx'
import { Count, ErrorList, Field, Icon, PageHeader, Pagination, Row, Submit } from '../views/parts.tsx'

export const videos = new Hono<AppEnv>()

// Workersのメモリ上限(128MB)に収めるための制限
const MAX_UPLOAD = 30 * 1024 * 1024
const MAX_FILES = 20

videos.get('/', async (c) => {
  const list = await search<{ id: number; name: string }>(c, {
    select: 'v.id, v.name',
    from: 'videos v',
    where: `v.is_show = 1 AND v.user_id = ${Number(currentUser(c).id)}`,
    filters: {},
    sorts: { recent: '-v.id' },
    defaultSort: 'recent',
    perPage: 10,
  })
  const totals = await getTotals(c.env.DB, 'video_id', list.rows.map((video) => video.id))
  return render(
    c,
    <>
      <PageHeader title="動画情報">
        <a href="/videos/new" class="btn btn-primary">
          <Icon name="plus-lg" /> アップロード
        </a>
      </PageHeader>
      <form method="post" action="/videos/destroy_all" data-confirm="選択した動画情報を削除してよろしいですか?">
        <button type="submit" class="btn btn-danger">
          <Icon name="trash-fill" /> 削除
        </button>
        <Count list={list} />
        <div class="table-responsive">
          <table class="table table-striped table-bordered table-hover">
            <thead>
              <tr>
                <th width="10">
                  <input type="checkbox" id="check_all" aria-label="すべて選択" />
                </th>
                <th>動画名</th>
                <th>総数</th>
                <th>解決</th>
                <th>Wanted</th>
                <th>未解決</th>
                <th width="100" />
              </tr>
            </thead>
            <tbody>
              {list.rows.map((video) => {
                const total = totals.get(video.id)
                return (
                  <tr>
                    <td>
                      <input type="checkbox" name="ids" value={String(video.id)} aria-label={`${video.name}を選択`} />
                    </td>
                    <td>
                      <a href={`/emms/video/${video.id}`}>{video.name}</a>
                    </td>
                    <td class="text-end">{total?.total ?? 0}</td>
                    <td class="text-end">{total?.resolveds ?? 0}</td>
                    <td class="text-end">{total?.wants ?? 0}</td>
                    <td class="text-end">{total?.yets ?? 0}</td>
                    <td>
                      <a href={`/videos/${video.id}/zip`} class="btn btn-outline-secondary btn-sm">
                        <Icon name="download" /> ダウンロード
                      </a>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </form>
      <Pagination list={list} />
    </>,
  )
})

function form(c: Ctx, name = '', errors: string[] = []) {
  return render(
    c,
    <>
      <PageHeader title="動画情報　登録" back="/videos" />
      <form method="post" action="/videos" enctype="multipart/form-data">
        <ErrorList errors={errors} />
        <Field label="名前" name="name" value={name} max={100} placeholder="動画名など、自分用なので自由に入力してください" />
        <Row label="ファイル" name="file">
          <div id="drop_zone" class="drop-zone" data-max-files={String(MAX_FILES)} data-max-bytes={String(MAX_UPLOAD)}>
            <p>
              <Icon name="cloud-arrow-up" /> ここにファイルをドラッグ＆ドロップ
            </p>
            <input type="file" id="file" name="file" class="form-control" multiple accept={SUPPORTED_EXTENSIONS.join(',')} />
          </div>
          <div id="file_error" class="text-danger" role="alert" />
          <ul id="file_list" class="list-group file-list" aria-label="選択したファイル" />
          <small>
            emm/xml/mpj対応。{MAX_FILES}ファイル、合計{MAX_UPLOAD / 1024 / 1024}MBまで。
          </small>
        </Row>
        <Submit label="登録する" />
      </form>
    </>,
    errors.length > 0 ? 422 : 200,
  )
}

videos.get('/new', (c) => form(c))

videos.post('/', bodyLimit({ maxSize: MAX_UPLOAD, onError: (c) => errorPage(c as Ctx, 413) }), async (c) => {
  const data = await c.req.formData()
  const name = text(data, 'name')
  const uploads = (data.getAll('file') as (File | string)[]).filter((file): file is File => typeof file !== 'string' && file.name !== '')
  const errors = validateVideoName(name)
  if (uploads.length === 0) errors.push('ファイルは最低1つアップしてください。')
  if (uploads.length > MAX_FILES) errors.push(`ファイルは${MAX_FILES}個までにしてください。`)
  if (errors.length > 0) return form(c, name, errors)

  // 全ファイルを解析できてから登録する
  const files: ParsedFile[] = []
  for (const file of uploads) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    try {
      files.push({ name: file.name, objects: parseUpload(file.name, bytes) })
    } catch (error) {
      if (!(error instanceof ParseError)) throw error
      errors.push(`${file.name}: ${error.message}`)
    }
  }
  if (errors.length > 0) return form(c, name, errors)
  await registerVideo(c.env.DB, currentUser(c).id, name, files)
  return redirectWith(c, '/videos', 'notice', '動画情報を登録しました。')
})

videos.post('/destroy_all', async (c) => {
  const ids = (await c.req.formData()).getAll('ids').map(Number).filter(Number.isSafeInteger)
  if (ids.length === 0) return redirectWith(c, '/videos', 'alert', '削除する動画情報を選択してください。')
  // 集計に使うため論理削除にとどめる
  await c.env.DB.prepare('UPDATE videos SET is_show = 0, updated_at = ? WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))')
    .bind(nowUtc(), currentUser(c).id, JSON.stringify(ids))
    .run()
  return redirectWith(c, '/videos', 'notice', '動画情報を削除しました')
})

videos.get('/:id/zip', async (c) => {
  const video = await c.env.DB.prepare('SELECT id, name FROM videos WHERE id = ? AND user_id = ? AND is_show = 1')
    .bind(idParam(c), currentUser(c).id)
    .first<{ id: number; name: string }>()
  if (!video) return c.notFound()
  const zip = await buildCreditZip(c.env.DB, video.id)
  const stamp = formatJst(nowUtc()).replace(/\D/g, '')
  // 孤立サロゲートはencodeURIComponentが例外を投げるため置き換える
  const filename = encodeURIComponent(`${video.name.toWellFormed()}_${stamp}.zip`).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
  return c.body(zip as Uint8Array<ArrayBuffer>, 200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="credit_${stamp}.zip"; filename*=UTF-8''${filename}`,
    'Cache-Control': 'private, no-store',
  })
})
