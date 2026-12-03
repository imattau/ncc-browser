import { verifyEvent } from 'nostr-tools'
import { classifyInboxRumor } from './inbox-welcome.js'

function hexBytes(value) {
  if (typeof value !== 'string' || !/^(?:[0-9a-f]{2})+$/.test(value)) throw new Error('Malformed Nostr transport id.')
  return Array.from({ length: value.length / 2 }, (_, index) => Number.parseInt(value.slice(index * 2, index * 2 + 2), 16))
}

function base64Bytes(value) {
  if (typeof value !== 'string') throw new Error('The Welcome rumor payload is not base64 text.')
  const binary = atob(value)
  return Uint8Array.from(binary, character => character.charCodeAt(0))
}

/** Decrypt a NIP-59 gift wrap and prepare a validated Marmot Welcome. */
export async function unsealWasmWelcome(event, engine, signer) {
  const transport = JSON.parse(await engine.transport_message_json(JSON.stringify(event)))
  const seal = JSON.parse(await signer.nip44.decrypt(event.pubkey, event.content))
  if (seal?.kind !== 13 || !verifyEvent(seal) || !Array.isArray(seal.tags) || seal.tags.length !== 0) {
    throw new Error('The account inbox gift wrap contains an invalid NIP-59 seal.')
  }
  const rumor = JSON.parse(await signer.nip44.decrypt(seal.pubkey, seal.content))
  const classified = classifyInboxRumor(rumor, seal.pubkey)
  if (classified.kind === 'unsupported') {
    return { transport, ignoredRumorKind: classified.rumorKind }
  }

  return {
    transport,
    unsealed: {
      id: hexBytes(event.id),
      group_id: null,
      sender: hexBytes(seal.pubkey),
      content: {
        Welcome: {
          bytes: [...base64Bytes(rumor.content)],
          created_at: rumor.created_at,
          key_package_event_id: hexBytes(classified.keyPackageEventId)
        }
      },
      origin: transport
    },
    rumorId: rumor.id,
    inviter: seal.pubkey,
    relays: classified.relays
  }
}
