export function scrollBehaviorForMotionPreference(matchMedia = globalThis.matchMedia) {
  try {
    return matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
  } catch {
    return 'smooth'
  }
}
