import type { CreditInput } from './validate.ts'
import { nowUtc } from './time.ts'

/** 未登録の作者を追加し、追加分だけ更新情報に載せる */
function ensureAuthors(db: D1Database, names: string, userId: number, now: string) {
  return [
    db.prepare(
      `INSERT INTO histories (link, item, item_name, is_create, created_at, updated_at)
       SELECT NULL, '作者', j.value, 1, ?2, ?2 FROM json_each(?1) j
        WHERE NOT EXISTS (SELECT 1 FROM authors a WHERE a.name = j.value) ORDER BY j.key`,
    ).bind(names, now),
    db.prepare(
      `INSERT INTO authors (name, disp_name, updated_by, lock_version, created_at, updated_at)
       SELECT j.value, j.value, ?2, 0, ?3, ?3 FROM json_each(?1) j WHERE true ORDER BY j.key ON CONFLICT DO NOTHING`,
    ).bind(names, userId, now),
    // 作者のIDはINSERT後でないと決まらないため、リンクは後から埋める
    db.prepare(
      `UPDATE histories SET link = '/authors/' || (SELECT a.id FROM authors a WHERE a.name = histories.item_name) || '/edit'
        WHERE link IS NULL AND item = '作者' AND created_at = ?`,
    ).bind(now),
  ]
}

const CREDIT_ID = '(SELECT id FROM credits WHERE wanted_id = ?1)'

function linkAuthors(db: D1Database, wantedId: number, names: string) {
  return db.prepare(
    `INSERT INTO authors_credits (credit_id, author_id)
     SELECT ${CREDIT_ID}, a.id FROM json_each(?2) j JOIN authors a ON a.name = j.value ORDER BY j.key`,
  ).bind(wantedId, names)
}

/** 変更後の内容を履歴に残し、更新情報に載せる。履歴の件数は貢献度ランキングにもなる */
function writeLog(db: D1Database, wantedId: number, userId: number, isCreate: boolean, now: string) {
  return [
    db.prepare(
      `INSERT INTO credit_logs (user_id, credit_id, name, distribution, url, created_at, updated_at)
       SELECT ?2, id, name, distribution, url, ?3, ?3 FROM credits WHERE wanted_id = ?1`,
    ).bind(wantedId, userId, now),
    db.prepare(
      `INSERT INTO authors_credit_logs (credit_log_id, author_id)
       SELECT (SELECT MAX(id) FROM credit_logs WHERE credit_id = ${CREDIT_ID}), author_id
         FROM authors_credits WHERE credit_id = ${CREDIT_ID} ORDER BY id`,
    ).bind(wantedId),
    db.prepare(
      `INSERT INTO histories (link, item, item_name, is_create, created_at, updated_at)
       SELECT '/credits/' || id || '/edit', 'クレジット', name, ?2, ?3, ?3 FROM credits WHERE wanted_id = ?1`,
    ).bind(wantedId, isCreate ? 1 : 0, now),
  ]
}

/** 登録済みのwantedに対して呼ぶとUNIQUE制約違反になる */
export async function createCredit(db: D1Database, wantedId: number, input: CreditInput, userId: number) {
  const now = nowUtc()
  const names = JSON.stringify(input.author_names)
  await db.batch([
    ...ensureAuthors(db, names, userId, now),
    db.prepare(
      `INSERT INTO credits (wanted_id, name, distribution, url, description, updated_by, lock_version, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?7)`,
    ).bind(wantedId, input.name, input.distribution, input.url, input.description, userId, now),
    linkAuthors(db, wantedId, names),
    ...writeLog(db, wantedId, userId, true, now),
  ])
}

export type Credit = { id: number; wanted_id: number; name: string; distribution: string; url: string | null; description: string | null; updated_by: number; updated_at: string }

