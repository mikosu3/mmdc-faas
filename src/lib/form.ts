import type { Ctx } from '../env.ts'

export const text = (form: FormData, key: string): string => {
  const value = form.get(key)
  // ブラウザは改行をCRLFで送るため、文字数制限が画面とずれないようLFに揃える
  return typeof value === 'string' ? value.replaceAll('\r\n', '\n').trim() : ''
}

export const texts = (form: FormData, key: string): string[] =>
  form.getAll(key).flatMap((value) => (typeof value === 'string' && value.trim() !== '' ? [value.trim()] : []))

export const idParam = (c: Ctx, key = 'id'): number => {
  const value = c.req.param(key) ?? ''
  return /^[0-9]{1,15}$/.test(value) ? Number(value) : 0
}

export const isUniqueError = (error: unknown) => error instanceof Error && error.message.includes('UNIQUE constraint failed')
