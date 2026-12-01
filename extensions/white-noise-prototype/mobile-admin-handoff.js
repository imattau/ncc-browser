/** Mount and render the mobile admin handoff dialog; the actual transfer remains an account operation. */
export function mountMobileAdminHandoffDialog(backdrop, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<form id="adminHandoffForm" class="modal-card" role="dialog" aria-modal="true" aria-labelledby="adminHandoffTitle" tabindex="-1">
    <h2 id="adminHandoffTitle">Transfer admin and leave</h2>
    <p id="adminHandoffDescription"></p>
    <label for="adminSuccessor">New admin</label>
    <select id="adminSuccessor" required></select>
    <div class="invite-actions"><button type="button" id="cancelAdminHandoff" class="secondary">Cancel</button><button type="submit" class="primary">Transfer and leave</button></div>
  </form>`
  backdrop.replaceChildren(template.content)
  return {
    form: backdrop.querySelector('#adminHandoffForm'),
    description: backdrop.querySelector('#adminHandoffDescription'),
    successor: backdrop.querySelector('#adminSuccessor')
  }
}

export function renderMobileAdminHandoff(elements, { groupName, candidates, admins = [], formatAddress = value => value, documentRef = globalThis.document }) {
  elements.successor.replaceChildren()
  for (const pubkey of candidates) {
    const option = documentRef.createElement('option')
    option.value = pubkey
    option.textContent = `${formatAddress(pubkey)}${admins.includes(pubkey) ? ' (current admin)' : ''}`
    elements.successor.append(option)
  }
  elements.description.textContent = `Choose a member to retain admin access for “${groupName}”. The companion first publishes the admin change, then requests your removal.`
}
