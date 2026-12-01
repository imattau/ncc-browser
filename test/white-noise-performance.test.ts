import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error The companion's modules are plain JavaScript.
import { gatherFromRelays, publishToRelays } from '../extensions/white-noise-prototype/relay-wait.js'
// @ts-expect-error The companion's modules are plain JavaScript.
import { createHistoryCache } from '../extensions/white-noise-prototype/history-cache.js'
// @ts-expect-error The companion's modules are plain JavaScript.
import { createOutbox } from '../extensions/white-noise-prototype/outbox.js'
// @ts-expect-error The companion's modules are plain JavaScript.
import { createKeyedList } from '../extensions/white-noise-prototype/keyed-list.js'

const never = new Promise<never>(() => {})
const later = <T>(ms: number, value: T): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms))
const track = <T>(promise: Promise<T>) => {
  const result: { done: boolean; value?: T; error?: unknown } = { done: false }
  void promise.then(
    (value) => Object.assign(result, { done: true, value }),
    (error) => Object.assign(result, { done: true, error })
  )
  return result
}

describe('waiting for relays', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('returns a lookup soon after the first relay with results, and cancels the silent one', async () => {
    let signal: AbortSignal | undefined
    const result = track<Record<string, { ok: boolean | null; pending: boolean }>>(
      gatherFromRelays(['fast', 'slower', 'silent'], (relay: string, _collect: unknown, given: AbortSignal) => {
        signal = given
        if (relay === 'fast') return later(10, [{ id: 'a' }])
        if (relay === 'slower') return later(900, [{ id: 'b' }])
        return never
      }, { settleEarly: true })
    )
    await vi.advanceTimersByTimeAsync(1000)
    expect(result.done).toBe(false)
    await vi.advanceTimersByTimeAsync(600)
    expect(result.value).toEqual([{ id: 'a' }, { id: 'b' }])
    expect(signal?.aborted).toBe(true)
  })

  it('waits longer while nothing has been found, and keeps events from an unfinished relay', async () => {
    const result = track(
      gatherFromRelays(['empty', 'partial'], (relay: string, collect: (event: object) => void) => {
        if (relay === 'empty') return later(10, [])
        setTimeout(() => collect({ id: 'c' }), 2500)
        return never
      }, { settleEarly: true })
    )
    await vi.advanceTimersByTimeAsync(2000)
    expect(result.done).toBe(false)
    await vi.advanceTimersByTimeAsync(2100)
    expect(result.value).toEqual([{ id: 'c' }])
  })

  it('waits for every relay unless told to settle early, and fails only if none finished', async () => {
    const all = track(gatherFromRelays(['a', 'b'], (relay: string) => later(relay === 'a' ? 10 : 9000, [{ id: relay }])))
    await vi.advanceTimersByTimeAsync(8000)
    expect(all.done).toBe(false)
    await vi.advanceTimersByTimeAsync(1100)
    expect(all.value).toHaveLength(2)
    const none = track(gatherFromRelays(['a', 'b'], () => Promise.reject(new Error('refused')), { settleEarly: true }))
    await vi.advanceTimersByTimeAsync(1)
    expect(none.error).toEqual(new Error('refused'))
  })

  it('reports a publish after one acceptance while still sending to the others', async () => {
    let slowFinished = false
    const result = track<Awaited<ReturnType<typeof publishToRelays>>>(
      publishToRelays(['ok', 'slow'], async (relay: string) => {
        if (relay === 'ok') return { from: relay, ok: true }
        await later(10_000, null)
        slowFinished = true
        return { from: relay, ok: true }
      }, { settleEarly: true })
    )
    await vi.advanceTimersByTimeAsync(900)
    expect(result.value).toMatchObject({
      ok: { ok: true, pending: false },
      slow: { ok: null, pending: true }
    })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(slowFinished).toBe(true)
    expect(result.value?.slow).toMatchObject({ ok: true, pending: false })
  })

  it('does not settle on rejections alone', async () => {
    const result = track(
      publishToRelays(['no', 'late'], (relay: string) =>
        relay === 'no' ? Promise.reject(new Error('blocked')) : later(5000, { from: relay, ok: true }), { settleEarly: true })
    )
    await vi.advanceTimersByTimeAsync(4000)
    expect(result.done).toBe(false)
    await vi.advanceTimersByTimeAsync(1100)
    expect(result.value).toMatchObject({ no: { ok: false, message: 'blocked' }, late: { ok: true } })
  })
})

describe('history cache', () => {
  function store(initial: Record<string, string>) {
    const data = new Map(Object.entries(initial))
    const reads = { all: 0, some: [] as string[][] }
    return {
      data,
      reads,
      keys: async () => [...data.keys()],
      entries: async () => {
        reads.all += 1
        return new Map(data)
      },
      rawEntries: async (keys: string[]) => {
        reads.some.push(keys)
        return keys.map((key) => [key, data.get(key)])
      }
    }
  }

  it('reads each message once, and notices changes made elsewhere', async () => {
    const backing = store({ a: '1', b: '2', c: '3' })
    const decode = vi.fn((value: string) => `decoded ${value}`)
    const cache = createHistoryCache(backing, decode)
    expect([...(await cache.load()).values()]).toEqual(['decoded 1', 'decoded 2', 'decoded 3'])
    await cache.load()
    expect(backing.reads).toEqual({ all: 1, some: [] })

    backing.data.set('d', '4')
    backing.data.delete('a')
    expect([...(await cache.load()).keys()].sort()).toEqual(['b', 'c', 'd'])
    expect(backing.reads.some).toEqual([['d']])
    expect(decode).toHaveBeenCalledTimes(4)
  })

  it('reads a message again once it is forgotten', async () => {
    const backing = store({ a: '1', b: '2', c: '3' })
    const cache = createHistoryCache(backing)
    await cache.load()
    backing.data.set('a', 'changed')
    cache.forget('a')
    expect((await cache.load()).get('a')).toBe('changed')
  })
})

