import { strToU8, zipSync } from 'fflate'
import { extname, type MmdObject } from './parser.ts'
import { encodeSjis } from './sjis.ts'
import { nowUtc } from './time.ts'

export type ParsedFile = { name: string; objects: MmdObject[] }

/** この人数以上が同じファイルを使っていたらwantedに載せる */
const WANTED_USERS = 3

const JOIN_CREDITS = `
  JOIN mmd_objects m ON m.emm_id = e.id
  LEFT JOIN wanteds w ON w.file_name = m.file_name AND w.folder_name = m.folder_name AND w.extension = m.extension
  LEFT JOIN credits c ON c.wanted_id = w.id`

/** ファイルの解析結果を登録する(ファイル自体は保存しない)。1回のbatchなので途中まで登録されることはない */
export async function registerVideo(db: D1Database, userId: number, name: string, files: ParsedFile[]) {
  const now = nowUtc()
  // save_file_nameは旧版の保存ファイル名の列。今はbatch内で登録したemmを引き当てるキーとして使う
  const saved = files.map((file) => ({ ...file, key: `${userId}_${crypto.randomUUID()}${extname(file.name)}` }))
  const keys = JSON.stringify(saved.map((file) => file.key))
  await db.batch([
    db.prepare('INSERT INTO videos (name, user_id, is_show, lock_version, created_at, updated_at) VALUES (?1, ?2, 1, 0, ?3, ?3)').bind(name, userId, now),
    db.prepare(
      `INSERT INTO emms (video_id, original_name, save_file_name, lock_version, created_at, updated_at)
       SELECT (SELECT MAX(id) FROM videos WHERE user_id = ?1), j.value ->> 'name', j.value ->> 'key', 0, ?3, ?3
         FROM json_each(?2) j ORDER BY j.key`,
    ).bind(userId, JSON.stringify(saved.map(({ key, name }) => ({ key, name }))), now),
    // D1は1文あたりのバインド数が100までなので、行はJSONでまとめて渡す
    ...objectChunks(saved).map((json) =>
      db.prepare(
        `INSERT INTO mmd_objects (emm_id, file_name, folder_name, extension, full_path, lock_version, created_at, updated_at)
         SELECT e.id, j.value ->> 'file_name', j.value ->> 'folder_name', j.value ->> 'extension', j.value ->> 'full_path', 0, ?2, ?2
           FROM json_each(?1) j JOIN emms e ON e.save_file_name = j.value ->> 'key' ORDER BY j.key`,
      ).bind(json, now),
    ),
    db.prepare(
      `INSERT INTO wanteds (file_name, folder_name, extension, lock_version, created_at, updated_at)
       SELECT m.file_name, m.folder_name, m.extension, 0, ?2, ?2
         FROM mmd_objects m JOIN emms e ON e.id = m.emm_id
        WHERE e.save_file_name IN (SELECT value FROM json_each(?1))
          AND NOT EXISTS (SELECT 1 FROM wanteds w WHERE w.file_name = m.file_name AND w.folder_name = m.folder_name)
          AND (SELECT COUNT(DISTINCT v.user_id)
                 FROM mmd_objects o JOIN emms oe ON oe.id = o.emm_id JOIN videos v ON v.id = oe.video_id
                WHERE o.file_name = m.file_name AND o.folder_name = m.folder_name) >= ${WANTED_USERS}
        GROUP BY m.file_name, m.folder_name`,
    ).bind(keys, now),
    db.prepare(
      `INSERT INTO histories (link, item, item_name, is_create, created_at, updated_at)
       SELECT DISTINCT '/credits/new/' || w.id, 'Wanted', w.file_name, 1, ?2, ?2
         FROM wanteds w JOIN mmd_objects m ON m.file_name = w.file_name AND m.folder_name = w.folder_name
         JOIN emms e ON e.id = m.emm_id
        WHERE w.created_at = ?2 AND e.save_file_name IN (SELECT value FROM json_each(?1))`,
    ).bind(keys, now),
  ])
}

function objectChunks(files: (ParsedFile & { key: string })[]): string[] {
  const rows = files.flatMap((file) => file.objects.map((object) => ({ key: file.key, ...object })))
  const chunks: string[] = []
  for (let i = 0; i < rows.length; i += 1000) chunks.push(JSON.stringify(rows.slice(i, i + 1000)))
  return chunks
}

export type Totals = { total: number; resolveds: number; wants: number; yets: number }

