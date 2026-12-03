import { describe, expect, it, vi } from 'vitest'
import { withMarmotRequestTimeout } from '../src/main/marmot/rpc-timeout'

describe('Marmot RPC timeout', () => {
  it('rejects stalled requests and runs the sidecar cleanup callback', async () => {
    vi.useFakeTimers()
    try {
      const onTimeout = vi.fn()
      const request = withMarmotRequestTimeout(new Promise(() => {}), 50, 'run_onboarding', onTimeout)
      const assertion = expect(request).rejects.toThrow('Marmot runtime request timed out (run_onboarding)')

      await vi.advanceTimersByTimeAsync(50)

      await assertion
      expect(onTimeout).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears the timeout when the sidecar responds', async () => {
    vi.useFakeTimers()
    try {
      const onTimeout = vi.fn()
      const request = withMarmotRequestTimeout(Promise.resolve('ready'), 50, 'onboarding_snapshot', onTimeout)

      await expect(request).resolves.toBe('ready')
      await vi.advanceTimersByTimeAsync(50)

      expect(onTimeout).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
