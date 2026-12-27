import type { Ctx } from '../env.ts'

export type Sort = { column: string; dir: 'asc' | 'desc' }
export type Listing<T> = { rows: T[]; total: number; page: number; perPage: number; sort: Sort; q: Record<string, string>; path: string }

type Options = {
  select: string
  from: string
  /** 常に付ける条件 */
  where?: string
  /** 検索パラメータ名 → 条件式。式の「?」は1つで、部分一致はcontains()を使う */
  filters: Record<string, string>
  /** 並べ替えに使える列名 → SQL式 */
  sorts: Record<string, string>
  defaultSort: string
  perPage?: number
}

// D1のLIKEパターンは50バイトまでで日本語だと十数文字しか検索できないため、instrを使う
export const contains = (column: string) => `instr(lower(${column}), lower(?)) > 0`

/** 旧ransackと同じ q[xxx] / page パラメータで一覧を取得する */
export async function search<T>(c: Ctx, options: Options): Promise<Listing<T>> {
  const { perPage = 30 } = options
  const q: Record<string, string> = {}
  const where = options.where ? [options.where] : []
  const binds: string[] = []
  for (const [key, condition] of Object.entries(options.filters)) {
    const value = c.req.query(`q[${key}]`)?.trim()
    if (!value) continue
    q[key] = value
    where.push(condition)
    binds.push(value)
  }
  const [column = '', dir] = (c.req.query('q[s]') ?? '').split(' ')
  const sort: Sort = Object.hasOwn(options.sorts, column) ? { column, dir: dir === 'desc' ? 'desc' : 'asc' } : { column: options.defaultSort, dir: 'asc' }
  const page = Math.min(Math.max(Number.parseInt(c.req.query('page') ?? '1', 10) || 1, 1), 1_000_000)
  const tail = `FROM ${options.from} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`
  const [rows, count] = await c.env.DB.batch<any>([
    c.env.DB.prepare(`SELECT ${options.select} ${tail} ORDER BY ${options.sorts[sort.column]} ${sort.dir}, 1 LIMIT ? OFFSET ?`).bind(...binds, perPage, (page - 1) * perPage),
    c.env.DB.prepare(`SELECT COUNT(*) AS n ${tail}`).bind(...binds),
  ])
  return { rows: rows!.results as T[], total: count!.results[0].n, page, perPage, sort, q, path: c.req.path }
}
