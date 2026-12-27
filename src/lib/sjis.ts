// Workersの標準APIにはShift_JISへのエンコーダーがないため、TextDecoderから逆引き表を作る。
let table: Map<string, number> | undefined

function buildTable(): Map<string, number> {
  const decoder = new TextDecoder('shift_jis')
  const map = new Map<string, number>()
  const add = (code: number, bytes: number[]) => {
    const char = decoder.decode(new Uint8Array(bytes))
    // 外字領域(U+E000-F8FF)と未定義を除く。重複定義は先勝ち
    if ([...char].length === 1 && char !== '\uFFFD' && !/[\uE000-\uF8FF]/.test(char) && !map.has(char)) map.set(char, code)
  }
  for (let b = 0xa1; b <= 0xdf; b++) add(b, [b])
  for (let hi = 0x81; hi <= 0xfc; hi++) {
    if (hi > 0x9f && hi < 0xe0) continue
    // 0xED/0xEEはNEC選定IBM拡張文字。Windowsは0xFA以降のコードを使う
    if (hi === 0xed || hi === 0xee) continue
    for (let lo = 0x40; lo <= 0xfc; lo++) if (lo !== 0x7f) add((hi << 8) | lo, [hi, lo])
  }
  // Unicode側の字形ゆれ(WAVE DASH, MINUS SIGN, EM DASH, DOUBLE VERTICAL LINE)
  for (const [from, to] of [['\u301C', '\uFF5E'], ['\u2212', '\uFF0D'], ['\u2014', '\u2015'], ['\u2016', '\u2225']] as const) {
    const code = map.get(to)
    if (code !== undefined && !map.has(from)) map.set(from, code)
  }
  return map
}

/** MS932へ変換する。表現できない文字は「?」になる。 */
export function encodeSjis(text: string): Uint8Array {
  table ??= buildTable()
  const out: number[] = []
  for (const char of text) {
    const cp = char.codePointAt(0)!
    const code = cp < 0x80 ? cp : (table.get(char) ?? 0x3f)
    if (code > 0xff) out.push(code >> 8)
    out.push(code & 0xff)
  }
  return new Uint8Array(out)
}

export const decodeSjis = (bytes: Uint8Array): string => new TextDecoder('shift_jis').decode(bytes)
