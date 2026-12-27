import { Hono } from 'hono'
import { raw } from 'hono/html'
import type { AppEnv, Ctx } from '../env.ts'
import { idParam, text } from '../lib/form.ts'
import { formatNote } from '../lib/sanitize.ts'
import { redirectWith, requireAdmin } from '../lib/session.ts'
import { nowUtc, todayJst } from '../lib/time.ts'
import { render } from '../views/layout.tsx'
import { ErrorList, Field, Icon, PageHeader, Row, Submit } from '../views/parts.tsx'

export const infos = new Hono<AppEnv>()

type Info = { id: number; date: string | null; title: string; note: string | null }
type Input = { date: string; title: string; note: string }

const findInfo = (c: Ctx) => c.env.DB.prepare('SELECT * FROM infos WHERE id = ?').bind(idParam(c)).first<Info>()

infos.get('/', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT id, date, title FROM infos ORDER BY id DESC').all<Info>()
  return render(
    c,
    <>
      <PageHeader title="お知らせ一覧">
        {c.get('user')?.is_admin ? (
          <a href="/infos/new" class="btn btn-primary">
            <Icon name="plus-lg" /> 新規作成
          </a>
        ) : null}
      </PageHeader>
      <table class="table table-hover">
        <tbody>
          {results.map((info) => (
            <tr>
              <td width="100">{info.date?.replaceAll('-', '/')}</td>
              <td>
                <a href={`/infos/${info.id}`}>{info.title}</a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>,
  )
})

function form(c: Ctx, input: Partial<Info>, errors: string[] = [], id?: number) {
  return render(
    c,
    <>
      <PageHeader title={id ? 'お知らせ　更新' : 'お知らせ　登録'} back="/infos" />
      <form method="post" action={id ? `/infos/${id}` : '/infos'}>
        <ErrorList errors={errors} />
        <Field label="日付" name="date" type="date" value={input.date} />
        <Field label="タイトル" name="title" value={input.title} max={255} />
        <Row label="内容" name="note">
          <textarea id="note" name="note" rows={10} class="form-control">
            {input.note ?? ''}
          </textarea>
        </Row>
        <Submit label={id ? '更新する' : '登録する'} />
      </form>
    </>,
    errors.length > 0 ? 422 : 200,
  )
}

async function readInput(c: Ctx): Promise<{ input: Input; errors: string[] }> {
  const data = await c.req.formData()
  const input = { date: text(data, 'date'), title: text(data, 'title'), note: text(data, 'note') }
  const errors: string[] = []
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) errors.push('日付を入力してください')
  if (input.title === '') errors.push('タイトルを入力してください')
  return { input, errors }
}

infos.get('/new', requireAdmin, (c) => form(c, { date: todayJst() }))

infos.post('/', requireAdmin, async (c) => {
  const { input, errors } = await readInput(c)
  if (errors.length > 0) return form(c, input, errors)
  const now = nowUtc()
  const { meta } = await c.env.DB.prepare('INSERT INTO infos (date, title, note, lock_version, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)')
    .bind(input.date, input.title, input.note, now, now)
    .run()
  return redirectWith(c, `/infos/${meta.last_row_id}`, 'notice', 'お知らせ情報を登録しました。')
})

infos.get('/:id', async (c) => {
  const info = await findInfo(c)
  if (!info) return c.notFound()
  const note = await formatNote(info.note ?? '')
  return render(
    c,
    <>
      <PageHeader title={info.title} small={info.date?.replaceAll('-', '/')} back="/infos">
        {c.get('user')?.is_admin ? (
          <a href={`/infos/${info.id}/edit`} class="btn btn-primary">
            <Icon name="pencil-fill" /> 編集
          </a>
        ) : null}
      </PageHeader>
      {raw(note)}
    </>,
  )
})

infos.get('/:id/edit', requireAdmin, async (c) => {
  const info = await findInfo(c)
  return info ? form(c, info, [], info.id) : c.notFound()
})

infos.post('/:id', requireAdmin, async (c) => {
  const info = await findInfo(c)
  if (!info) return c.notFound()
  const { input, errors } = await readInput(c)
  if (errors.length > 0) return form(c, input, errors, info.id)
  await c.env.DB.prepare('UPDATE infos SET date = ?, title = ?, note = ?, lock_version = COALESCE(lock_version, 0) + 1, updated_at = ? WHERE id = ?')
    .bind(input.date, input.title, input.note, nowUtc(), info.id)
    .run()
  return redirectWith(c, `/infos/${info.id}`, 'notice', 'お知らせ情報を更新しました。')
})

infos.post('/:id/delete', requireAdmin, async (c) => {
  await c.env.DB.prepare('DELETE FROM infos WHERE id = ?').bind(idParam(c)).run()
  return redirectWith(c, '/infos', 'notice', 'お知らせ情報を削除しました。')
})
