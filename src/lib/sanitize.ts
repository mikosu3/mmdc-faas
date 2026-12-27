const ALLOWED = new Set(['a', 'b', 'strong', 'i', 'em', 'u', 's', 'br', 'p', 'ul', 'ol', 'li', 'code', 'pre', 'blockquote', 'h2', 'h3', 'h4', 'hr'])

/** お知らせ本文(管理者が入力するHTML)から、許可したタグ以外を取り除き、改行を反映する */
export async function formatNote(note: string): Promise<string> {
  const html = note
    .replaceAll('\r\n', '\n')
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${paragraph.replaceAll('\n', '\n<br>')}</p>`)
    .join('\n')
  return new HTMLRewriter()
    .on('*', {
      element(element) {
        if (['script', 'style', 'iframe', 'object', 'template', 'noscript', 'svg', 'math'].includes(element.tagName)) return void element.remove()
        if (!ALLOWED.has(element.tagName)) return void element.removeAndKeepContent()
        const href = element.getAttribute('href')
        for (const [name] of [...element.attributes]) element.removeAttribute(name!)
        if (element.tagName === 'a' && href && /^(https?:\/\/|\/(?!\/))/i.test(href)) element.setAttribute('href', href)
      },
      comments(comment) {
        comment.remove()
      },
    })
    .transform(new Response(html))
    .text()
}
