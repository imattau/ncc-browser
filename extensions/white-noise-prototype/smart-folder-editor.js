import { normalizeSmartFolderFilter } from './smart-folder-filter.js'
import { parseFolderParticipantInput } from './folder-participant-input.js'

const FIELDS = [
  ['UNREAD', 'Unread'], ['MENTIONS', 'Unread mentions'], ['PARTICIPANTS', 'Group participants'],
  ['DRAFT', 'Has a draft'], ['PENDING_SEND', 'Has a pending send'], ['MUTED', 'Muted'],
  ['ARCHIVED', 'Archived'], ['ACCEPTED', 'Accepted'], ['TYPE', 'Conversation type'],
  ['TITLE', 'Title contains'], ['PINNED', 'Pinned']
]

/** Mount an Android SmartFolderCodec v1 tree editor using native, keyboard-accessible controls. */
export function mountSmartFolderTreeEditor(container, {
  filter = null,
  decodeAddress,
  documentRef = globalThis.document
} = {}) {
  let tree = normalizeSmartFolderFilter(filter)?.root || { kind: 'group', all: true, not: false, children: [] }

  const render = () => {
    container.replaceChildren(renderGroup(tree, 0, true))
  }

  const renderGroup = (group, depth, root = false) => {
    const fieldset = documentRef.createElement('fieldset')
    fieldset.className = 'smart-filter-group'
    const legend = documentRef.createElement('legend')
    legend.textContent = root ? 'Match chats when' : 'Nested condition group'
    fieldset.append(legend)

    const joinLabel = documentRef.createElement('label')
    joinLabel.textContent = 'Match'
    const join = documentRef.createElement('select')
    join.setAttribute('aria-label', 'Group condition logic')
    addOption(join, 'all', 'All conditions (AND)')
    addOption(join, 'any', 'Any condition (OR)')
    join.value = group.all ? 'all' : 'any'
    join.addEventListener('change', () => { group.all = join.value === 'all' })
    joinLabel.append(join)
    const invertLabel = checkboxLabel(documentRef, 'Invert this group')
    invertLabel.input.checked = group.not
    invertLabel.input.addEventListener('change', () => { group.not = invertLabel.input.checked })
    fieldset.append(joinLabel, invertLabel.label)

    const children = documentRef.createElement('div')
    children.className = 'smart-filter-children'
    for (const child of group.children) {
      children.append(child.kind === 'group' ? renderGroup(child, depth + 1) : renderCondition(child))
    }
    fieldset.append(children)

    const actions = documentRef.createElement('div')
    actions.className = 'smart-filter-actions'
    if (depth < 4) actions.append(button(documentRef, 'Add condition', () => {
      if (countNodes(tree) >= 64) return
      group.children.push({ kind: 'condition', field: 'UNREAD', mode: 'PRESENT', values: [], not: false, uiValue: '' })
      render()
    }))
    if (depth < 3) actions.append(button(documentRef, 'Add group', () => {
      if (countNodes(tree) >= 64) return
      group.children.push({ kind: 'group', all: true, not: false, children: [] })
      render()
    }))
    if (!root) actions.append(button(documentRef, 'Remove group', () => {
      removeNode(tree, group)
      render()
    }))
    fieldset.append(actions)
    return fieldset
  }

  const renderCondition = node => {
    const fieldset = documentRef.createElement('fieldset')
    fieldset.className = 'smart-filter-condition'
    const legend = documentRef.createElement('legend')
    legend.textContent = 'Condition'
    fieldset.append(legend)
    const fieldLabel = documentRef.createElement('label')
    fieldLabel.textContent = 'Field'
    const field = documentRef.createElement('select')
    field.setAttribute('aria-label', 'Condition field')
    for (const [key, label] of FIELDS) addOption(field, key, label)
    field.value = node.field
    field.addEventListener('change', () => {
      node.field = field.value
      node.mode = defaultMode(node.field)
      node.values = []
      node.uiValue = ''
      render()
    })
    fieldLabel.append(field)
    fieldset.append(fieldLabel)

    const modeLabel = documentRef.createElement('label')
    modeLabel.textContent = 'Match'
    const mode = documentRef.createElement('select')
    mode.setAttribute('aria-label', 'Condition match mode')
    for (const [key, label] of modesFor(node.field)) addOption(mode, key, label)
    mode.value = node.mode
    mode.addEventListener('change', () => { node.mode = mode.value })
    modeLabel.append(mode)
    fieldset.append(modeLabel)

    if (node.field === 'TITLE' || node.field === 'PARTICIPANTS') {
      const valueLabel = documentRef.createElement('label')
      valueLabel.textContent = node.field === 'TITLE' ? 'Text' : 'People (npub or public key)'
      const value = documentRef.createElement(node.field === 'TITLE' ? 'input' : 'textarea')
      if (node.field === 'TITLE') value.maxLength = 256
      else { value.rows = 3; value.maxLength = 4608 }
      value.value = node.uiValue ?? (node.field === 'PARTICIPANTS' ? node.values.map(key => encodeKey(key)).join('\n') : node.values[0] || '')
      value.addEventListener('input', () => { node.uiValue = value.value })
      valueLabel.append(value)
      fieldset.append(valueLabel)
    }
    const invert = checkboxLabel(documentRef, 'Invert this condition')
    invert.input.checked = node.not
    invert.input.addEventListener('change', () => { node.not = invert.input.checked })
    fieldset.append(invert.label)
    fieldset.append(button(documentRef, 'Remove condition', () => { removeNode(tree, node); render() }))
    return fieldset
  }

  const getFilter = () => {
    const serialize = node => node.kind === 'group'
      ? { kind: 'group', all: node.all, not: node.not, children: node.children.map(serialize) }
      : {
          kind: 'condition', field: node.field, mode: node.mode, not: node.not,
          values: node.field === 'TITLE'
            ? [String(node.uiValue ?? node.values[0] ?? '').trim()]
            : node.field === 'PARTICIPANTS'
              ? parseFolderParticipantInput(node.uiValue ?? node.values.map(encodeKey).join('\n'), decodeAddress)
              : []
        }
    return normalizeSmartFolderFilter({ version: 1, root: serialize(tree) })
  }

  const setFilter = value => {
    tree = normalizeSmartFolderFilter(value)?.root || { kind: 'group', all: true, not: false, children: [] }
    annotateValues(tree)
    render()
  }

  function encodeKey(key) { return key }
  function annotateValues(node) {
    if (node.kind === 'group') node.children.forEach(annotateValues)
    else node.uiValue = node.field === 'TITLE' ? node.values[0] || '' : node.field === 'PARTICIPANTS' ? node.values.join('\n') : ''
  }

  render()
  return { getFilter, setFilter, focus: () => container.querySelector('button')?.focus() }
}

