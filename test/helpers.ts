import { applyD1Migrations } from 'cloudflare:test'
import { env as rawEnv } from 'cloudflare:workers'
import { strToU8, zlibSync } from 'fflate'
import app from '../src/index.tsx'
import type { Bindings } from '../src/env.ts'
import { hashToken } from '../src/lib/session.ts'
import { encodeSjis } from '../src/lib/sjis.ts'

export const env = rawEnv as unknown as Bindings & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1]; TEST_FIXTURES: Record<string, string> }
export const ORIGIN = 'https://mmdc.test'

const TABLES = 'sessions histories infos musts mmd_objects emms videos authors_credit_logs credit_logs authors_credits credits wanteds authors users'.split(' ')

export async function resetDb() {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  // mustsのうち、マイグレーションで登録した行(id = 1000)は残す
  await env.DB.batch(TABLES.map((table) => env.DB.prepare(`DELETE FROM ${table}${table === 'musts' ? " WHERE id <> 1000" : ''}`)))
}

export const all = async <T = any>(sql: string, ...binds: unknown[]) => (await env.DB.prepare(sql).bind(...binds).all<T>()).results
export const count = async (table: string) => (await all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))[0]!.n

let sequence = 0
export type Client = { id: number; get: (path: string) => Promise<Response>; post: (path: string, body?: Body, origin?: string | null) => Promise<Response> }
type Body = Record<string, string | string[]> | FormData

function client(id: number, cookie: string): Client {
  const request = async (path: string, init: RequestInit & { headers: Record<string, string> }) => app.request(`${ORIGIN}${path}`, init, env)
  return {
    id,
    get: (path) => request(path, { headers: { Cookie: cookie } }),
    post: (path, body = {}, origin = ORIGIN) => {
      const headers: Record<string, string> = { Cookie: cookie }
      if (origin) headers.Origin = origin
      const data = body instanceof FormData ? body : new URLSearchParams(Object.entries(body).flatMap(([key, value]) => [value].flat().map((v) => [key, v])))
      return request(path, { method: 'POST', headers, body: data })
    },
  }
}

export const guest = () => client(0, '')

export async function login(options: { admin?: boolean } = {}): Promise<Client> {
  const n = ++sequence
  const [user] = await all<{ id: number }>(
    `INSERT INTO users (provider, uid, screen_name, name, is_admin, created_at, updated_at) VALUES ('twitter', ?, ?, ?, ?, '2018-01-01 00:00:00', '2018-01-01 00:00:00') RETURNING id`,
    `uid${n}`,
    `user${n}`,
    `ユーザー${n}`,
    options.admin ? 1 : 0,
  )
  const token = `token${n}`
  await all('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)', await hashToken(token), user!.id, Math.floor(Date.now() / 1000) + 14 * 86400)
  return client(user!.id, `mmdc_session=${token}`)
}

export async function createWanted(file = 'a.pmx', folder = 'フォルダ'): Promise<number> {
  const [row] = await all<{ id: number }>(
    `INSERT INTO wanteds (file_name, folder_name, extension, created_at, updated_at) VALUES (?, ?, 'pmx', '2018-01-01 00:00:00', '2018-01-01 00:00:00') RETURNING id`,
    file,
    folder,
  )
  return row!.id
}

/** test/fixtures のファイルを読む */
export function fixture(name: string): Uint8Array {
  const base64 = env.TEST_FIXTURES[name]
  if (base64 === undefined) throw new Error(`test/fixtures/${name} がありません`)
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
}

export const emmBytes = (...paths: string[]) => encodeSjis(`[Info]\r\nVersion = 3\r\n\r\n[Object]\r\n${paths.map((path, i) => `Pmd${i + 1} = ${path}`).join('\r\n')}\r\n\r\n[Effect]\r\nDefault = none\r\nPmd1.show = true\r\n`)

/** MikuMikuMovingのプロジェクト。Modelsの外にあるFileは無視されるべきもの */
export const project = (models: string) => `\uFEFF<?xml version="1.0" encoding="utf-8"?><MMProject><Models>${models}</Models><Other><File>C:\\x\\ng.pmx</File></Other></MMProject>`
export const mpj = (xml: string) => new Uint8Array([...new Uint8Array(36), ...zlibSync(strToU8(xml))])

/** 拡張子に応じてモデル・アクセサリ・エフェクトの要素にする */
const mmmProject = (paths: string[]) =>
  project(
    paths
      .map((path) => {
        const tag = path.endsWith('.x') ? 'Accessory' : path.endsWith('.fx') ? 'Effect' : 'Model'
        return `<${tag}><File>${path}</File></${tag}>`
      })
      .join(''),
  )
export const xmlBytes = (...paths: string[]) => strToU8(mmmProject(paths))
export const mpjBytes = (...paths: string[]) => mpj(mmmProject(paths))

export function uploadForm(name: string, files: Record<string, Uint8Array>): FormData {
  const form = new FormData()
  form.set('name', name)
  for (const [filename, bytes] of Object.entries(files)) form.append('file', new File([bytes as Uint8Array<ArrayBuffer>], filename))
  return form
}
