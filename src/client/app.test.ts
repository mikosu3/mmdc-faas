// 実際の画面とブラウザでの動作は e2e/ で確かめる。ここでは操作ごとの細かい動きを確かめる
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const $$ = <T extends HTMLElement = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)]
const texts = (selector: string) => $$(selector).map((element) => element.textContent)

/** 画面を用意してapp.tsを読み込む */
async function load(html: string) {
  document.body.innerHTML = html
  vi.resetModules()
  await import('./app.ts')
}

// app.tsがwindowに付けたイベントが次のテストに残らないよう、終わったら外す
let added: [string, EventListener][] = []
beforeEach(() => {
  added = []
  const original = window.addEventListener.bind(window)
  vi.spyOn(window, 'addEventListener').mockImplementation(((type: string, listener: EventListener) => {
    added.push([type, listener])
    original(type, listener)
  }) as typeof window.addEventListener)
})
afterEach(() => {
  for (const [type, listener] of added) window.removeEventListener(type, listener)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('共通の操作', () => {
  it('メニューを開閉し、開閉の状態を読み上げソフトにも伝えること', async () => {
    await load('<button data-toggle-target="navbar" aria-expanded="false"></button><div id="navbar"></div>')
    $('button').click()
    expect($('#navbar').classList.contains('show')).toBe(true)
    expect($('button').getAttribute('aria-expanded')).toBe('true')
    $('button').click()
    expect($('#navbar').classList.contains('show')).toBe(false)
    expect($('button').getAttribute('aria-expanded')).toBe('false')
  })
  it('通知を閉じられること', async () => {
    await load('<div class="alert"><button data-dismiss="alert"></button>登録しました。</div><p>本文</p>')
    $('button').click()
    expect($$('.alert')).toEqual([])
    expect(texts('p')).toEqual(['本文'])
  })
  it('確認で「キャンセル」を選んだときだけ、送信を止めること', async () => {
    await load('<form data-confirm="削除してよろしいですか?"></form>')
    const submit = (answer: boolean) => {
      const confirm = vi.fn(() => answer)
      vi.stubGlobal('confirm', confirm)
      const event = new Event('submit', { cancelable: true })
      $('form').dispatchEvent(event)
      expect(confirm).toHaveBeenCalledWith('削除してよろしいですか?')
      return !event.defaultPrevented
    }
    expect(submit(false)).toBe(false)
    expect(submit(true)).toBe(true)
  })
  it('一覧をまとめて選択・解除できること', async () => {
    await load('<input type="checkbox" id="check_all"><input type="checkbox" name="ids"><input type="checkbox" name="ids" checked><input type="checkbox" name="other">')
    const states = () => $$<HTMLInputElement>('input:not(#check_all)').map((box) => box.checked)
    for (const checked of [true, false]) {
      $<HTMLInputElement>('#check_all').checked = checked
      $('#check_all').dispatchEvent(new Event('change'))
      expect(states()).toEqual([checked, checked, false])
    }
  })
})

describe('作者名の入力', () => {
  const HTML = '<div id="author_names"><input id="author_name" name="author_names" value="作者1"></div><datalist id="author_suggestions"></datalist><button id="append_author"></button>'
  const suggestions = () => $$<HTMLOptionElement>('#author_suggestions option').map((option) => option.value)
  function type(value: string) {
    const input = $<HTMLInputElement>('#author_names input')
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const json = (names: string[]) => ({ ok: true, redirected: false, json: async () => names })

  it('空の行を追加し、そこへ入力を移すこと', async () => {
    await load(HTML)
    $('#append_author').click()
    const inputs = $$<HTMLInputElement>('#author_names input')
    expect(inputs.map((input) => [input.name, input.value, input.id])).toEqual([['author_names', '作者1', 'author_name'], ['author_names', '', '']])
    expect(document.activeElement).toBe(inputs[1])
  })
  it('入力が止まってから1回だけ問い合わせ、候補を表示すること', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(async (_url: string) => json(['ビームマン', 'ビーム']))
    vi.stubGlobal('fetch', fetch)
    await load(HTML)
    type('ビ')
    await vi.advanceTimersByTimeAsync(199)
    type(' ビー& ')
    await vi.advanceTimersByTimeAsync(199)
    expect(fetch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(fetch.mock.calls).toEqual([[`/credits/autocomplete_author_name?term=${encodeURIComponent('ビー&')}`]])
    expect(suggestions()).toEqual(['ビームマン', 'ビーム'])
  })
  it('入力を消したら問い合わせないこと', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await load(HTML)
    type('ビ')
    type(' ')
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('通信の失敗、エラー、ログイン切れのときは、前の候補を残すこと', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await load(HTML)
    fetch.mockResolvedValueOnce(json(['前の候補']))
    type('a')
    await vi.advanceTimersByTimeAsync(200)
    fetch.mockRejectedValueOnce(new TypeError('failed'))
    fetch.mockResolvedValueOnce({ ...json(['x']), ok: false })
    fetch.mockResolvedValueOnce({ ...json(['x']), redirected: true })
    for (const value of ['b', 'c', 'd']) {
      type(value)
      await vi.advanceTimersByTimeAsync(200)
      expect(suggestions()).toEqual(['前の候補'])
    }
    expect(fetch).toHaveBeenCalledTimes(4)
  })
  it('先の問い合わせの結果が遅れて届いても、後の候補を上書きしないこと', async () => {
    vi.useFakeTimers()
    const resolvers: ((value: unknown) => void)[] = []
    vi.stubGlobal('fetch', () => new Promise((resolve) => resolvers.push(resolve)))
    await load(HTML)
    for (const value of ['a', 'ab']) {
      type(value)
      await vi.advanceTimersByTimeAsync(200)
    }
    resolvers[1]!(json(['新しい候補']))
    await vi.advanceTimersByTimeAsync(0)
    resolvers[0]!(json(['古い候補']))
    await vi.advanceTimersByTimeAsync(0)
    expect(suggestions()).toEqual(['新しい候補'])
  })
})

describe('ファイルの選択', () => {
  const HTML = `<form><div id="drop_zone" data-max-files="2" data-max-bytes="${2 * 1024 * 1024}"><p></p><input type="file" id="file" multiple accept=".emm,.xml,.mpj"></div>
    <div id="file_error"></div><ul id="file_list"></ul></form><footer></footer>`
  const file = (name: string, size = 1) => new File(['x'.repeat(size)], name, { lastModified: 1 })
  const selected = () => [...$<HTMLInputElement>('#file').files!].map((item) => item.name)
  /** 既定の動作を止めたかどうかを返す */
  function drag(type: string, target: HTMLElement, files: File[], types = ['Files']) {
    const event = new Event(type, { bubbles: true, cancelable: true })
    const dataTransfer = { files, types, dropEffect: '' }
    Object.assign(event, { dataTransfer })
    target.dispatchEvent(event)
    return { prevented: event.defaultPrevented, dropEffect: dataTransfer.dropEffect }
  }

  it('落としたファイルを追加し、同じファイルは重ねず、1件ずつ取り消せること', async () => {
    await load(HTML)
    expect(drag('drop', $('#drop_zone p'), [file('a.emm'), file('B.XML', 1.5 * 1024 * 1024)]).prevented).toBe(true)
    drag('drop', $('#drop_zone'), [file('a.emm')])
    expect(selected()).toEqual(['a.emm', 'B.XML'])
    expect(texts('#file_list span')).toEqual(['a.emm (1KB)', 'B.XML (1.5MB)'])
    $('[aria-label="a.emmを取り消す"]').click()
    expect(selected()).toEqual(['B.XML'])
    expect(texts('#file_list span')).toEqual(['B.XML (1.5MB)'])
  })
  it('対応していない形式は追加せず、ファイル名を知らせること', async () => {
    await load(HTML)
    drag('drop', $('#drop_zone'), [file('a.txt'), file('b.png'), file('c.mpj')])
    expect(selected()).toEqual(['c.mpj'])
    expect($('#file_error').textContent).toBe('対応していないファイルです: a.txt、b.png ')
  })
  it('個数と合計サイズの上限を超えている間は送信できないこと', async () => {
    await load(HTML)
    const valid = () => $<HTMLInputElement>('#file').checkValidity()
    drag('drop', $('#drop_zone'), [file('a.emm', 1024 * 1024), file('b.emm', 1024 * 1024)])
    expect([valid(), $('#file_error').textContent]).toEqual([true, ''])
    drag('drop', $('#drop_zone'), [file('c.emm')])
    expect([valid(), $('#file_error').textContent]).toEqual([false, 'ファイルは2個までにしてください。合計2.0MBまでにしてください。'])
    $('[aria-label="c.emmを取り消す"]').click()
    expect([valid(), $('#file_error').textContent]).toEqual([true, ''])
  })
  it('選択ボタンで選んだファイルも、選択済みのファイルに追加すること', async () => {
    await load(HTML)
    drag('drop', $('#drop_zone'), [file('a.emm')])
    const transfer = new DataTransfer()
    transfer.items.add(file('b.emm'))
    $<HTMLInputElement>('#file').files = transfer.files
    $('#file').dispatchEvent(new Event('change'))
    expect(selected()).toEqual(['a.emm', 'b.emm'])
  })
  it('枠の上にある間だけ強調し、枠の外に落としても追加しないこと', async () => {
    await load(HTML)
    const active = () => $('#drop_zone').classList.contains('drop-zone-active')
    expect(drag('dragover', $('#drop_zone'), [])).toEqual({ prevented: true, dropEffect: 'copy' })
    expect(active()).toBe(true)
    expect(drag('dragover', $('footer'), [])).toEqual({ prevented: true, dropEffect: 'none' })
    expect(active()).toBe(false)
    expect(drag('drop', $('footer'), [file('a.emm')]).prevented).toBe(true)
    expect(selected()).toEqual([])

    // 画面の中を動いている間は残し、画面の外へ出たら強調をやめる
    drag('dragover', $('#drop_zone'), [])
    const leave = (relatedTarget: Element | null) => window.dispatchEvent(Object.defineProperty(new Event('dragleave'), 'relatedTarget', { value: relatedTarget }))
    leave($('footer'))
    expect(active()).toBe(true)
    leave(null)
    expect(active()).toBe(false)
  })
  it('文字などファイル以外のドラッグには手を出さないこと', async () => {
    await load(HTML)
    for (const type of ['dragover', 'drop']) expect(drag(type, $('#drop_zone'), [], ['text/plain']).prevented).toBe(false)
    expect($('#drop_zone').classList.contains('drop-zone-active')).toBe(false)
  })
})