/** 旧実装と同じく、作者だけの変更では更新者・履歴・ランキングを動かさない */
export async function updateCredit(db: D1Database, before: Credit, input: CreditInput, userId: number) {
  const now = nowUtc()
  const names = JSON.stringify(input.author_names)
  const changed =
    before.name !== input.name ||
    before.distribution !== input.distribution ||
    (before.url ?? '') !== input.url ||
    (before.description ?? '') !== input.description
  await db.batch([
    ...ensureAuthors(db, names, userId, now),
    db.prepare('DELETE FROM authors_credits WHERE credit_id = ?').bind(before.id),
    linkAuthors(db, before.wanted_id, names),
    ...(changed
      ? [
          db.prepare(
            `UPDATE credits SET name = ?, distribution = ?, url = ?, description = ?, updated_by = ?,
                    lock_version = COALESCE(lock_version, 0) + 1, updated_at = ? WHERE id = ?`,
          ).bind(input.name, input.distribution, input.url, input.description, userId, now, before.id),
          ...writeLog(db, before.wanted_id, userId, false, now),
        ]
      : []),
  ])
}

export function distributionUrl(id: string): string | null {
  if (/^(s|n)m[0-9]+$/.test(id)) return `https://www.nicovideo.jp/watch/${id}`
  if (/^im[0-9]+$/.test(id)) return `https://seiga.nicovideo.jp/seiga/${id}`
  if (/^td[0-9]+$/.test(id)) return `https://3d.nicovideo.jp/works/${id}`
  return null
}

export function thumbnailUrl(id: string): string | null {
  if (/^(s|n)m[0-9]+$/.test(id)) return `https://ext.nicovideo.jp/thumb/${id}`
  if (/^im[0-9]+$/.test(id)) return `https://ext.seiga.nicovideo.jp/thumb/${id}`
  if (/^td[0-9]+$/.test(id)) return `https://3d.nicovideo.jp/externals/widget?id=${id}`
  return null
}

type Log = { id: number; screen_name: string | null; created_at: string; name: string | null; distribution: string | null; url: string | null; authors: string }
export type Change = { label: string; before: string | null; after: string }
export type HistoryEntry = { id: number; screen_name: string | null; created_at: string; changes: Change[] }

const LOG_FIELDS: [string, (log: Log) => string][] = [
  ['名前', (log) => log.name ?? ''],
  ['作者名', (log) => (JSON.parse(log.authors) as (string | null)[]).map((name) => name ?? '(削除された作者)').join('、')],
  ['配布先ID', (log) => log.distribution ?? ''],
  ['URL', (log) => log.url ?? ''],
]

/**
 * 変更履歴を新しい順に返す。変更点は1つ前の記録との差分で、最初の記録ではbeforeがnullになる。
 * 備考と、作者だけの変更は旧版と同じく記録していない(後者は次の記録との差分に現れる)
 */
export async function getCreditHistory(db: D1Database, creditId: number): Promise<HistoryEntry[]> {
  const { results: logs } = await db.prepare(
    `SELECT l.id, l.created_at, l.name, l.distribution, l.url, u.screen_name,
            (SELECT json_group_array(name) FROM
              (SELECT a.name FROM authors_credit_logs al LEFT JOIN authors a ON a.id = al.author_id WHERE al.credit_log_id = l.id ORDER BY al.id)) AS authors
       FROM credit_logs l LEFT JOIN users u ON u.id = l.user_id WHERE l.credit_id = ? ORDER BY l.id`,
  ).bind(creditId).all<Log>()
  const entries = logs.map((log, index) => {
    const previous = logs[index - 1]
    const changes = LOG_FIELDS.flatMap(([label, read]): Change[] => {
      const after = read(log)
      if (!previous) return after === '' ? [] : [{ label, before: null, after }]
      const before = read(previous)
      return before === after ? [] : [{ label, before, after }]
    })
    return { id: log.id, screen_name: log.screen_name, created_at: log.created_at, changes }
  })
  return entries.reverse()
}
