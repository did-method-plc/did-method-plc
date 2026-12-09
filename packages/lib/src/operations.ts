import * as cbor from '@ipld/dag-cbor'
import type { CID } from 'multiformats/cid'
import * as uint8arrays from 'uint8arrays'
import type { DidKeyPlugin, Keypair } from '@atproto/crypto'
import {
  mlDsa44Plugin,
  mlDsa65Plugin,
  p256Plugin,
  secp256k1Plugin,
  sha256,
  verifySignature,
} from '@atproto/crypto'
import { check, cidForCbor } from '@atproto/common'
import * as t from './types.js'
import {
  GenesisHashError,
  ImproperOperationError,
  InvalidSignatureError,
  MisorderedOperationError,
} from './error.js'

export const didForCreateOp = async (op: t.CompatibleOp) => {
  const hashOfGenesis = await sha256(cbor.encode(op))
  const hashB32 = uint8arrays.toString(hashOfGenesis, 'base32')
  const truncated = hashB32.slice(0, 24)
  return `did:plc:${truncated}`
}

// Operations formatting
// ---------------------------

export type AtprotoOpOpts = {
  /** did:key written to `verificationMethods.atproto` */
  signingKey: string
  /** did:key written to `verificationMethods.atproto_kem` */
  kemKey?: string
  /**
   * Further verification methods, by id. Must not name an id that
   * `signingKey` or `kemKey` also sets.
   */
  verificationMethods?: Record<string, string>
  handle: string
  pds: string
  rotationKeys: string[]
}

// Combines the explicitly-named atproto keys with any further verification
// methods, refusing to let one silently override the other.
const atprotoVerificationMethods = (opts: {
  signingKey?: string
  kemKey?: string
  verificationMethods?: Record<string, string>
}): Record<string, string> => {
  const named: Record<string, string> = {}
  if (opts.signingKey !== undefined) named.atproto = opts.signingKey
  if (opts.kemKey !== undefined) named.atproto_kem = opts.kemKey
  for (const id of Object.keys(named)) {
    if (opts.verificationMethods && id in opts.verificationMethods) {
      throw new Error(
        `verificationMethods.${id} conflicts with the ${id === 'atproto' ? 'signingKey' : 'kemKey'} option`,
      )
    }
  }
  return { ...opts.verificationMethods, ...named }
}

export const formatAtprotoOp = (
  opts: AtprotoOpOpts & { prev: CID | null },
): t.UnsignedOperation => {
  return {
    type: 'plc_operation',
    verificationMethods: atprotoVerificationMethods(opts),
    rotationKeys: opts.rotationKeys,
    alsoKnownAs: [ensureAtprotoPrefix(opts.handle)],
    services: {
      atproto_pds: {
        type: 'AtprotoPersonalDataServer',
        endpoint: ensureHttpPrefix(opts.pds),
      },
    },
    prev: opts.prev?.toString() ?? null,
  }
}

export const atprotoOp = async (
  opts: AtprotoOpOpts & { prev: CID | null; signer: Keypair },
) => {
  return addSignature(formatAtprotoOp(opts), opts.signer)
}

export const createOp = async (
  opts: AtprotoOpOpts & { signer: Keypair },
): Promise<{ op: t.Operation; did: string }> => {
  const op = await atprotoOp({ ...opts, prev: null })
  const did = await didForCreateOp(op)
  return { op, did }
}

export const createUpdateOp = async (
  lastOp: t.CompatibleOp,
  signer: Keypair,
  fn: (normalized: t.UnsignedOperation) => Omit<t.UnsignedOperation, 'prev'>,
): Promise<t.Operation> => {
  const prev = await cidForCbor(lastOp)
  // omit sig so it doesn't accidentally make its way into the next operation
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { sig, ...normalized } = normalizeOp(lastOp)
  const unsigned = await fn(normalized)
  return addSignature(
    {
      ...unsigned,
      prev: prev.toString(),
    },
    signer,
  )
}

export const createAtprotoUpdateOp = async (
  lastOp: t.CompatibleOp,
  signer: Keypair,
  opts: Partial<AtprotoOpOpts>,
) => {
  // validate before signing anything
  const verificationMethods = atprotoVerificationMethods({
    signingKey: opts.signingKey || undefined,
    kemKey: opts.kemKey || undefined,
    verificationMethods: opts.verificationMethods,
  })
  return createUpdateOp(lastOp, signer, (normalized) => {
    const updated = { ...normalized }
    if (Object.keys(verificationMethods).length > 0) {
      updated.verificationMethods = {
        ...normalized.verificationMethods,
        ...verificationMethods,
      }
    }
    if (opts.handle) {
      const formatted = ensureAtprotoPrefix(opts.handle)
      const handleI = normalized.alsoKnownAs.findIndex((h) =>
        h.startsWith('at://'),
      )
      if (handleI < 0) {
        updated.alsoKnownAs = [formatted, ...normalized.alsoKnownAs]
      } else {
        updated.alsoKnownAs = [
          ...normalized.alsoKnownAs.slice(0, handleI),
          formatted,
          ...normalized.alsoKnownAs.slice(handleI + 1),
        ]
      }
    }
    if (opts.pds) {
      const formatted = ensureHttpPrefix(opts.pds)
      updated.services = {
        ...normalized.services,
        atproto_pds: {
          type: 'AtprotoPersonalDataServer',
          endpoint: formatted,
        },
      }
    }
    if (opts.rotationKeys) {
      updated.rotationKeys = opts.rotationKeys
    }
    return updated
  })
}

