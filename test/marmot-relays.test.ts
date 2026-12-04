import { describe, expect, it } from 'vitest'
import { normalizeMarmotRelays } from '../src/main/marmot/relay-config'

describe('normalizeMarmotRelays', () => {
  it('normalizes, deduplicates, and preserves the selected relay order', () => {
    expect(normalizeMarmotRelays([
      'wss://relay.eu.whitenoise.chat/',
      'wss://nostr-01.yakihonne.com/custom/path?region=one',
      'wss://NOS.LOL',
      'wss://relay.eu.whitenoise.chat'
    ])).toEqual([
      'wss://relay.eu.whitenoise.chat',
      'wss://nostr-01.yakihonne.com/custom/path?region=one',
      'wss://nos.lol'
    ])
  })

  const invalidLists: unknown[] = [
    [],
    ['wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat', 'wss://relay.damus.io', 'wss://relay.primal.net', 'wss://relay.ditto.pub', 'wss://nos.lol', 'wss://relay.eu.whitenoise.chat', 'wss://relay.us.whitenoise.chat', 'wss://relay.damus.io'],
    ['ws://nos.lol'],
    ['wss://user@nos.lol'],
    ['wss://nos.lol/#fragment'],
    ['wss://nos.lol', 'wss://relay.example', 'wss://another.example', 'wss://four.example', 'wss://five.example', 'wss://six.example', 'wss://seven.example', 'wss://eight.example', 'wss://nine.example']
  ]
  it.each(invalidLists)('rejects invalid relay lists (%j)', (relays: unknown) => {
    expect(() => normalizeMarmotRelays(relays)).toThrow()
  })
})
