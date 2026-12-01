import { describe, expect, it } from 'vitest'
import { normalizeMarmotRelays } from '../src/main/marmot/relay-config'

describe('normalizeMarmotRelays', () => {
  it('normalizes, deduplicates, and preserves the selected relay order', () => {
    expect(normalizeMarmotRelays([
      'wss://relay.eu.whitenoise.chat/',
      'wss://NOS.LOL',
      'wss://relay.eu.whitenoise.chat'
    ])).toEqual(['wss://relay.eu.whitenoise.chat', 'wss://nos.lol'])
  })

  const invalidLists: unknown[] = [
    [],
    ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat', 'wss://relay.damus.io', 'wss://relay.primal.net', 'wss://relay.ditto.pub', 'wss://nos.lol', 'wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat', 'wss://relay.damus.io'],
    ['ws://nos.lol'],
    ['wss://untrusted.example'],
    ['wss://user@nos.lol'],
    ['wss://nos.lol/custom']
  ]
  it.each(invalidLists)('rejects invalid relay lists (%j)', (relays: unknown) => {
    expect(() => normalizeMarmotRelays(relays)).toThrow()
  })
})