export const updateAtprotoSigningKeyOp = async (
  lastOp: t.CompatibleOp,
  signer: Keypair,
  signingKey: string,
): Promise<t.Operation> => {
  return createAtprotoUpdateOp(lastOp, signer, { signingKey })
}

export const updateAtprotoKemKeyOp = async (
  lastOp: t.CompatibleOp,
  signer: Keypair,
  kemKey: string,
): Promise<t.Operation> => {
  return createAtprotoUpdateOp(lastOp, signer, { kemKey })
}

export const updateHandleOp = async (
  lastOp: t.CompatibleOp,
  signer: Keypair,
  handle: string,
): Promise<t.Operation> => {
  return createAtprotoUpdateOp(lastOp, signer, { handle })
}

export const updatePdsOp = async (
  lastOp: t.CompatibleOp,
  signer: Keypair,
  pds: string,
): Promise<t.Operation> => {
  return createAtprotoUpdateOp(lastOp, signer, { pds })
}

export const updateRotationKeysOp = async (
  lastOp: t.CompatibleOp,
  signer: Keypair,
  rotationKeys: string[],
): Promise<t.Operation> => {
  return createAtprotoUpdateOp(lastOp, signer, { rotationKeys })
}

export const tombstoneOp = async (
  prev: CID,
  key: Keypair,
): Promise<t.Tombstone> => {
  return addSignature(
    {
      type: 'plc_tombstone',
      prev: prev.toString(),
    },
    key,
  )
}

// Signing operations
// ---------------------------

export const addSignature = async <T extends Record<string, unknown>>(
  object: T,
  key: Keypair,
): Promise<T & { sig: string }> => {
  const data = new Uint8Array(cbor.encode(object))
  const sig = await key.sign(data)
  return {
    ...object,
    sig: uint8arrays.toString(sig, 'base64url'),
  }
}

export const signOperation = async (
  op: t.UnsignedOperation,
  signingKey: Keypair,
): Promise<t.Operation> => {
  return addSignature(op, signingKey)
}

// Backwards compatibility
// ---------------------------

export const deprecatedSignCreate = async (
  op: t.UnsignedCreateOpV1,
  signingKey: Keypair,
): Promise<t.CreateOpV1> => {
  return addSignature(op, signingKey)
}

export const normalizeOp = (op: t.CompatibleOp): t.Operation => {
  if (check.is(op, t.def.operation)) {
    return op
  }
  return {
    type: 'plc_operation',
    verificationMethods: {
      atproto: op.signingKey,
    },
    rotationKeys: [op.recoveryKey, op.signingKey],
    alsoKnownAs: [ensureAtprotoPrefix(op.handle)],
    services: {
      atproto_pds: {
        type: 'AtprotoPersonalDataServer',
        endpoint: ensureHttpPrefix(op.service),
      },
    },
    prev: op.prev,
    sig: op.sig,
  }
}

// Verifying operations/signatures
// ---------------------------

export const assureValidCreationOp = async (
  did: string,
  op: t.CompatibleOpOrTombstone,
): Promise<t.DocumentData> => {
  if (check.is(op, t.def.tombstone)) {
    throw new MisorderedOperationError()
  }
  const normalized = normalizeOp(op)
  await assureValidSig(normalized.rotationKeys, op)
  const expectedDid = await didForCreateOp(op)
  if (expectedDid !== did) {
    throw new GenesisHashError(expectedDid)
  }
  if (op.prev !== null) {
    throw new ImproperOperationError('expected null prev on create', op)
  }
  const { verificationMethods, rotationKeys, alsoKnownAs, services } =
    normalized
  return { did, verificationMethods, rotationKeys, alsoKnownAs, services }
}

// Rotation key types: P-256, secp256k1, ML-DSA-44 and ML-DSA-65. ML-DSA-87
// is left out, so those keys fail with "Unsupported key type".
export const ROTATION_KEY_PLUGINS: DidKeyPlugin[] = [
  p256Plugin,
  secp256k1Plugin,
  mlDsa44Plugin,
  mlDsa65Plugin,
]

export const assureValidSig = async (
  allowedDidKeys: string[],
  op: t.CompatibleOpOrTombstone,
): Promise<string> => {
  const { sig, ...opData } = op
  if (sig.endsWith('=')) {
    throw new InvalidSignatureError(op)
  }
  const sigBytes = uint8arrays.fromString(sig, 'base64url')
  const dataBytes = new Uint8Array(cbor.encode(opData))
  for (const didKey of allowedDidKeys) {
    const isValid = await verifySignature(didKey, dataBytes, sigBytes, {
      plugins: ROTATION_KEY_PLUGINS,
    })
    if (isValid) {
      return didKey
    }
  }
  throw new InvalidSignatureError(op)
}

// Util
// ---------------------------

export const ensureHttpPrefix = (str: string): string => {
  if (str.startsWith('http://') || str.startsWith('https://')) {
    return str
  }
  return `https://${str}`
}

export const ensureAtprotoPrefix = (str: string): string => {
  if (str.startsWith('at://')) {
    return str
  }
  const stripped = str.replace('http://', '').replace('https://', '')
  return `at://${stripped}`
}