function defaultMode(field) {
  return field === 'PARTICIPANTS' ? 'ANY_OF' : field === 'TYPE' ? 'DIRECT' : field === 'TITLE' ? 'CONTAINS' : 'PRESENT'
}

function modesFor(field) {
  if (field === 'PARTICIPANTS') return [['ANY_OF', 'Any selected'], ['ALL_OF', 'All selected'], ['EXCLUDES', 'Exclude selected']]
  if (field === 'TYPE') return [['DIRECT', 'Direct chats'], ['GROUP', 'Group chats']]
  if (field === 'TITLE') return [['CONTAINS', 'Contains']]
  return [['PRESENT', 'Is'], ['NONE', 'Is not']]
}

function addOption(select, value, label) {
  const option = select.ownerDocument.createElement('option')
  option.value = value
  option.textContent = label
  select.append(option)
}

function checkboxLabel(documentRef, text) {
  const label = documentRef.createElement('label')
  const input = documentRef.createElement('input')
  input.type = 'checkbox'
  const span = documentRef.createElement('span')
  span.textContent = text
  label.append(input, span)
  return { label, input }
}

function button(documentRef, text, action) {
  const result = documentRef.createElement('button')
  result.type = 'button'
  result.className = 'secondary'
  result.textContent = text
  result.addEventListener('click', action)
  return result
}

function countNodes(node) { return 1 + (node.kind === 'group' ? node.children.reduce((sum, child) => sum + countNodes(child), 0) : 0) }
function removeNode(root, target) {
  if (root.kind !== 'group') return
  const index = root.children.indexOf(target)
  if (index >= 0) root.children.splice(index, 1)
  else root.children.forEach(child => removeNode(child, target))
}
