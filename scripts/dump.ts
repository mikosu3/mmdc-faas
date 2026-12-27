/** mysqldumpの出力を1行ずつ受け取り、D1用のSQLに変換する */

// 移行する列。旧users.auto_login_tokenはログイン情報なので移行しない。並びは外部キーの参照順
export const TABLES: Record<string, string[]> = {
  users: ['id', 'provider', 'uid', 'screen_name', 'name', 'is_admin', 'is_ban', 'lock_version', 'created_at', 'updated_at'],
  authors: ['id', 'name', 'disp_name', 'url', 'twitter', 'pixiv', 'nico', 'email', 'updated_by', 'lock_version', 'created_at', 'updated_at'],
  wanteds: ['id', 'file_name', 'folder_name', 'extension', 'lock_version', 'created_at', 'updated_at'],
  credits: ['id', 'wanted_id', 'name', 'distribution', 'url', 'description', 'updated_by', 'lock_version', 'created_at', 'updated_at'],
  authors_credits: ['id', 'credit_id', 'author_id'],
  credit_logs: ['id', 'user_id', 'credit_id', 'author_id', 'name', 'distribution', 'url', 'created_at', 'updated_at'],
  authors_credit_logs: ['id', 'credit_log_id', 'author_id'],
  videos: ['id', 'name', 'user_id', 'is_show', 'lock_version', 'created_at', 'updated_at'],
  emms: ['id', 'video_id', 'original_name', 'save_file_name', 'lock_version', 'created_at', 'updated_at'],
  mmd_objects: ['id', 'emm_id', 'file_name', 'folder_name', 'extension', 'full_path', 'lock_version', 'created_at', 'updated_at'],
  musts: ['id', 'video', 'name', 'author_name', 'category', 'created_at', 'updated_at'],
  infos: ['id', 'date', 'title', 'note', 'lock_version', 'created_at', 'updated_at'],
  histories: ['id', 'link', 'item', 'item_name', 'is_create', 'created_at', 'updated_at'],
}

type Value = string | number | null

const ESCAPES: Record<string, string> = { '0': '\0', n: '\n', r: '\r', t: '\t', b: '\b', Z: '\x1a' }

/** `(1,'a',NULL),(2,...)` を行に分解する */
export function parseRows(source: string, start = 0): Value[][] {
  const rows: Value[][] = []
  let i = start
  const fail = (): never => {
    throw new Error(`INSERT文を解析できません(${i}文字目): ${source.slice(i, i + 40)}`)
  }
  const skipSpace = () => {
    while (source[i] === ' ') i++
  }
  const readValue = (): Value => {
    if (source[i] === "'") {
      let out = ''
      for (i++; i < source.length; i++) {
        const char = source[i]!
        if (char === '\\') {
          const next = source[++i]!
          out += ESCAPES[next] ?? next
        } else if (char === "'") {
          if (source[i + 1] !== "'") {
            i++
            return out
          }
          out += "'"
          i++
        } else out += char
      }
      return fail()
    }
    const token = /[^,()\s]+/y
    token.lastIndex = i
    const raw = token.exec(source)?.[0] ?? fail()
    if (raw.toUpperCase() !== 'NULL' && !/^-?\d+(\.\d+)?$/.test(raw)) fail()
    i += raw.length
    return raw.toUpperCase() === 'NULL' ? null : Number(raw)
  }
  for (;;) {
    skipSpace()
    if (source[i] !== '(') fail()
    const row: Value[] = []
    do {
      i++
      skipSpace()
      row.push(readValue())
      skipSpace()
    } while (source[i] === ',')
    if (source[i] !== ')') fail()
    i++
    rows.push(row)
    skipSpace()
    if (source[i] === ';' || i >= source.length) return rows
    if (source[i] !== ',') fail()
    i++
  }
}

const quote = (value: Value) => (value === null ? 'NULL' : typeof value === 'number' ? String(value) : `'${value.replaceAll('\0', '').replaceAll("'", "''")}'`)

// D1の1文あたりの上限は100KB
const MAX_STATEMENT = 80_000
const encoder = new TextEncoder()

export class DumpConverter {
  counts: Record<string, number> = {}
  private columns: Record<string, string[]> = {}
  private creating: string | null = null
  private write: (table: string, sql: string) => void

  constructor(write: (table: string, sql: string) => void) {
    this.write = write
  }

  line(line: string) {
    const create = /^CREATE TABLE (?:IF NOT EXISTS )?`(\w+)`/.exec(line)
    if (create) {
      this.creating = create[1]!
      this.columns[this.creating] = []
      return
    }
    if (this.creating) {
      const column = /^\s+`(\w+)`/.exec(line)
      if (column) this.columns[this.creating]!.push(column[1]!)
      else if (line.startsWith(')')) this.creating = null
      return
    }
    const insert = /^INSERT INTO `(\w+)` (?:\(([^)]*)\) )?VALUES\s*/.exec(line)
    if (!insert) {
      if (/^INSERT /.test(line)) throw new Error(`対応していないINSERT文です: ${line.slice(0, 80)}`)
      return
    }
    const table = insert[1]!
    if (!Object.hasOwn(TABLES, table)) return
    const source = insert[2]?.split(',').map((name) => name.trim().replaceAll('`', '')) ?? this.columns[table]
    if (!source?.length) throw new Error(`${table}の列が分かりません。CREATE TABLE付きでダンプしてください。`)
    this.emit(table, source, parseRows(line, insert[0].length))
  }

  private emit(table: string, source: string[], rows: Value[][]) {
    const target = TABLES[table]!
    const indexes = target.map((column) => {
      const index = source.indexOf(column)
      if (index < 0) throw new Error(`${table}.${column}がダンプにありません。`)
      return index
    })
    const head = `INSERT INTO ${table} (${target.join(', ')}) VALUES\n`
    let values: string[] = []
    let size = 0
    const flush = () => {
      if (values.length > 0) this.write(table, `${head}${values.join(',\n')};\n`)
      values = []
      size = 0
    }
    for (const row of rows) {
      if (row.length !== source.length) throw new Error(`${table}の列数が一致しません。`)
      const sql = `(${indexes.map((index) => quote(row[index]!)).join(', ')})`
      const bytes = encoder.encode(sql).length + 2
      if (size + bytes > MAX_STATEMENT) flush()
      values.push(sql)
      size += bytes
    }
    flush()
    this.counts[table] = (this.counts[table] ?? 0) + rows.length
  }
}
