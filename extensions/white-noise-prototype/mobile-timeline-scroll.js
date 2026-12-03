/** Bind the mobile conversation's newest/older scroll behavior to the sidebar's timeline data source. */
export function bindMobileTimelineScroll({
  list,
  latestButton,
  getActiveGroup = () => null,
  loadOlder = () => {},
  getFollowingLatest = () => true,
  setFollowingLatest = () => {},
  updateLatestButton = () => {}
}) {
  const onScroll = () => {
    const following = list.scrollHeight - list.scrollTop - list.clientHeight < 80
    setFollowingLatest(following)
    const group = getActiveGroup()
    if (list.scrollTop < 60 && group) void loadOlder(group)
    updateLatestButton()
  }
  const onLatest = () => {
    setFollowingLatest(true)
    list.scrollTop = list.scrollHeight
    updateLatestButton()
  }
  const onMediaLoaded = () => {
    if (getFollowingLatest()) list.scrollTop = list.scrollHeight
    updateLatestButton()
  }
  list.addEventListener('scroll', onScroll, { passive: true })
  latestButton.addEventListener('click', onLatest)
  list.addEventListener('load', onMediaLoaded, true)
  list.addEventListener('loadedmetadata', onMediaLoaded, true)
  return () => {
    list.removeEventListener('scroll', onScroll)
    latestButton.removeEventListener('click', onLatest)
    list.removeEventListener('load', onMediaLoaded, true)
    list.removeEventListener('loadedmetadata', onMediaLoaded, true)
  }
}
