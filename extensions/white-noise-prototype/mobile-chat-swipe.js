export const CHAT_SWIPE_ACTIONS = Object.freeze(['off', 'readUnread', 'muteUnmute', 'pinUnpin'])

const labels = Object.freeze({
  off: 'Off',
  readUnread: 'Mark read or unread',
  muteUnmute: 'Mute or unmute',
  pinUnpin: 'Pin or unpin'
})

export function normalizeChatSwipeActions(value) {
  return {
    left: CHAT_SWIPE_ACTIONS.includes(value?.left) ? value.left : 'off',
    right: CHAT_SWIPE_ACTIONS.includes(value?.right) ? value.right : 'off'
  }
}

/** Build the opt-in browser translation of Android chat-row swipe actions. */
export function wrapMobileChatRow(row, {
  leftAction = 'off',
  rightAction = 'off',
  leftLabel = labels[leftAction] || labels.off,
  rightLabel = labels[rightAction] || labels.off,
  onAction = () => {},
  documentRef = globalThis.document,
  threshold = 76
} = {}) {
  const shell = documentRef.createElement('div')
  shell.className = 'chat-swipe-shell'
  const leftCue = cue(documentRef, 'left', leftLabel)
  const rightCue = cue(documentRef, 'right', rightLabel)
  shell.append(leftCue, rightCue, row)

  let start = null
  let distance = 0
  const clear = () => {
    start = null
    distance = 0
    row.style.transform = ''
    shell.classList.remove('swiping-left', 'swiping-right')
  }
  shell.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' || event.button !== 0 || event.target.closest('button')) return
    start = { x: event.clientX, y: event.clientY, id: event.pointerId }
    distance = 0
  })
  shell.addEventListener('pointermove', event => {
    if (!start || start.id !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy) * 1.35) return
    const action = dx < 0 ? leftAction : rightAction
    if (action === 'off') return
    event.preventDefault()
    distance = Math.sign(dx) * Math.min(Math.abs(dx), 128)
    row.style.transform = `translateX(${distance}px)`
    shell.classList.toggle('swiping-left', dx < 0)
    shell.classList.toggle('swiping-right', dx > 0)
    if (typeof shell.setPointerCapture === 'function') shell.setPointerCapture(event.pointerId)
  })
  shell.addEventListener('pointerup', event => {
    if (!start || start.id !== event.pointerId) return
    const action = distance < 0 ? leftAction : distance > 0 ? rightAction : 'off'
    const committed = Math.abs(distance) >= threshold && action !== 'off'
    clear()
    if (committed) onAction(action)
  })
  shell.addEventListener('pointercancel', clear)
  return shell
}

/** Mount the two physical chat swipe choices as immediate, device-local settings. */
export function mountMobileChatGestureSettings(parent, documentRef = globalThis.document) {
  const page = documentRef.createElement('section')
  page.id = 'gestureSettingsView'
  page.className = 'settings-subview hidden'
  page.setAttribute('role', 'region')
  page.setAttribute('aria-labelledby', 'gestureSettingsTitle')
  page.tabIndex = -1
  const heading = documentRef.createElement('div')
  heading.className = 'view-heading'
  const back = documentRef.createElement('button')
  back.id = 'closeGestureSettings'
  back.type = 'button'
  back.className = 'icon-button'
  back.setAttribute('aria-label', 'Back to settings')
  back.textContent = '←'
  const title = documentRef.createElement('h1')
  title.id = 'gestureSettingsTitle'
  title.textContent = 'Chat gestures'
  heading.append(back, title)
  const hint = documentRef.createElement('p')
  hint.className = 'field-hint'
  hint.textContent = 'Swipe a chat row left or right to use the selected action. These choices are saved on this device.'
  const form = documentRef.createElement('div')
  form.className = 'settings-group'
  const selectors = {}
  for (const [side, label] of [['left', 'Swipe left'], ['right', 'Swipe right']]) {
    const card = documentRef.createElement('div')
    card.className = 'settings-card settings-card-form'
    const field = documentRef.createElement('label')
    field.textContent = label
    field.htmlFor = `chatSwipe${side[0].toUpperCase()}${side.slice(1)}`
    const select = documentRef.createElement('select')
    select.id = field.htmlFor
    select.className = 'settings-select'
    for (const action of CHAT_SWIPE_ACTIONS) {
      const option = documentRef.createElement('option')
      option.value = action
      option.textContent = labels[action]
      select.append(option)
    }
    field.append(select)
    card.append(field)
    form.append(card)
    selectors[side] = select
  }
  const reset = documentRef.createElement('button')
  reset.id = 'resetChatGestures'
  reset.type = 'button'
  reset.className = 'secondary full'
  reset.textContent = 'Turn off chat swipes'
  page.append(heading, hint, form, reset)
  parent.append(page)
  return { page, back, selectors, reset }
}

export function renderMobileChatGestureSettings(elements, value) {
  const actions = normalizeChatSwipeActions(value)
  for (const side of ['left', 'right']) elements.selectors[side].value = actions[side]
  return actions
}

function cue(documentRef, side, text) {
  const item = documentRef.createElement('span')
  item.className = `chat-swipe-cue chat-swipe-cue-${side}`
  item.setAttribute('aria-hidden', 'true')
  item.textContent = text
  return item
}
