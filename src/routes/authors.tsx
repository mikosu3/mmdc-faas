import { Hono } from 'hono'
import type { AppEnv, Ctx } from '../env.ts'
import { idParam, isUniqueError, text } from '../lib/form.ts'
import { contains, search } from '../lib/search.ts'
import { currentUser, redirectWith } from '../lib/session.ts'
import { nowUtc } from '../lib/time.ts'
import { type AuthorInput, validateAuthor } from '../lib/validate.ts'
import { render } from '../views/layout.tsx'
import { Count, ErrorList, External, Field, Icon, LastUpdate, PageHeader, Pagination, SearchForm, SortLink, Submit, truncate, xUrl } from '../views/parts.tsx'

export const authors = new Hono<AppEnv>()

type Author = { [K in keyof AuthorInput]: string | null } & { id: number; name: string; updated_at: string; updated_by: number }
const FIELDS = ['name', 'disp_name', 'url', 'nico', 'twitter', 'pixiv', 'email'] as const
const TAKEN = '名前はすでに存在します'

authors.get('/', async (c) => {
  const list = await search<Author & { used: number }>(c, {
    select: 'a.*, EXISTS (SELECT 1 FROM authors_credits ac WHERE ac.author_id = a.id) AS used',
    from: 'authors a',
    filters: { name_cont: contains('a.name'), disp_name_cont: contains('a.disp_name') },
    sorts: { name: 'a.name', disp_name: 'a.disp_name' },
    defaultSort: 'name',
  })
  return render(
    c,
    <>
      <PageHeader title="作者情報">
        <a href="/authors/new" class="btn btn-primary">
          <Icon name="plus-lg" /> 新規登録
        </a>
      </PageHeader>
      <SearchForm list={list} fields={[{ key: 'name_cont', label: '作者名' }, { key: 'disp_name_cont', label: '表記名' }]} />
      <Count list={list} />
      <div class="table-responsive">
        <table class="table table-striped table-bordered table-hover">
          <thead>
            <tr>
              <th>
                <SortLink list={list} column="name" label="作者名" />
              </th>
              <th>
                <SortLink list={list} column="disp_name" label="表記名" />
              </th>
              <th>Web</th>
              <th width="20" />
            </tr>
          </thead>
          <tbody>
            {list.rows.map((author) => (
              <tr>
                <td>
                  <a href={`/authors/${author.id}/edit`}>{truncate(author.name, 20)}</a>
                </td>
                <td>{truncate(author.disp_name, 20)}</td>
                <td>
                  <WebLinks author={author} />
                </td>
                <td>
                  {!author.used && (
                    <form method="post" action={`/authors/${author.id}/delete`} data-confirm="削除してよろしいですか?">
                      <button type="submit" class="btn btn-danger btn-sm">
                        <Icon name="trash-fill" /> 削除
                      </button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination list={list} />
    </>,
  )
})

const WebLinks = ({ author }: { author: Author }) => (
  <>
    {author.nico && (
      <External href={`https://www.nicovideo.jp/user/${encodeURIComponent(author.nico)}`}>
        <img src="/images/icons/nico.jpg" class="rounded" width="23" alt="ニコニコ" />
      </External>
    )}{' '}
    {author.twitter && (
      <External href={xUrl(author.twitter)}>
        <img src="/images/x.svg" width="23" height="23" alt="X" />
      </External>
    )}{' '}
    {author.pixiv && (
      <External href={`https://www.pixiv.net/users/${encodeURIComponent(author.pixiv)}`}>
        <img src="/images/icons/pixiv.jpg" class="rounded" height="23" alt="Pixiv" />
      </External>
    )}{' '}
    {author.url && /^https?:\/\//i.test(author.url) && (
      <External href={author.url} title="Webサイト">
        <Icon name="house-fill" />
      </External>
    )}{' '}
    {author.email && (
      <a href={`mailto:${encodeURIComponent(author.email)}`} title="メール">
        <Icon name="envelope-fill" />
      </a>
    )}
  </>
)

type FormProps = { input: Partial<Record<keyof AuthorInput, string | null>>; errors?: string[]; author?: Author; updater?: string | null }

function form(c: Ctx, { input, errors = [], author, updater = null }: FormProps) {
  return render(
    c,
    <>
      <PageHeader title={author ? '作者情報　編集' : '作者情報　登録'} back="/authors" />
      <form method="post" action={author ? `/authors/${author.id}` : '/authors'}>
        <ErrorList errors={errors} />
        <Field label="名前" name="name" value={input.name} max={100} placeholder="作者名" />
        <Field label="表記名" name="disp_name" value={input.disp_name} max={200} placeholder="作者名と表記を変えたい場合は入力してください" />
        <Field label="URL" name="url" value={input.url} max={250} placeholder="作者のサイトがある場合入力してください" />
        <Field label="ニコニコ" name="nico" value={input.nico} max={20} placeholder="数字IDのみで入力してください" />
        <Field label="X" name="twitter" value={input.twitter} max={30} placeholder="@なしで入力してください" />
        <Field label="Pixiv" name="pixiv" value={input.pixiv} max={20} placeholder="数字IDのみで入力してください" />
        <Field label="メールアドレス" name="email" value={input.email} max={250} placeholder="公開して良いメールアドレスを入力してください" />
        {author && <LastUpdate screenName={updater} at={author.updated_at} />}
        <Submit label={author ? '更新する' : '登録する'} />
      </form>
    </>,
    errors.length > 0 ? 422 : 200,
  )
}

const readInput = async (c: Ctx): Promise<AuthorInput> => {
  const data = await c.req.formData()
  return Object.fromEntries(FIELDS.map((field) => [field, text(data, field)])) as AuthorInput
}

const findAuthor = (c: Ctx) =>
  c.env.DB.prepare('SELECT a.*, u.screen_name AS updater FROM authors a LEFT JOIN users u ON u.id = a.updated_by WHERE a.id = ?')
    .bind(idParam(c))
    .first<Author & { updater: string | null }>()

authors.get('/new', (c) => form(c, { input: {} }))

authors.get('/:id/edit', async (c) => {
  const author = await findAuthor(c)
  return author ? form(c, { input: author, author, updater: author.updater }) : c.notFound()
})

const values = (input: AuthorInput) => [input.name, input.disp_name || input.name, input.url, input.nico, input.twitter, input.pixiv, input.email]

const history = (db: D1Database, name: string, isCreate: boolean, now: string) =>
  db.prepare(
    `INSERT INTO histories (link, item, item_name, is_create, created_at, updated_at)
     SELECT '/authors/' || id || '/edit', '作者', name, ?2, ?3, ?3 FROM authors WHERE name = ?1`,
  ).bind(name, isCreate ? 1 : 0, now)

authors.post('/', async (c) => {
  const input = await readInput(c)
  const errors = validateAuthor(input)
  if (errors.length > 0) return form(c, { input, errors })
  const now = nowUtc()
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO authors (name, disp_name, url, nico, twitter, pixiv, email, updated_by, lock_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      ).bind(...values(input), currentUser(c).id, now, now),
      history(c.env.DB, input.name, true, now),
    ])
  } catch (error) {
    if (isUniqueError(error)) return form(c, { input, errors: [TAKEN] })
    throw error
  }
  return redirectWith(c, '/authors', 'notice', '作者情報を登録しました。')
})

authors.post('/:id', async (c) => {
  const author = await findAuthor(c)
  if (!author) return c.notFound()
  const input = await readInput(c)
  const errors = validateAuthor(input)
  if (errors.length > 0) return form(c, { input, errors, author, updater: author.updater })
  const now = nowUtc()
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE authors SET name = ?, disp_name = ?, url = ?, nico = ?, twitter = ?, pixiv = ?, email = ?,
                updated_by = ?, lock_version = COALESCE(lock_version, 0) + 1, updated_at = ? WHERE id = ?`,
      ).bind(...values(input), currentUser(c).id, now, author.id),
      history(c.env.DB, input.name, false, now),
    ])
  } catch (error) {
    if (isUniqueError(error)) return form(c, { input, errors: [TAKEN], author, updater: author.updater })
    throw error
  }
  return redirectWith(c, '/authors', 'notice', '作者情報を更新しました。')
})

authors.post('/:id/delete', async (c) => {
  // 使われている作者情報は削除しない
  const { meta } = await c.env.DB.prepare('DELETE FROM authors WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM authors_credits WHERE author_id = ?1)')
    .bind(idParam(c))
    .run()
  return meta.changes > 0
    ? redirectWith(c, '/authors', 'notice', '作者情報を削除しました。')
    : redirectWith(c, '/authors', 'alert', '既に使用されている作者情報の為、削除できません。')
})
