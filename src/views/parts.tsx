import type { Child } from 'hono/jsx'
import type { Listing } from '../lib/search.ts'
import { formatJst } from '../lib/time.ts'

export const number = (value: number) => value.toLocaleString('en-US')

export function truncate(value: string | null, max: number): string {
  const chars = [...(value ?? '')]
  return chars.length > max ? `${chars.slice(0, max - 3).join('')}...` : chars.join('')
}

export const Icon = ({ name }: { name: string }) => <span class={`bi bi-${name}`} aria-hidden="true" />

export const External = ({ href, title, children }: { href: string; title?: string; children?: Child }) => (
  <a href={href} title={title} target="_blank" rel="noopener noreferrer">
    {children}
  </a>
)

export const xUrl = (screenName: string) => `https://x.com/${encodeURIComponent(screenName)}`

export const PageHeader = ({ title, small, back, children }: { title: string; small?: string; back?: string; children?: Child }) => (
  <div class="page-header">
    {back && (
      <a href={back} class="btn btn-outline-secondary">
        <Icon name="card-list" /> 戻る
      </a>
    )}
    {children}
    <h1>
      {title} {small && <small>{small}</small>}
    </h1>
  </div>
)

export const ErrorList = ({ errors }: { errors: string[] }) =>
  errors.length > 0 ? (
    <div class="alert alert-danger" role="alert">
      <h4>入力エラーがあります:</h4>
      <ul>
        {errors.map((error) => (
          <li>{error}</li>
        ))}
      </ul>
    </div>
  ) : null

export const Row = ({ label, name, children }: { label: string; name?: string; children?: Child }) => (
  <div class="row mb-3">
    <label class="col-md-2 col-form-label text-md-end" for={name}>
      {label}
    </label>
    <div class="col-md-10">{children}</div>
  </div>
)

type FieldProps = { label: string; name: string; value: string | null | undefined; max?: number; placeholder?: string; type?: string }

export const Field = ({ label, name, value, max, placeholder, type = 'text' }: FieldProps) => (
  <Row label={label} name={name}>
    <input type={type} id={name} name={name} value={value ?? ''} maxlength={max} placeholder={placeholder} class="form-control" />
  </Row>
)

export const Submit = ({ label }: { label: string }) => (
  <div class="row mb-3">
    <div class="offset-md-2 col-md-10">
      <button type="submit" class="btn btn-primary">
        {label}
      </button>
    </div>
  </div>
)

export const LastUpdate = ({ screenName, at }: { screenName: string | null; at: string }) => (
  <Row label="最終更新者">
    {screenName && <External href={xUrl(screenName)}>@{screenName}</External>}
    <br />
    <span class="small">{formatJst(at)}</span>
  </Row>
)

function listUrl(list: Listing<unknown>, change: { page?: number; sort?: string }): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(list.q)) params.set(`q[${key}]`, value)
  params.set('q[s]', change.sort ?? `${list.sort.column} ${list.sort.dir}`)
  if (change.page && change.page > 1) params.set('page', String(change.page))
  return `${list.path}?${params}`
}

export function SortLink({ list, column, label }: { list: Listing<unknown>; column: string; label: string }) {
  const active = list.sort.column === column
  return (
    <a href={listUrl(list, { sort: `${column} ${active && list.sort.dir === 'asc' ? 'desc' : 'asc'}` })}>
      {label}
      {active && (list.sort.dir === 'asc' ? ' ▲' : ' ▼')}
    </a>
  )
}

export function Count({ list }: { list: Listing<unknown> }) {
  const offset = (list.page - 1) * list.perPage
  return (
    <div class="text-end">
      {list.rows.length > 0 && `${offset + 1}〜${offset + list.rows.length}件 / `}
      {list.total}件
    </div>
  )
}

export function Pagination({ list }: { list: Listing<unknown> }) {
  const last = Math.ceil(list.total / list.perPage)
  if (last <= 1) return null
  const { page } = list
  const from = Math.max(1, page - 4)
  const to = Math.min(last, page + 4)
  const pages = Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
  const link = (target: number, label: string, title: string) => (
    <li class="page-item">
      <a class="page-link" href={listUrl(list, { page: target })} aria-label={title}>
        {label}
      </a>
    </li>
  )
  const gap = (
    <li class="page-item disabled">
      <span class="page-link">...</span>
    </li>
  )
  return (
    <ul class="pagination">
      {page > 1 && link(1, '«', '最初のページ')}
      {page > 1 && link(Math.min(page - 1, last), '‹', '前のページ')}
      {from > 1 && gap}
      {pages.map((p) =>
        p === page ? (
          <li class="page-item active">
            <span class="page-link">{p}</span>
          </li>
        ) : (
          link(p, String(p), `${p}ページ`)
        ),
      )}
      {to < last && gap}
      {page < last && link(page + 1, '›', '次のページ')}
      {page < last && link(last, '»', '最後のページ')}
    </ul>
  )
}

export function SearchForm({ list, fields, children }: { list: Listing<unknown>; fields: { key: string; label: string }[]; children?: Child }) {
  const pairs = Array.from({ length: Math.ceil(fields.length / 2) }, (_, i) => fields.slice(i * 2, i * 2 + 2))
  return (
    <form action={list.path} method="get">
      <div class="card mb-3">
        <div class="card-header">
          <Icon name="search" /> 検索条件
        </div>
        <div class="card-body">
          {pairs.map((pair) => (
            <div class="row mb-3">
              {pair.map(({ key, label }) => (
                <>
                  <label class="col-md-2 col-form-label text-md-end" for={`q_${key}`}>
                    {label}
                  </label>
                  <div class="col-md-3">
                    <input type="text" id={`q_${key}`} name={`q[${key}]`} value={list.q[key] ?? ''} class="form-control" />
                  </div>
                </>
              ))}
            </div>
          ))}
          {children}
          <div class="row mb-3">
            <div class="col-md-4 offset-md-2">
              <button type="submit" class="btn btn-primary">
                検索
              </button>{' '}
              <a href={list.path} class="btn btn-outline-secondary">
                リセット
              </a>
            </div>
          </div>
        </div>
      </div>
    </form>
  )
}
