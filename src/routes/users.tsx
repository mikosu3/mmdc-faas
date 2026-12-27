import { Hono } from 'hono'
import type { AppEnv, Ctx, User } from '../env.ts'
import { idParam, text } from '../lib/form.ts'
import { contains, search } from '../lib/search.ts'
import { currentUser, redirectWith } from '../lib/session.ts'
import { nowUtc } from '../lib/time.ts'
import { render } from '../views/layout.tsx'
import { Count, ErrorList, External, Field, PageHeader, Pagination, Row, SearchForm, SortLink, Submit, xUrl } from '../views/parts.tsx'

// src/index.tsxで管理者のみに制限している
export const users = new Hono<AppEnv>()

users.get('/', async (c) => {
  const list = await search<User>(c, {
    select: 'u.id, u.uid, u.screen_name, u.name, u.is_admin, u.is_ban',
    from: 'users u',
    filters: { id_eq: 'u.id = CAST(? AS INTEGER)', screen_name_cont: contains('u.screen_name'), is_ban_eq: "u.is_ban = (? = 'true')" },
    sorts: { id: 'u.id', screen_name: 'u.screen_name', name: 'u.name' },
    defaultSort: 'id',
  })
  return render(
    c,
    <>
      <PageHeader title="ユーザー情報" />
      <SearchForm list={list} fields={[{ key: 'id_eq', label: 'ID' }, { key: 'screen_name_cont', label: 'X' }]}>
        <div class="row mb-3">
          <div class="offset-md-2 col-md-4">
            <label>
              <input type="checkbox" name="q[is_ban_eq]" value="true" checked={list.q.is_ban_eq === 'true'} /> BAN
            </label>
          </div>
        </div>
      </SearchForm>
      <Count list={list} />
      <div class="table-responsive">
        <table class="table table-striped table-bordered table-hover">
          <thead>
            <tr>
              <th>
                <SortLink list={list} column="id" label="ID" />
              </th>
              <th>
                <SortLink list={list} column="screen_name" label="X" />
              </th>
              <th>
                <SortLink list={list} column="name" label="名前" />
              </th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.rows.map((user) => (
              <tr>
                <td>{user.id}</td>
                <td>
                  {user.is_ban ? <span class="badge text-bg-danger">BAN</span> : null}{' '}
                  <External href={xUrl(user.screen_name)}>@{user.screen_name}</External>
                </td>
                <td>
                  <a href={`/users/${user.id}/edit`}>{user.name || '(名前なし)'}</a>
                </td>
                <td>
                  {!user.is_ban && user.id !== currentUser(c).id && (
                    <form method="post" action={`/users/${user.id}/ban`} data-confirm={`@${user.screen_name} をBANしてよろしいですか?`}>
                      <button type="submit" class="btn btn-danger btn-sm">
                        BAN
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

const findUser = (c: Ctx) => c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(idParam(c)).first<User>()

function form(c: Ctx, user: User, errors: string[] = []) {
  return render(
    c,
    <>
      <PageHeader title="ユーザー情報　更新" back="/users" />
      <form method="post" action={`/users/${user.id}`}>
        <ErrorList errors={errors} />
        <Field label="名前" name="name" value={user.name} />
        <Row label="Uid">
          <div class="form-control-plaintext">{user.uid}</div>
        </Row>
        <Row label="管理者">
          <div class="form-control-plaintext">{user.is_admin ? 'はい' : 'いいえ'}</div>
        </Row>
        <Row label="BAN" name="is_ban">
          <input type="checkbox" id="is_ban" name="is_ban" value="1" checked={!!user.is_ban} class="mt-2" />
        </Row>
        <Submit label="更新する" />
      </form>
    </>,
    errors.length > 0 ? 422 : 200,
  )
}

users.get('/:id/edit', async (c) => {
  const user = await findUser(c)
  return user ? form(c, user) : c.notFound()
})

users.post('/:id', async (c) => {
  const user = await findUser(c)
  if (!user) return c.notFound()
  const data = await c.req.formData()
  // uidと管理者権限は画面から変えられない(uidを書き換えると、別のXアカウントに権限を渡せてしまうため)
  const input = { ...user, name: text(data, 'name'), is_ban: data.has('is_ban') ? 1 : 0 }
  if (user.id === currentUser(c).id && input.is_ban) return form(c, input, ['自分自身はBANできません'])
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET name = ?, is_ban = ?, lock_version = COALESCE(lock_version, 0) + 1, updated_at = ? WHERE id = ?').bind(input.name, input.is_ban, nowUtc(), user.id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE id = ? AND is_ban = 1)').bind(user.id),
  ])
  return redirectWith(c, '/users', 'notice', 'ユーザー情報を更新しました。')
})

users.post('/:id/ban', async (c) => {
  const user = await findUser(c)
  if (!user) return c.notFound()
  if (user.id === currentUser(c).id) return redirectWith(c, '/users', 'alert', '自分自身はBANできません。')
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET is_ban = 1, updated_at = ? WHERE id = ?').bind(nowUtc(), user.id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
  ])
  return redirectWith(c, '/users', 'notice', 'ユーザーをバンしました。')
})
