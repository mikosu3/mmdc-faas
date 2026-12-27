import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { type Page, expect, test } from '@playwright/test'

const fixture = (name: string) => resolve('test/fixtures', name)

/** サーバーへ送られたリクエスト。CSSに埋め込まれた画像(data:)は通信ではないので除く */
let requests: string[] = []

test.beforeEach(async ({ page }) => {
  // 画面は開かずにログインする(トップページは外部の動画を読み込むため)
  await page.request.get('/auth/dev', { maxRedirects: 0 })
  await page.goto('/videos/new')
  await page.waitForLoadState('networkidle')
  requests = []
  page.on('request', (request) => {
    if (!request.url().startsWith('data:')) requests.push(`${request.method()} ${new URL(request.url()).pathname}`)
  })
})

/** OSからファイルをドラッグしたときと同じイベントを起こす */
async function drag(page: Page, selector: string, paths: string[], { drop = true } = {}) {
  const box = (await page.locator(selector).boundingBox())!
  const point = { x: box.x + box.width / 2, y: box.y + 20 }
  const data = { items: [], files: paths, dragOperationsMask: 1 }
  const session = await page.context().newCDPSession(page)
  for (const type of ['dragEnter', 'dragOver', ...(drop ? ['drop'] : [])] as ('dragEnter' | 'dragOver' | 'drop')[]) {
    await session.send('Input.dispatchDragEvent', { type, ...point, data })
  }
  await session.detach()
}

const dropFiles = (page: Page, ...names: string[]) => drag(page, '#drop_zone', names.map(fixture))
const listed = (page: Page) => page.locator('#file_list li span')
/** 実際に送信されるファイル */
const selected = (page: Page) => page.locator('#file').evaluate((input: HTMLInputElement) => [...input.files!].map((file) => file.name))
const submit = (page: Page) => page.getByRole('button', { name: '登録する' }).click()

test('ドロップしただけでは送信せず、「登録する」を押したときに1回だけ送信して登録すること', async ({ page }) => {
  await page.locator('#name').fill('ドロップした動画')
  await dropFiles(page, 'sample.emm', 'single.xml', 'multi.mpj')
  await expect(listed(page)).toHaveText([/^sample\.emm \(/, /^single\.xml \(/, /^multi\.mpj \(/])
  expect(await selected(page)).toEqual(['sample.emm', 'single.xml', 'multi.mpj'])
  // 遅れて送信されるものがないことも確かめる
  await page.waitForTimeout(500)
  expect(requests).toEqual([])

  await submit(page)
  await expect(page.locator('.alert')).toContainText('動画情報を登録しました。')
  expect(requests.filter((request) => request.startsWith('POST'))).toEqual(['POST /videos'])
  // 6 + 3 + 3件
  await expect(page.locator('tbody tr', { hasText: 'ドロップした動画' }).locator('td').nth(2)).toHaveText('12')
})

test('ドラッグしている間だけ枠を強調すること', async ({ page }) => {
  const zone = page.locator('#drop_zone')
  await drag(page, '#drop_zone', [fixture('sample.emm')], { drop: false })
  await expect(zone).toHaveClass(/drop-zone-active/)
  await dropFiles(page, 'sample.emm')
  await expect(zone).not.toHaveClass(/drop-zone-active/)
})

test('何度かに分けて追加でき、同じファイルは重ねず、1件ずつ取り消せること', async ({ page }) => {
  await dropFiles(page, 'sample.emm', 'single.xml')
  await dropFiles(page, 'single.xml', 'multi.mpj')
  await expect(listed(page)).toHaveCount(3)
  await page.locator('#file').setInputFiles(fixture('multi.xml'))
  await expect(listed(page)).toHaveCount(4)
  expect(await selected(page)).toEqual(['sample.emm', 'single.xml', 'multi.mpj', 'multi.xml'])

  await page.getByRole('button', { name: 'single.xmlを取り消す' }).click()
  await expect(listed(page)).toHaveCount(3)
  expect(await selected(page)).toEqual(['sample.emm', 'multi.mpj', 'multi.xml'])
  expect(requests).toEqual([])
})

test('対応していない形式は追加せず、ファイル名を知らせること', async ({ page }) => {
  await dropFiles(page, 'README.md', 'sample.emm')
  await expect(page.locator('#file_error')).toHaveText(/対応していないファイルです: README\.md/)
  expect(await selected(page)).toEqual(['sample.emm'])
})

test('枠の外に落としても、ファイルを追加せず、ブラウザにも開かせないこと', async ({ page }) => {
  await drag(page, '.footer', [fixture('sample.emm')])
  expect(await selected(page)).toEqual([])
  // テスト用のブラウザは落としたファイルを開かないため、既定の動作を止めていることを直接確かめる
  const prevented = await page.locator('.footer').evaluate((footer) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['x'], 'a.emm'))
    return ['dragover', 'drop'].map((type) => !footer.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer })))
  })
  expect(prevented).toEqual([true, true])
  expect(await selected(page)).toEqual([])
  expect(requests).toEqual([])
})

test('20個を超えている間は送信できず、減らすと送信できること', async ({ page }, testInfo) => {
  const paths = Array.from({ length: 21 }, (_, i) => testInfo.outputPath(`${i}.emm`))
  for (const path of paths) writeFileSync(path, '[Object]\r\nPmd1 = m\\a.pmx\r\n')
  await page.locator('#name').fill('個数の上限')
  await drag(page, '#drop_zone', paths)
  await expect(page.locator('#file_error')).toHaveText('ファイルは20個までにしてください。')
  await submit(page)
  await page.waitForTimeout(300)
  expect(requests).toEqual([])

  await page.getByRole('button', { name: '20.emmを取り消す' }).click()
  await expect(page.locator('#file_error')).toBeEmpty()
  await submit(page)
  await expect(page.locator('.alert')).toContainText('動画情報を登録しました。')
})

test('合計30MBを超えている間は送信できないこと', async ({ page }, testInfo) => {
  const paths = ['1.emm', '2.emm'].map((name) => testInfo.outputPath(name))
  for (const path of paths) writeFileSync(path, Buffer.alloc(16 * 1024 * 1024))
  await page.locator('#name').fill('容量の上限')
  await drag(page, '#drop_zone', paths)
  await expect(page.locator('#file_error')).toHaveText('合計30.0MBまでにしてください。')
  await submit(page)
  await page.waitForTimeout(300)
  expect(requests).toEqual([])
})
