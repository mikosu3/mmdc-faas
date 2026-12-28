import { Zlib, strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import { parsePath, parseUpload } from '../src/lib/parser.ts'
import { formatNote } from '../src/lib/sanitize.ts'
import { decodeSjis, encodeSjis } from '../src/lib/sjis.ts'
import { formatJst, startOfTodayUtc } from '../src/lib/time.ts'
import { type AuthorInput, type CreditInput, validateAuthor, validateCredit, validateVideoName } from '../src/lib/validate.ts'
import { emmBytes, fixture, mpj, project } from './helpers.ts'

const files = (name: string, bytes: Uint8Array) => parseUpload(name, bytes).map((object) => `${object.folder_name}|${object.file_name}|${object.extension}`)

describe('emm解析', () => {
  it('ObjectとEffectからパスを取り出し、none/true/falseを除くこと', () => {
    expect(files('a.emm', emmBytes('UserFile\\Model\\初音ミク\\ミク.pmd', 'C:\\表示\\ソ#1.x'))).toEqual(['初音ミク|ミク.pmd|pmd', '表示|ソ#1.x|x'])
  })
  it('同じemm内の重複は大文字小文字を区別せず1件にすること', () => {
    expect(files('a.emm', emmBytes('m\\A.pmx', 'm\\a.PMX', 'n\\a.pmx'))).toHaveLength(2)
  })
  it('値に「;」や「=」を含むパスを途中で切らないこと', () => {
    expect(files('a.emm', emmBytes('m;1\\a=b.pmx'))).toEqual(['m;1|a=b.pmx|pmx'])
  })
  it('emmではない内容・空・未対応の拡張子はエラーにすること', () => {
    expect(() => files('a.emm', encodeSjis('hello'))).toThrow('emmファイルとして')
    expect(() => files('a.emm', new Uint8Array())).toThrow('空')
    for (const name of ['a.txt', 'emm', 'a.']) expect(() => files(name, emmBytes('m\\a.x'))).toThrow('拡張子')
  })
  it('パスの境界条件', () => {
    expect(parsePath('a.pmx')?.folder_name).toBe('.')
    expect(parsePath('/a.pmx')).toBeNull()
    expect(parsePath('m\\.pmx')).toBeNull()
    expect(parsePath('m\\noext')).toBeNull()
    expect(parsePath('\\')).toBeNull()
  })
  it('ファイルとして扱えないパスだけを除くこと', () => {
    expect(files('a.emm', emmBytes('m\\noext', 'm\\a.pmx'))).toEqual(['m|a.pmx|pmx'])
  })
})

describe('MMMプロジェクト解析', () => {
  const xml = project('<Model><File>C:\\m\\a&amp;b.pmx</File></Model><Accessory><File>C:\\acc\\s.x</File></Accessory><Accessory><File/></Accessory><Effect><File><![CDATA[C:\\fx\\e.fx]]></File></Effect>')
  const expected = ['m|a&b.pmx|pmx', 'acc|s.x|x', 'fx|e.fx|fx']
  it('xmlを読めること(要素が1個だけでも)', () => expect(files('p.xml', strToU8(xml))).toEqual(expected))
  it('mpjを読めること', () => expect(files('p.MPJ', mpj(xml))).toEqual(expected))
  it('分割境界をまたぐ大きなmpjを読めること', () => {
    const many = Array.from({ length: 20000 }, (_, i) => `<Model><File>C:\\フォルダ${i}\\モデル${i}.pmx</File></Model>`).join('')
    const result = files('p.mpj', mpj(project(many)))
    expect(result).toHaveLength(20000)
    expect(result.at(-1)).toBe('フォルダ19999|モデル19999.pmx|pmx')
  })
  it('Shift_JISのxmlを読めること', () => {
    const sjis = encodeSjis('<?xml version="1.0" encoding="Shift_JIS"?><MMProject><Models><Model><File>C:\\表示\\ソ.pmx</File></Model></Models></MMProject>')
    expect(files('p.xml', sjis)).toEqual(['表示|ソ.pmx|pmx'])
  })
  it('展開すると極端に大きくなるmpjを拒否すること', () => {
    const parts: Uint8Array[] = [new Uint8Array(36)]
    const zlib = new Zlib({ level: 1 }, (data) => parts.push(data))
    zlib.push(strToU8('<MMProject>'))
    const blank = new Uint8Array(1024 * 1024).fill(0x20)
    for (let i = 0; i < 101; i++) zlib.push(blank)
    zlib.push(strToU8('</MMProject>'), true)
    const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
    let offset = 0
    for (const part of parts) {
      bytes.set(part, offset)
      offset += part.length
    }
    expect(bytes.length).toBeLessThan(2 * 1024 * 1024)
    expect(() => files('p.mpj', bytes)).toThrow('大きすぎます')
  })
  it('壊れたファイルはエラーにすること', () => {
    expect(() => files('p.xml', strToU8('<MMProject><Models>'))).toThrow()
    expect(() => files('p.xml', strToU8('<Foo/>'))).toThrow('MikuMikuMoving')
    expect(() => files('p.mpj', mpj(xml).slice(0, 60))).toThrow()
    expect(() => files('p.mpj', new Uint8Array(10))).toThrow()
  })
})

describe('実物と同じ構造のファイル', () => {
  it('sample.emm: ObjectとEffectだけを、重複を除いて取り出すこと', () => {
    expect(files('sample.emm', fixture('sample.emm'))).toEqual([
      '架空モデルＡ_v1.0|表示ソフト.pmx|pmx',
      'テスト背景|教室#1.x|x',
      'ﾃｽﾄ・ﾛﾎﾞ ver1.2【配布用】|ﾛﾎﾞ(軽量版).pmd|pmd',
      'TestGlow_v1|TestGlow.x|x',
      'TestToon|toon.fx|fx',
      'TestToon|Shadow.fx|fx',
    ])
  })
  it.each(['single.xml', 'single.mpj'])('%s: 種類ごとに1個だけでも取り出すこと', (name) => {
    expect(files(name, fixture(name))).toEqual(['TestBloom_v0_5|TestBloom.x|x', '架空の車&バス|赤い車(ナンバー付き).pmx|pmx', '標準|標準.fx|fx'])
  })
  it.each(['multi.xml', 'multi.mpj'])('%s: 複数でも、重複を除いて取り出すこと', (name) => {
    expect(files(name, fixture(name))).toEqual(['架空モデルＢ|モデルＢ_私服.pmx|pmx', '架空モデルＢ|モデルＢ_制服.pmx|pmx', '本殿|01_天井.x|x'])
  })
})

describe('Shift_JIS', () => {
  it('MS932へ変換できること', () => {
    expect([...encodeSjis('表○×①髙ｱ')]).toEqual([0x95, 0x5c, 0x81, 0x9b, 0x81, 0x7e, 0x87, 0x40, 0xfb, 0xfc, 0xb1])
    expect(decodeSjis(encodeSjis('名前,作者〜😀'))).toBe('名前,作者～?')
  })
})

describe('バリデーション', () => {
  const author = (input: Partial<AuthorInput>) => validateAuthor({ name: 'a', disp_name: '', url: '', twitter: '', pixiv: '', nico: '', email: '', ...input }).length === 0
  const credit = (input: Partial<CreditInput>) => validateCredit({ name: 'a', distribution: '', url: '', description: '', author_names: ['x'], ...input }).length === 0
  const url = (n: number) => `http://${'a'.repeat(n)}.jp`
  it.each<[boolean, Partial<AuthorInput>]>([
    [true, {}],
    [false, { name: '' }],
    [true, { name: 'あ'.repeat(100) }],
    [false, { name: 'a'.repeat(101) }],
    [true, { disp_name: 'a'.repeat(200) }],
    [false, { disp_name: 'a'.repeat(201) }],
    [false, { nico: 'aaa' }],
    [false, { nico: '0' }],
    [true, { nico: '1'.repeat(20) }],
    [false, { nico: '1'.repeat(21) }],
    [false, { pixiv: 'aaa' }],
    [true, { pixiv: '1'.repeat(20) }],
    [false, { pixiv: '1'.repeat(21) }],
    [false, { url: 'javascript:alert(1)//\nhttp://example.com/' }],
    [false, { url: 'a' }],
    [true, { url: url(240) }],
    [false, { url: url(241) }],
    [true, { twitter: 'a'.repeat(30) }],
    [false, { twitter: 'a'.repeat(31) }],
    [false, { email: 'x' }],
    [true, { email: 'a@example.com' }],
  ])('作者 %s %o', (valid, input) => expect(author(input)).toBe(valid))
  it.each<[boolean, Partial<CreditInput>]>([
    [true, {}],
    [false, { name: '' }],
    [false, { name: 'a'.repeat(101) }],
    [true, { distribution: 'sm9' }],
    [true, { distribution: 'im9' }],
    [true, { distribution: 'td9' }],
    [true, { distribution: 'nm9' }],
    [false, { distribution: 'a' }],
    [false, { distribution: 'im9\n"><script>alert(1)</script>' }],
    [false, { url: 'javascript:alert(1)//\nhttp://example.com/' }],
    [false, { url: url(241) }],
    [true, { description: 'a'.repeat(255) }],
    [false, { description: 'a'.repeat(256) }],
    [false, { author_names: [] }],
    [false, { author_names: ['x', 'X'] }],
    [false, { author_names: ['a'.repeat(101)] }],
  ])('クレジット %s %o', (valid, input) => expect(credit(input)).toBe(valid))
  it.each([
    'http://example.com',
    'https://example.online/',
    'https://www.example.photography/works?id=1#top',
    'https://example.com:8080/a',
    'https://example.com?id=1',
    'https://例え.テスト/モデル',
    'https://日本語.jp/',
    'https://my--site.example.com/',
    'http://example.com/a b',
    'HTTP://EXAMPLE.COM/',
  ])('URL %s を登録できること', (value) => {
    expect(author({ url: value })).toBe(true)
    expect(credit({ url: value })).toBe(true)
  })
  it.each([
    'example.com',
    'ftp://example.com/',
    'javascript:alert(1)',
    'javascript://example.com/%0Aalert(1)',
    'data:text/html,x',
    'http://',
    'http:///example.com',
    'http://localhost/',
    'http://example.',
    'http://.com/',
    'http://127.0.0.1/',
    'http://[::1]/',
    'https://example.com@evil.example/',
    'https://example.com:99999/',
    'https://exa mple.com/',
    'https://example.com/\nx',
  ])('URL %j を登録できないこと', (value) => {
    expect(author({ url: value })).toBe(false)
    expect(credit({ url: value })).toBe(false)
  })
  it('動画名', () => {
    expect(validateVideoName('')).toHaveLength(1)
    expect(validateVideoName('a'.repeat(100))).toHaveLength(0)
    expect(validateVideoName('a'.repeat(101))).toHaveLength(1)
  })
})

describe('日時', () => {
  it('UTCを日本時間で表示すること', () => expect(formatJst('2018-01-01 15:00:00')).toBe('2018/01/02 00:00:00'))
  it('日本時間の日付の始まりを求めること', () => {
    expect(startOfTodayUtc(Date.parse('2018-01-01T14:59:59Z'))).toBe('2017-12-31 15:00:00.000')
    expect(startOfTodayUtc(Date.parse('2018-01-01T15:00:00Z'))).toBe('2018-01-01 15:00:00.000')
  })
})

describe('お知らせ本文', () => {
  it('危険なタグと属性を取り除くこと', async () => {
    const html = await formatNote('a\nb\n\n<script>alert(1)</script><img src=x onerror=alert(1)><a href="https://example.com/" onclick="x()">l</a><a href="javascript:alert(1)">j</a>')
    expect(html).toContain('<br>')
    expect(html).toContain('<a href="https://example.com/">l</a>')
    expect(html).not.toMatch(/script|onerror|onclick|<img/)
  })
  it('コメントを公開しないこと', async () => {
    expect(await formatNote('本文<!-- 下書き -->')).toBe('<p>本文</p>')
  })
})
