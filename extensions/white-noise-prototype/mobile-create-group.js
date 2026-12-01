/** Mount the mobile group creation form; identity, media permissions, and creation remain in the sidebar. */
export function mountMobileCreateGroupForm(parent, documentRef = globalThis.document) {
  const template = documentRef.createElement('template')
  template.innerHTML = `<form id="createGroupForm" class="create-group">
    <label for="groupName">Group name</label><input id="groupName" value="Note to self" autocomplete="off" required>
    <label for="groupDescription">Description <span class="optional">(optional)</span></label><textarea id="groupDescription" rows="3" placeholder="What is this group for?" maxlength="500"></textarea>
    <label for="groupInitialImage">Group photo <span class="optional">(optional)</span></label><input id="groupInitialImage" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Initial group photo"><p class="field-hint">JPEG, PNG or WebP, up to 5 MB. The image is encrypted before it is uploaded.</p>
    <label for="groupRetention">Disappearing messages</label><select id="groupRetention" aria-label="Disappearing messages"><option value="0">Messages stay</option><option value="3600">1 hour</option><option value="86400">1 day</option><option value="604800">1 week</option><option value="2419200">4 weeks</option></select>
    <div class="invite-actions"><button id="createGroupButton" class="primary" type="submit">Create group</button></div>
  </form>`
  parent.replaceChildren(template.content)
  return parent.querySelector('#createGroupForm')
}
