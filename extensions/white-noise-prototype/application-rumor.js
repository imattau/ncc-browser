import { getEventHash } from 'nostr-tools'

const ALLOWED_KEYS = ['id', 'pubkey', 'created_at', 'kind', 'tags', 'content']
const LOWER_HEX_64 = /^[0-9a-f]{64}$/
const UNSIGNED_INTEGER_TOKEN = /^(0|[1-9][0-9]*)$/
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function isWhitespace(char) {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r'
}

function skipWhitespace(json, index) {
  while (isWhitespace(json[index])) index++
  return index
}

function endOfString(json, index) {
  index++
  while (json[index] !== '"') index += json[index] === '\\' ? 2 : 1
  return index + 1
}

function endOfValue(json, index) {
  const first = json[index]
  if (first === '"') return endOfString(json, index)
  if (first === '{' || first === '[') {
    let depth = 0
    while (true) {
      const char = json[index]
      if (char === '"') {
        index = endOfString(json, index)
        continue
      }
      if (char === '{' || char === '[') depth++
      else if (char === '}' || char === ']') {
        depth--
        if (depth === 0) return index + 1
      }
      index++
    }
  }
  while (index < json.length && json[index] !== ',' && json[index] !== '}' && json[index] !== ']' && !isWhitespace(json[index])) index++
  return index
}

function listTopLevelMembers(json) {
  const members = []
  let index = skipWhitespace(json, 0) + 1
  index = skipWhitespace(json, index)
  if (json[index] === '}') return members
  while (true) {
    index = skipWhitespace(json, index)
    const keyEnd = endOfString(json, index)
    const key = JSON.parse(json.slice(index, keyEnd))
    index = skipWhitespace(json, keyEnd) + 1
    index = skipWhitespace(json, index)
    const valueEnd = endOfValue(json, index)
    members.push({ key, raw: json.slice(index, valueEnd) })
    index = skipWhitespace(json, valueEnd)
    if (json[index] !== ',') return members
    index++
  }
}

function isWellFormedString(value) {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false
      index++
    } else if (code >= 0xdc00 && code <= 0xdfff) return false
  }
  return true
}

/** Strictly decode and verify a Marmot unsigned application rumor. */
export function deserializeApplicationRumor(data) {
  let json
  try { json = decoder.decode(data) }
  catch { throw new Error('Invalid application data: not valid UTF-8') }

  const rumor = JSON.parse(json)
  if (!rumor || typeof rumor !== 'object' || Array.isArray(rumor)) {
    throw new Error('Invalid application data: not an object')
  }

  const members = listTopLevelMembers(json)
  const seen = new Set()
  for (const { key } of members) {
    if (!ALLOWED_KEYS.includes(key)) throw new Error(`Invalid application data: unexpected member "${key}"`)
    if (seen.has(key)) throw new Error(`Invalid application data: duplicate member "${key}"`)
    seen.add(key)
  }
  for (const key of ALLOWED_KEYS) {
    if (!seen.has(key)) throw new Error(`Invalid application data: missing member "${key}"`)
  }
  if (typeof rumor.id !== 'string' || typeof rumor.pubkey !== 'string' || typeof rumor.content !== 'string' ||
      typeof rumor.created_at !== 'number' || typeof rumor.kind !== 'number' || !Array.isArray(rumor.tags)) {
    throw new Error('Invalid application data: malformed member types')
  }
  for (const { key, raw } of members) {
    if (key !== 'created_at' && key !== 'kind') continue
    if (!UNSIGNED_INTEGER_TOKEN.test(raw) || !Number.isSafeInteger(Number(raw))) {
      throw new Error(`Invalid application data: ${key} must be a non-negative integer, got ${raw}`)
    }
  }
  if (!LOWER_HEX_64.test(rumor.pubkey)) throw new Error('Invalid application data: pubkey must be 64 lowercase hex characters')
  if (!LOWER_HEX_64.test(rumor.id)) throw new Error('Invalid application data: id must be 64 lowercase hex characters')
  for (const tag of rumor.tags) {
    if (!Array.isArray(tag) || !tag.every(value => typeof value === 'string' && isWellFormedString(value))) {
      throw new Error('Invalid application data: tags must be arrays of strings')
    }
  }
  if (!isWellFormedString(rumor.content)) throw new Error('Invalid application data: content contains an unpaired surrogate')

  const canonicalId = getEventHash(rumor)
  if (rumor.id !== canonicalId) {
    throw new Error(`Invalid application data: id ${rumor.id} does not match canonical event id ${canonicalId}`)
  }
  return rumor
}
