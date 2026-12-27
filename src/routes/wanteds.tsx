import { Hono } from 'hono'
import type { AppEnv } from '../env.ts'
import { contains, search } from '../lib/search.ts'
import { render } from '../views/layout.tsx'
import { Count, PageHeader, Pagination, SearchForm, SortLink } from '../views/parts.tsx'

export const wanteds = new Hono<AppEnv>()

wanteds.get('/', async (c) => {
  const list = await search<{ id: number; folder_name: string; file_name: string; extension: string }>(c, {
    select: 'w.*',
    from: 'wanteds w',
    where: 'NOT EXISTS (SELECT 1 FROM credits c WHERE c.wanted_id = w.id)',
    filters: { folder_name_cont: contains('w.folder_name'), file_name_cont: contains('w.file_name'), extension_eq: 'w.extension = ?' },
    sorts: { folder_name: 'w.folder_name', file_name: 'w.file_name', extension: 'w.extension' },
    defaultSort: 'folder_name',
  })
  return render(
    c,
    <>
      <PageHeader title="Wanted!" small="情報提供を求めるモデル情報です" />
      <SearchForm
        list={list}
        fields={[
          { key: 'folder_name_cont', label: 'フォルダ名' },
          { key: 'file_name_cont', label: 'ファイル名' },
          { key: 'extension_eq', label: '拡張子' },
        ]}
      />
      <Count list={list} />
      <div class="table-responsive">
        <table class="table table-striped table-bordered table-hover">
          <thead>
            <tr>
              <th>
                <SortLink list={list} column="folder_name" label="フォルダ名" />
              </th>
              <th>
                <SortLink list={list} column="file_name" label="ファイル名" />
              </th>
              <th>
                <SortLink list={list} column="extension" label="拡張子" />
              </th>
            </tr>
          </thead>
          <tbody>
            {list.rows.map((wanted) => (
              <tr>
                <td>{wanted.folder_name}</td>
                <td>
                  <a href={`/credits/new/${wanted.id}`}>{wanted.file_name}</a>
                </td>
                <td>{wanted.extension}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination list={list} />
    </>,
  )
})
