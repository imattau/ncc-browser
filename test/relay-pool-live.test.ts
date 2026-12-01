/**
 * The real pool against a live and a dead relay. Opt-in: needs `nak serve --port 10547`
 * (NCC_SYNC_RELAY=ws://127.0.0.1:10547).
 */
import { describe, expect, it } from 'vitest'
import { RelayPool } from '../src/main/relay/pool'
import { RelayPinStore } from '../src/main/relay/socket'

const live = process.env.NCC_SYNC_RELAY
const recipient = process.env.NCC_SYNC_PUBKEY

describe.skipIf(!live)('RelayPool.queryAuthReport', () => {
  it('counts a reachable relay that holds nothing as an answer, and a dead one as none', async () => {
    const pool = new RelayPool({ pins: new RelayPinStore(), proxy: () => null })
    // Use a relay-accepted kind. The previous 30078 filter is rejected by the
    // Whitenoise relay (`kind not allowed`), which correctly reports as unanswered
    // and made this reachability test fail before checking the dead relay case.
    const filter = { kinds: [1059], limit: 1 }
    const up = await pool.queryAuthReport([live as string], filter)
    expect(up.answered).toBe(1)
    const down = await pool.queryAuthReport(['ws://127.0.0.1:1'], filter)
    expect(down.answered).toBe(0)
    const mixed = await pool.queryAuthReport([live as string, 'ws://127.0.0.1:1'], filter)
    expect(mixed.answered).toBe(1)
    expect(mixed.unanswered).toEqual(['ws://127.0.0.1:1'])
    // One relay written two ways is one relay, not one that failed to answer.
    const twice = await pool.queryAuthReport([live as string, `${live}/`], filter)
    expect(twice).toMatchObject({ asked: 1, answered: 1 })
    pool.closeAll()
  }, 30_000)

  it.skipIf(!recipient)('reports an addressed kind-1059 inbox query as answered', async () => {
    const pool = new RelayPool({ pins: new RelayPinStore(), proxy: () => null })
    try {
      const report = await pool.queryAuthReport([live as string], {
        kinds: [1059],
        '#p': [recipient as string],
        since: Math.floor(Date.now() / 1000) - 30 * 24 * 60 * 60,
        limit: 100
      })
      expect(report).toMatchObject({ answered: 1, asked: 1, unanswered: [] })
    } finally {
      pool.closeAll()
    }
  }, 30_000)
})