describe('outbox', () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('keeps each message with its chat and sends one chat in order', async () => {
    const finish: Array<() => void> = []
    const started: string[] = []
    const sent: string[] = []
    const outbox = createOutbox({
      deliver: (entry: { text: string }) => {
        started.push(entry.text)
        return new Promise<void>((resolve) => finish.push(resolve))
      },
      onSent: (entry: { chatId: string; text: string }) => sent.push(`${entry.chatId}:${entry.text}`)
    })
    outbox.submit('alpha', { text: 'one' })
    outbox.submit('alpha', { text: 'two' })
    outbox.submit('beta', { text: 'other' })
    await flush()
    expect(started).toEqual(['one', 'other'])
    expect(outbox.pending('alpha').map((entry: { text: string }) => entry.text)).toEqual(['one', 'two'])
    finish[0]()
    await flush()
    expect(started).toEqual(['one', 'other', 'two'])
    expect(sent).toEqual(['alpha:one'])
    expect(outbox.pending('beta')).toHaveLength(1)
  })

  it('keeps a failed message until it is discarded, and carries on', async () => {
    const failed: string[] = []
    const outbox = createOutbox({
      deliver: async (entry: { text: string }) => {
        if (entry.text === 'bad') throw new Error('no relay')
      },
      onFailed: (entry: { text: string; error: string }) => failed.push(`${entry.text}:${entry.error}`)
    })
    const bad = outbox.submit('alpha', { text: 'bad' })
    await outbox.submit('alpha', { text: 'good' }).settled
    expect(failed).toEqual(['bad:no relay'])
    expect(outbox.pending('alpha')).toMatchObject([{ text: 'bad', status: 'failed' }])
    outbox.discard(bad.entry.key)
    expect(outbox.pending('alpha')).toEqual([])
  })

  it('does not start queued messages after being cleared', async () => {
    const started: string[] = []
    const onSent = vi.fn()
    let finish = (): void => {}
    const outbox = createOutbox({
      deliver: (entry: { text: string }) => {
        started.push(entry.text)
        return new Promise<void>((resolve) => (finish = resolve))
      },
      onSent
    })
    outbox.submit('alpha', { text: 'one' })
    const second = outbox.submit('alpha', { text: 'two' })
    await flush()
    outbox.clear()
    finish()
    await second.settled
    expect(started).toEqual(['one'])
    expect(onSent).not.toHaveBeenCalled()
  })
})

class Node {
  className = ''
  text = ''
  dataset: Record<string, string> = {}
  parent: Node | null = null
  children: Node[] = []
  /** Times this node was put into a document position. */
  moves = 0
  get firstChild() {
    return this.children[0] ?? null
  }
  get nextSibling() {
    const siblings = this.parent?.children ?? []
    return siblings[siblings.indexOf(this) + 1] ?? null
  }
  insertBefore(node: Node, before: Node | null) {
    node.remove()
    node.moves += 1
    node.parent = this
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, node)
  }
  append(node: Node) {
    this.insertBefore(node, null)
  }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1)
    this.parent = null
  }
  replaceWith(node: Node) {
    this.parent?.insertBefore(node, this)
    this.remove()
  }
  replaceChildren() {
    for (const child of [...this.children]) child.remove()
  }
}

describe('keyed list', () => {
  const item = (key: string, parts: Record<string, string>) => ({
    key,
    className: 'row',
    parts: Object.entries(parts).map(([name, signature]) => ({
      name,
      signature,
      render: (wrapper: Node) => (wrapper.text = `${name}=${signature}`)
    }))
  })
  const texts = (row: Node) => row.children.map((part) => part.text)

  it('keeps unchanged rows and parts, and rebuilds only what changed', () => {
    const container = new Node()
    const list = createKeyedList(container, () => new Node())
    list.sync([item('1', { body: 'hi', reactions: '0' }), item('2', { body: 'yo' })])
    const [first, second] = container.children
    const [body] = first.children

    list.sync([item('1', { body: 'hi', reactions: '1' }), item('2', { body: 'yo' }), item('3', { body: 'new' })])
    expect(container.children.slice(0, 2)).toEqual([first, second])
    expect([first.moves, second.moves, body.moves]).toEqual([1, 1, 1])
    expect(first.children[0]).toBe(body)
    expect(texts(first)).toEqual(['body=hi', 'reactions=1'])
    expect(container.children).toHaveLength(3)
  })

  it('removes rows and parts, inserts in order, and clears', () => {
    const container = new Node()
    const list = createKeyedList(container, () => new Node())
    list.sync([item('2', { body: 'b', status: 'sending' }), item('3', { body: 'c' })])
    list.sync([item('1', { body: 'a' }), item('2', { author: 'x', body: 'b' })])
    expect(container.children.map(texts)).toEqual([['body=a'], ['author=x', 'body=b']])
    list.clear()
    expect(container.children).toEqual([])
    list.sync([item('1', { body: 'a' })])
    expect(container.children).toHaveLength(1)
  })
})
