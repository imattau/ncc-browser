/** Apply the shared mobile profile-avatar presentation to a sidebar-owned element. */
export function renderMobileProfileAvatar(element, profile, fallback = '•') {
  element.classList.add('profile-avatar')
  element.classList.remove('profile-photo')
  element.style.backgroundImage = ''
  element.textContent = profile?.name?.slice(0, 1).toUpperCase() || fallback
  if (profile?.pictureDataUrl) {
    element.textContent = ''
    element.style.backgroundImage = `url("${profile.pictureDataUrl}")`
    element.classList.add('profile-photo')
  }
  return element
}
