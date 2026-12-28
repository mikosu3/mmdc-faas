// 折りたたみメニュー
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-toggle-target]')) {
  button.addEventListener('click', () => {
    const open = document.getElementById(button.dataset.toggleTarget!)?.classList.toggle('show') ?? false
    button.setAttribute('aria-expanded', String(open))
  })
}

// 通知を閉じる
for (const button of document.querySelectorAll('[data-dismiss="alert"]')) {
  button.addEventListener('click', () => button.closest('.alert')?.remove())
}

// 削除などの確認
for (const form of document.querySelectorAll<HTMLFormElement>('form[data-confirm]')) {
  form.addEventListener('submit', (event) => {
    if (!confirm(form.dataset.confirm)) event.preventDefault()
  })
}

// 一覧の全選択
const checkAll = document.querySelector<HTMLInputElement>('#check_all')
checkAll?.addEventListener('change', () => {
  for (const box of document.querySelectorAll<HTMLInputElement>('input[name="ids"]')) box.checked = checkAll.checked
})

// 作者名の行追加と入力候補
const area = document.querySelector<HTMLElement>('#author_names')
const suggestions = document.querySelector<HTMLDataListElement>('#author_suggestions')
if (area && suggestions) {
  document.querySelector('#append_author')?.addEventListener('click', () => {
    const input = area.querySelector('input')!.cloneNode() as HTMLInputElement
    input.value = ''
    input.removeAttribute('id')
    area.append(input)
    input.focus()
  })

  let timer: ReturnType<typeof setTimeout> | undefined
  let latest = 0
  area.addEventListener('input', (event) => {
    const term = (event.target as HTMLInputElement).value.trim()
    clearTimeout(timer)
    if (term === '') return
    timer = setTimeout(async () => {
      const request = ++latest
      const response = await fetch(`/credits/autocomplete_author_name?term=${encodeURIComponent(term)}`).catch(() => null)
      if (!response?.ok || response.redirected || request !== latest) return
      const names: string[] = await response.json()
      suggestions.replaceChildren(
        ...names.map((name) => {
          const option = document.createElement('option')
          option.value = name
          return option
        }),
      )
    }, 200)
  })
}

// アップロードするファイルの選択。フォームを送信するまでサーバーへは何も送らない
const dropZone = document.querySelector<HTMLElement>('#drop_zone')
const fileInput = document.querySelector<HTMLInputElement>('#file')
const fileList = document.querySelector<HTMLElement>('#file_list')
const fileError = document.querySelector<HTMLElement>('#file_error')
if (dropZone && fileInput && fileList && fileError) {
  const extensions = fileInput.accept.split(',')
  const maxFiles = Number(dropZone.dataset.maxFiles)
  const maxBytes = Number(dropZone.dataset.maxBytes)
  let files: File[] = []

  const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`)

  const update = (rejected: File[] = []) => {
    const transfer = new DataTransfer()
    for (const file of files) transfer.items.add(file)
    fileInput.files = transfer.files

    const tooMany = files.length > maxFiles ? `ファイルは${maxFiles}個までにしてください。` : ''
    const tooLarge = files.reduce((sum, file) => sum + file.size, 0) > maxBytes ? `合計${size(maxBytes)}までにしてください。` : ''
    // 上限を超えている間は送信させない
    fileInput.setCustomValidity(tooMany + tooLarge)
    fileError.textContent = (rejected.length > 0 ? `対応していないファイルです: ${rejected.map((file) => file.name).join('、')} ` : '') + tooMany + tooLarge

    fileList.replaceChildren(
      ...files.map((file) => {
        const item = document.createElement('li')
        item.className = 'list-group-item'
        const name = document.createElement('span')
        name.textContent = `${file.name} (${size(file.size)})`
        const remove = document.createElement('button')
        remove.type = 'button'
        remove.className = 'btn-close'
        remove.setAttribute('aria-label', `${file.name}を取り消す`)
        remove.addEventListener('click', () => {
          files = files.filter((other) => other !== file)
          update()
        })
        item.append(name, remove)
        return item
      }),
    )
  }

  /** 選択済みのファイルに追加する。同じファイルは重ねない */
  const add = (added: File[]) => {
    const supported = (file: File) => extensions.some((extension) => file.name.toLowerCase().endsWith(extension))
    const same = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified
    for (const file of added) if (supported(file) && !files.some((other) => same(file, other))) files.push(file)
    update(added.filter((file) => !supported(file)))
  }

  fileInput.addEventListener('change', () => add([...(fileInput.files ?? [])]))

  // 枠の外に落としたときに、ブラウザがファイルを開いて入力内容が消えるのを防ぐ
  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false
  window.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    const inside = dropZone.contains(event.target as Node)
    event.dataTransfer!.dropEffect = inside ? 'copy' : 'none'
    dropZone.classList.toggle('drop-zone-active', inside)
  })
  window.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget) dropZone.classList.remove('drop-zone-active')
  })
  window.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    dropZone.classList.remove('drop-zone-active')
    if (dropZone.contains(event.target as Node)) add([...event.dataTransfer!.files])
  })
}

// 読み込むとすぐに動く。テストから読み込めるよう、モジュールとして扱わせる
export {}
