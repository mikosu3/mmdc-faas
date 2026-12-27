// 使い方: npm run convert-dump -- <mysqldumpの.sql> [出力先ディレクトリ]
import { createReadStream, createWriteStream, mkdirSync, type WriteStream } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { finished } from 'node:stream/promises'
import { DumpConverter, TABLES } from './dump.ts'

const [input, outDir = 'dump/d1'] = process.argv.slice(2)
if (!input) {
  console.error('使い方: npm run convert-dump -- <mysqldumpの.sql> [出力先ディレクトリ]')
  process.exit(1)
}
mkdirSync(outDir, { recursive: true })

// 外部キーの参照順に流せるよう、テーブルごとに連番のファイルへ分ける
const streams: Record<string, WriteStream> = {}
const order = Object.keys(TABLES)
const converter = new DumpConverter((table, sql) => {
  const name = `${String(order.indexOf(table) + 1).padStart(2, '0')}_${table}.sql`
  streams[table] ??= createWriteStream(join(outDir, name))
  streams[table].write(sql)
})
// mysqldumpの文字列中の改行はエスケープされるので、INSERT文は必ず1行に収まる
for await (const line of createInterface({ input: createReadStream(input, 'utf8'), crlfDelay: Infinity })) converter.line(line)
for (const stream of Object.values(streams)) stream.end()
await Promise.all(Object.values(streams).map((stream) => finished(stream)))

for (const table of order) console.log(`${table}: ${converter.counts[table] ?? 0}件`)
console.log(`${outDir} に出力しました。`)
