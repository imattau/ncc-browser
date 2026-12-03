export function withMarmotRequestTimeout<T>(
  request: Promise<T>,
  timeoutMs: number,
  method: string,
  onTimeout: () => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { onTimeout() } catch {}
      reject(new Error(`Marmot runtime request timed out (${method})`))
    }, timeoutMs)
    request.then(
      value => { clearTimeout(timer); resolve(value) },
      error => { clearTimeout(timer); reject(error) }
    )
  })
}
