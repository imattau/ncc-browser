/** Render the quoted-message surface; the shell resolves source content and account names. */
export function renderMobileReplyPreview(parent, { author, body, documentRef = globalThis.document } = {}) {
  const quote = documentRef.createElement('blockquote')
  quote.className = 'reply-quote'
  quote.textContent = `${author}: ${body}`
  parent.append(quote)
  return quote
}
