import { Hono } from 'hono'
import type { AppEnv, Ctx } from '../env.ts'
import { idParam } from '../lib/form.ts'
import { currentUser } from '../lib/session.ts'
import { getEmmDetails, getTotals } from '../lib/videos.ts'
import { render } from '../views/layout.tsx'
import { PageHeader } from '../views/parts.tsx'

export const emms = new Hono<AppEnv>()

type Emm = { id: number; video_id: number; original_name: string }

/** 自分の、削除していない動画のemmだけを返す */
const findEmm = (c: Ctx) =>
  c.env.DB.prepare('SELECT e.* FROM emms e JOIN videos v ON v.id = e.video_id WHERE e.id = ? AND v.user_id = ? AND v.is_show = 1')
    .bind(idParam(c), currentUser(c).id)
    .first<Emm>()

emms.get('/video/:video_id', async (c) => {
  const video = await c.env.DB.prepare('SELECT id, name FROM videos WHERE id = ? AND user_id = ? AND is_show = 1')
    .bind(idParam(c, 'video_id'), currentUser(c).id)
    .first<{ id: number; name: string }>()
  if (!video) return c.notFound()
  const { results } = await c.env.DB.prepare('SELECT * FROM emms WHERE video_id = ? ORDER BY id').bind(video.id).all<Emm>()
  const totals = await getTotals(c.env.DB, 'id', results.map((emm) => emm.id))
  return render(
    c,
    <>
      <PageHeader title={video.name} small="Emm毎の個別情報です" back="/videos" />
      <p class="small">動画情報は重複を除いて計上されるので動画情報の総数とは差異があります。</p>
      <div class="table-responsive">
        <table class="table table-striped table-bordered table-hover">
          <thead>
            <tr>
              <th>Emm名</th>
              <th>総数</th>
              <th>解決</th>
              <th>Wanted</th>
              <th>未解決</th>
            </tr>
          </thead>
          <tbody>
            {results.map((emm) => {
              const total = totals.get(emm.id)
              return (
                <tr>
                  <td>
                    <a href={`/emms/${emm.id}`}>{emm.original_name}</a>
                  </td>
                  <td class="text-end">{total?.total ?? 0}</td>
                  <td class="text-end">{total?.resolveds ?? 0}</td>
                  <td class="text-end">{total?.wants ?? 0}</td>
                  <td class="text-end">{total?.yets ?? 0}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>,
  )
})

emms.get('/:id', async (c) => {
  const emm = await findEmm(c)
  if (!emm) return c.notFound()
  const details = await getEmmDetails(c.env.DB, emm.id)
  return render(
    c,
    <>
      <PageHeader title={emm.original_name} small="Emmの詳細情報" back={`/emms/video/${emm.video_id}`} />
      <div class="table-responsive">
        <table class="table table-striped table-bordered table-hover">
          <thead>
            <tr>
              <th>状態</th>
              <th>フォルダ名</th>
              <th>ファイル名</th>
            </tr>
          </thead>
          <tbody>
            {details.map((detail) => {
              const [style, label, href] = detail.credit_id
                ? ['success', '解決', `/credits/${detail.credit_id}/edit`]
                : detail.wanted_id
                  ? ['info', 'Wanted', `/credits/new/${detail.wanted_id}`]
                  : ['secondary', '未解決', null]
              return (
                <tr>
                  <td>
                    <span class={`badge text-bg-${style}`}>{label}</span>
                  </td>
                  <td>{detail.folder_name}</td>
                  <td>{href ? <a href={href}>{detail.file_name}</a> : detail.file_name}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>,
  )
})
