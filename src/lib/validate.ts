export type Errors = string[]

/** http(s)で、「.」を含むドメイン名を持つURLか。日本語ドメインやポート番号も可。旧版で登録できたURLはすべて通る */
function isWebUrl(value: string): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 制御文字を含むURLを拒否するため
  if (!/^https?:\/\/[^\s/?#]+/i.test(value) || /[\u0000-\u001F\u007F]/.test(value) || !URL.canParse(value)) return false
  const { hostname, username, password } = new URL(value)
  // 「https://有名サイト@別サイト/」のような紛らわしいURLと、IPアドレスは受け付けない
  return username === '' && password === '' && /[^.]\.(?=[^.]*[a-z])[^.]+$/i.test(hostname)
}
const EMAIL_FORMAT = /^[\w+\-.]+@[a-z\d\-.]+\.[a-z]+$/i
const DISTRIBUTION_FORMAT = /^(sm|im|td|nm)[0-9]+$/i

const length = (value: string) => [...value].length

function maxLength(errors: Errors, label: string, value: string, max: number) {
  if (length(value) > max) errors.push(`${label}は${max}文字以内で入力してください`)
}

function numericId(errors: Errors, label: string, value: string) {
  if (value === '') return
  if (!/^[0-9]+$/.test(value)) errors.push(`${label}は数値で入力してください`)
  else if (/^0+$/.test(value)) errors.push(`${label}は0より大きい値にしてください`)
  maxLength(errors, label, value, 20)
}

function webUrl(errors: Errors, value: string) {
  maxLength(errors, 'URL', value, 250)
  if (value !== '' && !isWebUrl(value)) errors.push('URLは不正な値です')
}

function format(errors: Errors, label: string, value: string, pattern: RegExp) {
  if (value !== '' && !pattern.test(value)) errors.push(`${label}は不正な値です`)
}

export type AuthorInput = Record<'name' | 'disp_name' | 'url' | 'twitter' | 'pixiv' | 'nico' | 'email', string>

export function validateAuthor(input: AuthorInput): Errors {
  const errors: Errors = []
  if (input.name === '') errors.push('名前を入力してください')
  maxLength(errors, '名前', input.name, 100)
  maxLength(errors, '表記名', input.disp_name, 200)
  numericId(errors, 'ニコニコ', input.nico)
  numericId(errors, 'Pixiv', input.pixiv)
  maxLength(errors, 'X', input.twitter, 30)
  webUrl(errors, input.url)
  maxLength(errors, 'メールアドレス', input.email, 250)
  format(errors, 'メールアドレス', input.email, EMAIL_FORMAT)
  return errors
}

export type CreditInput = Record<'name' | 'distribution' | 'url' | 'description', string> & { author_names: string[] }

export function validateCredit(input: CreditInput): Errors {
  const errors: Errors = []
  if (input.name === '') errors.push('名前を入力してください')
  maxLength(errors, '名前', input.name, 100)
  maxLength(errors, '配布先ID', input.distribution, 250)
  format(errors, '配布先ID', input.distribution, DISTRIBUTION_FORMAT)
  webUrl(errors, input.url)
  maxLength(errors, '備考', input.description, 255)
  const names = input.author_names
  if (names.length === 0) errors.push('作者名は1個以上入力してください。')
  if (new Set(names.map((name) => name.toLowerCase())).size !== names.length) errors.push('重複している作者名があります。')
  if (names.some((name) => length(name) > 100)) errors.push('作者名は100文字以下で入力してください。')
  return errors
}

export function validateVideoName(name: string): Errors {
  const errors: Errors = []
  if (name === '') errors.push('名前を入力してください')
  maxLength(errors, '名前', name, 100)
  return errors
}
