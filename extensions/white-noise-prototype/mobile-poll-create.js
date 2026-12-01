/** Mount and manage the mobile poll editor; poll submission remains in the sidebar. */
export function mountMobilePollCreateForm(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<form id="pollForm" class="poll-form poll-create-form">
    <label for="pollQuestion">Question</label><input id="pollQuestion" required maxlength="500" autocomplete="off">
    <label for="pollType">Voting</label><select id="pollType"><option value="singlechoice">Single choice</option><option value="multiplechoice">Multiple choice</option></select>
    <div id="pollOptions" class="poll-options"></div>
    <button id="addPollOption" type="button" class="secondary">＋ Add option</button>
    <p class="field-hint">Polls are visible to group members. Votes are not anonymous.</p>
    <div class="invite-actions"><button class="primary" type="submit">Post poll</button></div>
  </form>`
  parent.replaceChildren(template.content)
  const options = parent.querySelector('#pollOptions')
  const addButton = parent.querySelector('#addPollOption')
  const addOption = (value = '') => {
    if (options.children.length >= 10) return
    const row = documentRef.createElement('div')
    row.className = 'poll-option-row'
    const input = documentRef.createElement('input')
    input.type = 'text'
    input.required = true
    input.maxLength = 100
    input.placeholder = `Option ${options.children.length + 1}`
    input.value = value
    input.setAttribute('aria-label', `Poll option ${options.children.length + 1}`)
    const remove = documentRef.createElement('button')
    remove.type = 'button'
    remove.className = 'icon-button poll-remove-option'
    remove.setAttribute('aria-label', 'Remove poll option')
    remove.textContent = '×'
    remove.addEventListener('click', () => {
      if (options.children.length <= 2) return
      row.remove()
      for (const [index, field] of [...options.querySelectorAll('input')].entries()) {
        field.placeholder = `Option ${index + 1}`
        field.setAttribute('aria-label', `Poll option ${index + 1}`)
      }
      addButton.disabled = options.children.length >= 10
    })
    row.append(input, remove)
    options.append(row)
    addButton.disabled = options.children.length >= 10
  }
  addButton.addEventListener('click', () => addOption())
  return {
    addOption,
    resetOptions() { options.replaceChildren(); addButton.disabled = false }
  }
}
