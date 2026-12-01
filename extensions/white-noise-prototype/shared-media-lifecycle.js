export function stopSharedMediaPlayback(root) {
  for (const player of root?.querySelectorAll('audio, video') || []) {
    player.pause()
    player.currentTime = 0
  }
}
