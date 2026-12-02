/** Keep the newest asynchronous refresh for each UI target authoritative. */
export function createLatestRequestFence() {
  const requests = new WeakMap()
  let nextToken = 0
  return Object.freeze({
    begin(target) {
      if (!target || (typeof target !== 'object' && typeof target !== 'function')) {
        throw new TypeError('A request target is required.')
      }
      const token = ++nextToken
      requests.set(target, token)
      return token
    },
    isCurrent(target, token) {
      return requests.get(target) === token
    },
    invalidate(target) {
      if (target && (typeof target === 'object' || typeof target === 'function')) {
        requests.set(target, ++nextToken)
      }
    }
  })
}
