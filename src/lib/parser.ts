import { Unzlib } from 'fflate'
import { SaxesParser } from 'saxes'
import { decodeSjis } from './sjis.ts'

export type MmdObject = { file_name: string; folder_name: string; extension: string; full_path: string }

/** 利用者のファイルが原因の解析エラー。messageは画面に表示される */
export class ParseError extends Error {}

const MAX_INFLATED = 100 * 1024 * 1024
const MPJ_HEADER = 36

/** 拡張子を小文字・ドット付きで返す */
export function extname(name: string): string {
  const base = name.slice(name.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  return dot > 0 && dot < base.length - 1 ? base.slice(dot).toLowerCase() : ''
}

/** パスからフォルダ名(直上のみ)・ファイル名・拡張子を取り出す。取れなければnull */
export function parsePath(raw: string): MmdObject | null {
  const path = raw.trim().replaceAll('\\', '/')
  const parts = path.split('/').filter((part) => part !== '')
  const file_name = parts.pop()
  if (!file_name) return null
  const dot = file_name.lastIndexOf('.')
  if (dot <= 0 || dot === file_name.length - 1) return null
  // フォルダなしの相対パスは旧実装(File.dirname)と同じく「.」とする
  const folder_name = parts.pop() ?? (path.startsWith('/') ? undefined : '.')
  if (!folder_name) return null
  return { file_name, folder_name, extension: file_name.slice(dot + 1), full_path: path }
}

function toObjects(paths: string[]): MmdObject[] {
  const found = new Map<string, MmdObject>()
  for (const path of paths) {
    const object = parsePath(path)
    if (!object) continue
    const key = `${object.folder_name}/${object.file_name}`.toLowerCase()
    if (!found.has(key)) found.set(key, object)
  }
  return [...found.values()]
}

/** MikuMikuEffectの.emm(Shift_JISのini形式) */
function parseEmm(bytes: Uint8Array): string[] {
  const paths: string[] = []
  let section = ''
  let known = false
  for (const raw of decodeSjis(bytes).split(/\r\n|\r|\n/)) {
    const line = raw.trim()
    if (line === '' || line.startsWith(';') || line.startsWith('#')) continue
    const header = /^\[([^\]]*)\]$/.exec(line)
    if (header) {
      section = header[1]!.trim()
      known ||= section === 'Object' || section === 'Effect'
      continue
    }
    const eq = line.indexOf('=')
    if (eq < 0 || (section !== 'Object' && section !== 'Effect')) continue
    const value = line.slice(eq + 1).trim().replace(/^"(.*)"$/, '$1')
    if (value !== '' && !/^(none|true|false)$/i.test(value)) paths.push(value)
  }
  if (!known) throw new ParseError('emmファイルとして読み取れませんでした。')
  return paths
}

/** MikuMikuMovingのプロジェクトXML。モーション等で巨大になり得るためストリームで読む */
class MmmReader {
  paths: string[] = []
  private hasProject = false
  private stack: string[] = []
  private text = ''
  private decoder: TextDecoder | undefined
  private parser = new SaxesParser()

  constructor() {
    this.parser.on('error', (error) => {
      throw error
    })
    this.parser.on('opentag', (tag) => {
      this.stack.push(tag.name)
      this.text = ''
      if (this.stack.length === 1 && tag.name === 'MMProject') this.hasProject = true
    })
    this.parser.on('text', (text) => {
      if (this.inFile()) this.text += text
    })
    this.parser.on('cdata', (text) => {
      if (this.inFile()) this.text += text
    })
    this.parser.on('closetag', () => {
      if (this.inFile() && this.text.trim() !== '') this.paths.push(this.text)
      this.stack.pop()
    })
  }

  private inFile(): boolean {
    return this.stack.length === 4 && /^MMProject\/Models\/(Model|Accessory|Effect)\/File$/.test(this.stack.join('/'))
  }

  write(chunk: Uint8Array, final: boolean) {
    if (!this.decoder) {
      const head = new TextDecoder('latin1').decode(chunk.subarray(0, 200))
      this.decoder = new TextDecoder(/encoding=["'](shift_jis|windows-31j)["']/i.test(head) ? 'shift_jis' : 'utf-8')
    }
    this.parser.write(this.decoder.decode(chunk, { stream: !final }))
    if (!final) return
    this.parser.close()
    if (!this.hasProject) throw new ParseError('MikuMikuMovingのプロジェクトとして読み取れませんでした。')
  }
}

function* chunks(bytes: Uint8Array, size: number): Generator<[Uint8Array, boolean]> {
  for (let i = 0; i < bytes.length; i += size) yield [bytes.subarray(i, i + size), i + size >= bytes.length]
}

function parseXml(bytes: Uint8Array): string[] {
  const reader = new MmmReader()
  for (const [chunk, final] of chunks(bytes, 256 * 1024)) reader.write(chunk, final)
  return reader.paths
}

/** .mpjは36バイトのヘッダーに続くzlib圧縮されたXML */
function parseMpj(bytes: Uint8Array): string[] {
  const reader = new MmmReader()
  let total = 0
  let done = false
  const inflate = new Unzlib((data, final) => {
    if (done) return
    total += data.length
    if (total > MAX_INFLATED) throw new ParseError('展開後のファイルサイズが大きすぎます。')
    if (data.length > 0 || final) reader.write(data, final)
    done = final
  })
  for (const [chunk, final] of chunks(bytes.subarray(MPJ_HEADER), 16 * 1024)) inflate.push(chunk, final)
  if (!done) throw new ParseError('ファイルが途中で切れています。')
  return reader.paths
}

export const SUPPORTED_EXTENSIONS = ['.emm', '.xml', '.mpj']

/** アップロードされたファイルから使用モデル等の一覧を取り出す */
export function parseUpload(name: string, bytes: Uint8Array): MmdObject[] {
  const ext = extname(name)
  if (!SUPPORTED_EXTENSIONS.includes(ext)) throw new ParseError('対応していない拡張子です。')
  if (bytes.length === 0) throw new ParseError('ファイルが空です。')
  try {
    return toObjects(ext === '.emm' ? parseEmm(bytes) : ext === '.xml' ? parseXml(bytes) : parseMpj(bytes))
  } catch (error) {
    if (error instanceof ParseError) throw error
    throw new ParseError('ファイルが壊れているか、対応していない形式です。')
  }
}
