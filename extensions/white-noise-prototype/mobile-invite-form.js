/** Mount the mobile invitation task page; account lookup and submission stay in the sidebar shell. */
export function mountMobileInviteForm(parent, documentRef = globalThis.document) {
  parent.replaceChildren()
  const form = documentRef.createElement('form')
  form.id = 'inviteForm'
  form.className = 'invite-form conversation-subview hidden'
  form.setAttribute('role', 'region')
  form.setAttribute('aria-labelledby', 'inviteTitle')
  form.tabIndex = -1

  const header = documentRef.createElement('header')
  header.className = 'view-heading'
  const back = documentRef.createElement('button')
  back.type = 'button'
  back.id = 'cancelInvite'
  back.className = 'icon-button'
  back.setAttribute('aria-label', 'Back to conversation')
  back.textContent = '←'
  const title = documentRef.createElement('h1')
  title.id = 'inviteTitle'
  title.textContent = 'Invite member'
  header.append(back, title)

  const body = documentRef.createElement('div')
  body.className = 'invite-form-body'
  const label = documentRef.createElement('label')
  label.id = 'contactAddressLabel'
  label.htmlFor = 'contactAddress'
  label.textContent = 'Member profile addresses, one per line'
  const address = documentRef.createElement('textarea')
  address.id = 'contactAddress'
  address.rows = 3
  address.autocomplete = 'off'
  address.placeholder = 'Paste one or more profile addresses'
  const choose = documentRef.createElement('button')
  choose.type = 'button'
  choose.id = 'chooseInviteContact'
  choose.className = 'secondary invite-contact-select'
  choose.textContent = 'Choose from contacts'
  const admins = documentRef.createElement('section')
  admins.id = 'inviteInitialAdmins'
  admins.className = 'invite-initial-admins hidden'
  admins.setAttribute('aria-label', 'Initial group admins')
  const outcomes = documentRef.createElement('section')
  outcomes.id = 'inviteOutcomeResults'
  outcomes.className = 'invite-outcome-results hidden'
  outcomes.setAttribute('aria-live', 'polite')
  outcomes.setAttribute('aria-label', 'Invitation results')
  const actions = documentRef.createElement('div')
  actions.className = 'invite-actions'
  const submit = documentRef.createElement('button')
  submit.className = 'primary'
  submit.type = 'submit'
  submit.textContent = 'Invite'
  actions.append(submit)
  body.append(label, address, choose, admins, outcomes, actions)
  form.append(header, body)
  parent.append(form)
  return { form, title, label, address, choose, admins, outcomes, submit }
}
