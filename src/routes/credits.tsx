import { Hono } from 'hono'
import type { AppEnv, Ctx } from '../env.ts'
import { type Credit, createCredit, distributionUrl, getCreditHistory, thumbnailUrl, updateCredit } from '../lib/credits.ts'
import { idParam, isUniqueError, text, texts } from '../lib/form.ts'
import { contains, search } from '../lib/search.ts'
import { currentUser, redirectWith } from '../lib/session.ts'
import { formatJst } from '../lib/time.ts'
import { type CreditInput, validateCredit } from '../lib/validate.ts'
import { render } from '../views/layout.tsx'
import { Count, ErrorList, External, Field, Icon, LastUpdate, PageHeader, Pagination, Row, SearchForm, SortLink, Submit, truncate, xUrl } from '../views/parts.tsx'

export const credits = new Hono<AppEnv>()

type Wanted = { id: number; file_name: string; folder_name: string }
type ListRow = { id: number; name: string; distribution: string; folder_name: string; file_name: string; authors: string }

credits.get('/', async (c) => {
  const list = await search<ListRow>(c, {
    select: `c.id, c.name, c.distribution, w.folder_name, w.file_name,
             (SELECT json_group_array(a.name) FROM authors_credits ac JOIN authors a ON a.id = ac.author_id WHERE ac.credit_id = c.id) AS authors`,
    from: 'credits c JOIN wanteds w ON w.id = c.wanted_id',
    filters: {
      name_cont: contains('c.name'),
      authors_name_cont: `EXISTS (SELECT 1 FROM authors_credits ac JOIN authors a ON a.id = ac.author_id WHERE ac.credit_id = c.id AND ${contains('a.name')})`,
      wanted_folder_name_cont: contains('w.folder_name'),
      wanted_file_name_cont: contains('w.file_name'),
    },
    sorts: { name: 'c.name', wanted_folder_name: 'w.folder_name', wanted_file_name: 'w.file_name' },
    defaultSort: 'name',
  })
  return render(
    c,
    <>
      <PageHeader title="クレジット情報" small="作者情報が提供済のデータ" />
      <SearchForm
        list={list}
        fields={[
          { key: 'name_cont', label: '名前' },
          { key: 'authors_name_cont', label: '作者名' },
          { key: 'wanted_folder_name_cont', label: 'フォルダ名' },
          { key: 'wanted_file_name_cont', label: 'ファイル名' },
        ]}
      />
      <Count list={list} />
      <div class="table-responsive">
        <table class="table table-striped table-bordered table-hover">
          <thead>
            <tr>
              <th>
                <SortLink list={list} column="name" label="名前" />
              </th>
              <th>作者名</th>
              <th>配布先</th>
              <th>
                <SortLink list={list} column="wanted_folder_name" label="フォルダ名" />
              </th>
              <th>
                <SortLink list={list} column="wanted_file_name" label="ファイル名" />
              </th>
            </tr>
          </thead>
          <tbody>
            {list.rows.map((credit) => {
              const url = distributionUrl(credit.distribution)
              return (
                <tr>
                  <td>
                    <a href={`/credits/${credit.id}/edit`}>{truncate(credit.name, 15)}</a>
                  </td>
                  <td>
                    {(JSON.parse(credit.authors) as string[]).map((name) => (
                      <div>{truncate(name, 15)}</div>
                    ))}
                  </td>
                  <td>{url ? <External href={url}>{credit.distribution}</External> : credit.distribution}</td>
                  <td title={credit.folder_name}>{truncate(credit.folder_name, 10)}</td>
                  <td title={credit.file_name}>{truncate(credit.file_name, 10)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <Pagination list={list} />
    </>,
  )
})

credits.get('/autocomplete_author_name', async (c) => {
  const term = c.req.query('term')?.trim()
  if (!term) return c.json([])
  const { results } = await c.env.DB.prepare(`SELECT name FROM authors WHERE ${contains('name')} ORDER BY name LIMIT 10`).bind(term).all<{ name: string }>()
  return c.json(results.map((row) => row.name))
})

type FormProps = { wanted: Wanted; input: Partial<CreditInput>; errors?: string[]; credit?: Credit; updater?: string | null }

function form(c: Ctx, { wanted, input, errors = [], credit, updater = null }: FormProps) {
  const thumbnail = thumbnailUrl(input.distribution ?? '')
  const names = input.author_names?.length ? input.author_names : ['']
  return render(
    c,
    <>
      <PageHeader title={credit ? 'クレジット情報　編集' : 'クレジット情報　登録'} back={credit ? '/credits' : '/wanteds'}>
        {credit && (
          <a href={`/credits/${credit.id}/history`} class="btn btn-outline-secondary">
            <Icon name="clock" /> 変更履歴
          </a>
        )}
      </PageHeader>
      <form method="post" action={credit ? `/credits/${credit.id}` : `/credits/new/${wanted.id}`}>
        <ErrorList errors={errors} />
        <div class="card border-primary mb-3">
          <div class="card-header text-bg-primary">モデル情報</div>
          <div class="card-body">
            <strong>フォルダ名</strong> {wanted.folder_name}
            <br />
            <strong>ファイル名</strong> {wanted.file_name}
          </div>
        </div>
        <Field label="名前" name="name" value={input.name} max={100} placeholder="モデルやアクセサリ、エフェクト名" />
        <Row label="作者名" name="author_name">
          <div id="author_names" class="author-names">
            {names.map((name, index) => (
              <input
                type="text"
                id={index === 0 ? 'author_name' : undefined}
                name="author_names"
                value={name}
                maxlength={100}
                list="author_suggestions"
                autocomplete="off"
                placeholder="作者名"
                class="form-control"
              />
            ))}
          </div>
          <datalist id="author_suggestions" />
          <button type="button" id="append_author" class="btn btn-link btn-sm">
            行追加
          </button>
        </Row>
        <Row label="配布先ID" name="distribution">
          {thumbnail && <iframe class="thumb" src={thumbnail} title="配布先" />}
          <input type="text" id="distribution" name="distribution" value={input.distribution ?? ''} maxlength={20} placeholder="im sm td nmで始まるもの" class="form-control" />
        </Row>
        <Field label="URL" name="url" value={input.url} max={250} placeholder="ニコニコ以外の配布先があれば" />
        <Row label="備考" name="description">
          <textarea id="description" name="description" rows={5} maxlength={255} placeholder="その他、何かあれば" class="form-control">
            {input.description ?? ''}
          </textarea>
        </Row>
        {credit && <LastUpdate screenName={updater} at={credit.updated_at} />}
        <Submit label={credit ? '更新する' : '登録する'} />
      </form>
    </>,
    errors.length > 0 ? 422 : 200,
  )
}

const readInput = async (c: Ctx): Promise<CreditInput> => {
  const data = await c.req.formData()
  return {
    name: text(data, 'name'),
    distribution: text(data, 'distribution'),
    url: text(data, 'url'),
    description: text(data, 'description'),
    author_names: texts(data, 'author_names'),
  }
}

/** 登録済みなら編集画面へ送るため、クレジットのIDも一緒に取得する */
const findWanted = (c: Ctx) =>
  c.env.DB.prepare('SELECT w.id, w.file_name, w.folder_name, c.id AS credit_id FROM wanteds w LEFT JOIN credits c ON c.wanted_id = w.id WHERE w.id = ?')
    .bind(idParam(c, 'wanted_id'))
    .first<Wanted & { credit_id: number | null }>()

const ALREADY = '他の方が登録済みです。内容を確認してください。'

credits.get('/new/:wanted_id', async (c) => {
  const wanted = await findWanted(c)
  if (!wanted) return c.notFound()
  return wanted.credit_id ? c.redirect(`/credits/${wanted.credit_id}/edit`, 303) : form(c, { wanted, input: {} })
})

credits.post('/new/:wanted_id', async (c) => {
  const wanted = await findWanted(c)
  if (!wanted) return c.notFound()
  if (wanted.credit_id) return redirectWith(c, `/credits/${wanted.credit_id}/edit`, 'alert', ALREADY)
  const input = await readInput(c)
  const errors = validateCredit(input)
  if (errors.length > 0) return form(c, { wanted, input, errors })
  try {
    await createCredit(c.env.DB, wanted.id, input, currentUser(c).id)
  } catch (error) {
    if (isUniqueError(error)) return redirectWith(c, '/credits', 'alert', ALREADY)
    throw error
  }
  return redirectWith(c, '/wanteds', 'notice', 'クレジット情報を登録しました。')
})

async function findCredit(c: Ctx) {
  const id = idParam(c)
  const [credit, names] = await c.env.DB.batch<any>([
    c.env.DB.prepare(
      `SELECT c.*, w.file_name, w.folder_name, u.screen_name AS updater
         FROM credits c JOIN wanteds w ON w.id = c.wanted_id LEFT JOIN users u ON u.id = c.updated_by WHERE c.id = ?`,
    ).bind(id),
    c.env.DB.prepare('SELECT a.name FROM authors_credits ac JOIN authors a ON a.id = ac.author_id WHERE ac.credit_id = ? ORDER BY ac.id').bind(id),
  ])
  const row = credit!.results[0] as (Credit & { file_name: string; folder_name: string; updater: string | null }) | undefined
  if (!row) return null
  const wanted: Wanted = { id: row.wanted_id, file_name: row.file_name, folder_name: row.folder_name }
  return { credit: row, wanted, updater: row.updater, author_names: names!.results.map((author) => author.name as string) }
}

credits.get('/:id/edit', async (c) => {
  const found = await findCredit(c)
  if (!found) return c.notFound()
  const { credit, author_names } = found
  const input = { name: credit.name, distribution: credit.distribution, url: credit.url ?? '', description: credit.description ?? '', author_names }
  return form(c, { ...found, input })
})

credits.get('/:id/history', async (c) => {
  const found = await findCredit(c)
  if (!found) return c.notFound()
  const entries = await getCreditHistory(c.env.DB, found.credit.id)
  return render(
    c,
    <>
      <PageHeader title="クレジット情報　変更履歴" small={found.credit.name} back={`/credits/${found.credit.id}/edit`} />
      {entries.length === 0 && <p>変更履歴はありません。</p>}
      {entries.map((entry, index) => (
        <div class="card mb-3">
          <div class="card-header">
            {formatJst(entry.created_at)} {entry.screen_name && <External href={xUrl(entry.screen_name)}>@{entry.screen_name}</External>}{' '}
            {index === entries.length - 1 ? <span class="badge text-bg-success">登録</span> : <span class="badge text-bg-info">更新</span>}
          </div>
          {entry.changes.length === 0 ? (
            <div class="card-body">名前・作者名・配布先ID・URL以外(備考など)の変更です。</div>
          ) : (
            <table class="table diff">
              <thead>
                <tr>
                  <th>項目</th>
                  <th>変更前</th>
                  <th>変更後</th>
                </tr>
              </thead>
              <tbody>
                {entry.changes.map((change) => (
                  <tr>
                    <th>{change.label}</th>
                    <td class={change.before ? 'table-danger' : ''}>{change.before ? <del>{change.before}</del> : '(なし)'}</td>
                    <td class={change.after ? 'table-success' : ''}>{change.after ? <ins>{change.after}</ins> : '(なし)'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
    </>,
  )
})

credits.post('/:id', async (c) => {
  const found = await findCredit(c)
  if (!found) return c.notFound()
  const input = await readInput(c)
  const errors = validateCredit(input)
  if (errors.length > 0) return form(c, { ...found, input, errors })
  await updateCredit(c.env.DB, found.credit, input, currentUser(c).id)
  return redirectWith(c, '/credits', 'notice', 'クレジット情報を更新しました。')
})
