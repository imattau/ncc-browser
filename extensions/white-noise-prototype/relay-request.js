const REQUEST_TIMEOUT = 12_000

export function createRelayRequester({
  createSocket = url => new WebSocket(url),
  signAuth,
  timeout = REQUEST_TIMEOUT
}) {
  if (typeof signAuth !== 'function') throw new TypeError('A relay AUTH signer is required.')

  return function relayRequest(url, filters, onEvent = () => {}, signal = null) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error(`Relay request cancelled: ${url}`))
        return
      }

      const socket = createSocket(url)
      const events = new Map()
      const subId = crypto.randomUUID().replaceAll('-', '')
      let requestSent = false
      let authEventId = null
      let done = false
      const timer = setTimeout(() => finish(new Error(`Relay request timed out: ${url}`)), timeout)
      const cancel = () => finish(new Error(`Relay request cancelled: ${url}`))
      signal?.addEventListener('abort', cancel, { once: true })

      const finish = (error, value) => {
        if (done) return
        done = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        try {
          if (socket.readyState === 1) socket.send(JSON.stringify(['CLOSE', subId]))
          socket.close()
        } catch {}
        error ? reject(error) : resolve(value)
      }
      const sendRequest = () => {
        if (requestSent || socket.readyState !== 1) return
        requestSent = true
        socket.send(JSON.stringify(['REQ', subId, ...filters]))
      }

      socket.onopen = sendRequest
      socket.onerror = () => finish(new Error(`Relay connection failed: ${url}`))
      socket.onclose = () => finish(new Error(`Relay closed the connection: ${url}`))
      socket.onmessage = event => {
        if (done) return
        let message
        try {
          message = JSON.parse(event.data)
        } catch {
          return
        }
        if (!Array.isArray(message)) return

        if (message[0] === 'AUTH') {
          void (async () => {
            try {
              const signed = await signAuth(url, message[1])
              if (done) return
              authEventId = signed.id
              requestSent = false
              socket.send(JSON.stringify(['AUTH', signed]))
            } catch (error) {
              finish(error instanceof Error ? error : new Error(String(error)))
            }
          })()
          return
        }
        if (authEventId && message[0] === 'OK' && message[1] === authEventId) {
          if (message[2]) {
            requestSent = false
            sendRequest()
          } else {
            finish(new Error(`Relay AUTH rejected: ${message[3] || url}`))
          }
          return
        }
        if (message[0] === 'EVENT' && message[1] === subId) {
          const received = message[2]
          events.set(received.id, received)
          try {
            onEvent(received)
          } catch (error) {
            finish(error instanceof Error ? error : new Error(String(error)))
          }
        } else if (message[0] === 'EOSE' && message[1] === subId) {
          finish(null, [...events.values()])
        } else if (message[0] === 'CLOSED' && message[1] === subId) {
          finish(new Error(`Relay refused request: ${message[2] || url}`))
        } else if (message[0] === 'NOTICE') {
          finish(new Error(`Relay notice: ${message[1] || url}`))
        }
      }
    })
  }
}
