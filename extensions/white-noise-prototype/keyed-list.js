// Updates a list in place. A row that is still wanted stays in the document, so a
// playing video, an open menu and the reader's place survive other messages arriving.
// Each row is made of parts, and only a part whose signature changes is rebuilt.

export function createKeyedList(container, createElement = tag => document.createElement(tag)) {
  const rows = new Map()

  function renderPart(row, part) {
    const element = createElement('div')
    element.className = 'message-part'
    part.render(element, row)
    return element
  }

  function update(record, item) {
    if (record.element.className !== item.className) record.element.className = item.className
    const names = new Set(item.parts.map(part => part.name))
    for (const [name, existing] of [...record.parts]) {
      if (names.has(name)) continue
      existing.element.remove()
      record.parts.delete(name)
    }
    let previous = null
    for (const part of item.parts) {
      let existing = record.parts.get(part.name)
      if (!existing) {
        existing = { signature: part.signature, element: renderPart(record.element, part) }
        record.parts.set(part.name, existing)
        record.element.insertBefore(existing.element, previous ? previous.nextSibling : record.element.firstChild)
      } else if (existing.signature !== part.signature) {
        const element = renderPart(record.element, part)
        existing.element.replaceWith(element)
        existing.element = element
        existing.signature = part.signature
      }
      previous = existing.element
    }
  }

  return {
    sync(items) {
      const wanted = new Set(items.map(item => item.key))
      for (const [key, record] of [...rows]) {
        if (wanted.has(key)) continue
        record.element.remove()
        rows.delete(key)
      }
      let previous = null
      for (const item of items) {
        let record = rows.get(item.key)
        if (!record) {
          record = { element: createElement('article'), parts: new Map() }
          rows.set(item.key, record)
        }
        record.element.dataset.key = item.key
        update(record, item)
        const expected = previous ? previous.nextSibling : container.firstChild
        if (record.element !== expected) container.insertBefore(record.element, expected)
        previous = record.element
      }
    },
    clear() { rows.clear(); container.replaceChildren() }
  }
}