/** 使用ファイルの解決状況を、動画ごと(重複除去)またはemmごとに集計する */
export async function getTotals(db: D1Database, by: 'video_id' | 'id', ids: number[]): Promise<Map<number, Totals>> {
  const { results } = await db.prepare(
    `SELECT id, COUNT(*) AS total, SUM(credit_id IS NOT NULL) AS resolveds,
            SUM(wanted_id IS NOT NULL AND credit_id IS NULL) AS wants, SUM(wanted_id IS NULL) AS yets
       FROM (SELECT DISTINCT e.${by} AS id, m.file_name, m.folder_name, m.extension, w.id AS wanted_id, c.id AS credit_id
               FROM emms e ${JOIN_CREDITS} WHERE e.${by} IN (SELECT value FROM json_each(?)))
      GROUP BY id`,
  ).bind(JSON.stringify(ids)).all<Totals & { id: number }>()
  return new Map(results.map((row) => [row.id, row]))
}

export type EmmDetail = { folder_name: string; file_name: string; wanted_id: number | null; credit_id: number | null }

export async function getEmmDetails(db: D1Database, emmId: number): Promise<EmmDetail[]> {
  const { results } = await db.prepare(
    `SELECT m.folder_name, m.file_name, w.id AS wanted_id, c.id AS credit_id FROM emms e ${JOIN_CREDITS} WHERE e.id = ? ORDER BY m.id`,
  ).bind(emmId).all<EmmDetail>()
  return results
}

const csvField = (value: string | null) => {
  const text = value ?? ''
  return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/** credit.csv(MS932)とtree.txt(コンテンツツリー登録用)のzipを作る */
export async function buildCreditZip(db: D1Database, videoId: number): Promise<Uint8Array> {
  const [emms, objects, tree, allMusts] = (await db.batch<any>([
    db.prepare('SELECT original_name FROM emms WHERE video_id = ?').bind(videoId),
    db.prepare(
      `SELECT DISTINCT COALESCE(c.name, m.file_name) AS model_name,
              (SELECT group_concat(disp_name, '/') FROM
                (SELECT DISTINCT a.disp_name FROM authors_credits ac JOIN authors a ON a.id = ac.author_id
                  WHERE ac.credit_id = c.id ORDER BY a.disp_name)) AS disp_name,
              c.distribution, m.extension, c.id IS NOT NULL AS resolved
         FROM emms e ${JOIN_CREDITS} WHERE e.video_id = ? ORDER BY m.extension, model_name`,
    ).bind(videoId),
    db.prepare(
      `SELECT DISTINCT c.distribution FROM emms e ${JOIN_CREDITS}
        WHERE e.video_id = ? AND c.distribution <> '' ORDER BY c.distribution`,
    ).bind(videoId),
    db.prepare(
      `SELECT must.*, EXISTS (SELECT 1 FROM emms e ${JOIN_CREDITS}
                WHERE e.video_id = ? AND must.url_keyword <> '' AND instr(lower(c.url), lower(must.url_keyword)) > 0) AS url_used
         FROM musts must ORDER BY must.category = 'uploader', must.id`,
    ).bind(videoId),
  ])).map((result) => result.results) as [
    { original_name: string }[],
    { model_name: string; disp_name: string | null; distribution: string | null; extension: string; resolved: number }[],
    { distribution: string }[],
    { name: string; author_name: string; video: string; category: string; url_used: number }[],
  ]
  // 使用ツール(MMD/MMM)と、配布先のアップローダーに応じた必須クレジット
  const categories = new Set(['all', ...emms.map((emm) => (extname(emm.original_name) === '.emm' ? 'mmd' : 'mmm'))])
  const musts = allMusts.filter((must) => (must.category === 'uploader' ? must.url_used : categories.has(must.category)))

  const lines = [
    ['名前', '作者', '配布先', '拡張子', 'ステータス'],
    ...musts.map((must) => [must.name, must.author_name, must.video, '', '○']),
    ...objects.map((row) => [row.model_name, row.disp_name, row.distribution, row.extension, row.resolved ? '○' : '×']),
  ]
  const csv = lines.map((line) => `${line.map(csvField).join(',')}\n`).join('')

  // コンテンツツリーの登録欄に合わせて10件ずつ改行する
  const ids = [...musts.map((must) => must.video), ...tree.map((row) => row.distribution)]
  const rows: string[] = []
  for (let i = 0; i < ids.length; i += 10) rows.push(ids.slice(i, i + 10).join(' '))

  return zipSync({ 'credit.csv': encodeSjis(csv), 'tree.txt': strToU8(rows.join('\n')) })
}
