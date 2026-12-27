const JST = 9 * 60 * 60 * 1000

const toDb = (date: Date) => date.toISOString().replace('T', ' ').replace('Z', '')

/** DBに保存する現在日時(UTC) */
export const nowUtc = () => toDb(new Date())

export const parseUtc = (value: string) => new Date(value.replace(' ', 'T') + 'Z')

/** DBのUTC日時を日本時間の 'YYYY/MM/DD HH:MM:SS' にする */
export function formatJst(value: string): string {
  const iso = new Date(parseUtc(value).getTime() + JST).toISOString()
  return `${iso.slice(0, 10).replaceAll('-', '/')} ${iso.slice(11, 19)}`
}

/** 日本時間で今日の0時をUTC日時で返す */
export function startOfTodayUtc(now = Date.now()): string {
  const day = 24 * 60 * 60 * 1000
  return toDb(new Date(Math.floor((now + JST) / day) * day - JST))
}
export const todayJst = () => new Date(Date.now() + JST).toISOString().slice(0, 10)
