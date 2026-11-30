function parseIpv4(host) {
  const parts = host.split('.')
  if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null
  return parts.map(Number)
}

function unroutableV4([a, b, c, d]) {
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 169 && b === 254) || (a === 255 && b === 255 && c === 255 && d === 255) ||
    (a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) || (a === 0 && b === 0 && c === 0 && d === 0) || (a >= 224 && a <= 239)
}

function parseIpv6(host) {
  let text = host
  let tail = []
  const embedded = text.match(/(\d{1,3}(?:\.\d{1,3}){3})$/)
  if (embedded) {
    const v4 = parseIpv4(embedded[1])
    if (!v4) return null
    tail = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]]
    text = text.slice(0, embedded.index)
    if (text.endsWith(':') && !text.endsWith('::')) text = text.slice(0, -1)
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const parseGroups = value => {
    if (!value) return []
    const groups = value.split(':')
    if (groups.some(group => !/^[0-9a-f]{1,4}$/i.test(group))) return null
    return groups.map(group => parseInt(group, 16))
  }
  if (halves.length === 2) {
    const head = parseGroups(halves[0]); const back = parseGroups(halves[1])
    if (!head || !back) return null
    const missing = 8 - head.length - back.length - tail.length
    if (missing < 0) return null
    return [...head, ...Array(missing).fill(0), ...back, ...tail]
  }
  const groups = parseGroups(text)
  if (!groups || groups.length + tail.length !== 8) return null
  return [...groups, ...tail]
}

function unroutableV6(segments) {
  if (segments.slice(0, 5).every(segment => segment === 0) && segments[5] === 0xffff) {
    return unroutableV4([segments[6] >> 8, segments[6] & 255, segments[7] >> 8, segments[7] & 255])
  }
  return (segments.slice(0, 7).every(segment => segment === 0) && segments[7] === 1) ||
    segments.every(segment => segment === 0) || (segments[0] & 0xff00) === 0xff00 ||
    (segments[0] & 0xfe00) === 0xfc00 || (segments[0] & 0xffc0) === 0xfe80
}

/** Rejects IP ranges and localhost names that cannot be public media destinations. */
export function rejectNonRoutableMediaHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '')
  const v4 = parseIpv4(host)
  if (v4) {
    if (unroutableV4(v4)) throw new Error('Media destination must not point at a non-routable address')
    return
  }
  if (host.includes(':')) {
    const v6 = parseIpv6(host)
    if (v6 && unroutableV6(v6)) throw new Error('Media destination must not point at a non-routable address')
    return
  }
  const lowered = host.toLowerCase()
  if (lowered === 'localhost' || lowered.endsWith('.localhost')) throw new Error('Media destination must not point at localhost')
}
