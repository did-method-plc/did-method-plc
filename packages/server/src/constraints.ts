import { DAY, HOUR, cborEncode, check } from '@atproto/common'
import * as plc from '@did-plc/lib'
import { ServerError } from './error.js'
import {
  extractPrefixedBytes,
  extractMultikey,
  parseDidKey,
} from '@atproto/crypto'

const MAX_OP_BYTES = 14000
const MAX_AKA_ENTRIES = 10
const MAX_AKA_LENGTH = 258 // max handle length (253) plus at:// prefix (5)
const MAX_ROTATION_ENTRIES = 10
const MAX_SERVICE_ENTRIES = 10
const MAX_SERVICE_TYPE_LENGTH = 256
const MAX_SERVICE_ENDPOINT_LENGTH = 512
const MAX_VERIFICATION_METHOD_ENTRIES = 10
const MAX_ID_LENGTH = 32
// k256 = 57, ML-KEM-768 = 1629, ML-KEM-1024 = 2153, ML-DSA-65 = 2678,
// ML-DSA-87 = 3552
const MAX_DID_KEY_LENGTH = 4096

export function assertValidIncomingOp(
  op: unknown,
): asserts op is plc.OpOrTombstone {
  const byteLength = cborEncode(op).byteLength
  if (byteLength > MAX_OP_BYTES) {
    throw new ServerError(
      400,
      `Operation too large (${MAX_OP_BYTES} bytes maximum in cbor encoding)`,
      'operation_too_large',
    )
  }
  if (!check.is(op, plc.def.opOrTombstone)) {
    throw new ServerError(
      400,
      `Not a valid operation: ${JSON.stringify(op)}`,
      'invalid_operation',
    )
  }
  if (op.type === 'plc_tombstone') {
    return
  }
  if (op.alsoKnownAs.length > MAX_AKA_ENTRIES) {
    throw new ServerError(
      400,
      `To many alsoKnownAs entries (max ${MAX_AKA_ENTRIES})`,
      'invalid_alias',
    )
  }
  const akaDupe = new Set<string>()
  for (const aka of op.alsoKnownAs) {
    if (aka.length > MAX_AKA_LENGTH) {
      throw new ServerError(
        400,
        `alsoKnownAs entry too long (max ${MAX_AKA_LENGTH}): ${aka}`,
        'invalid_alias',
      )
    }
    if (akaDupe.has(aka)) {
      throw new ServerError(
        400,
        `duplicate alsoKnownAs entry: ${aka}`,
        'invalid_alias',
      )
    } else {
      akaDupe.add(aka)
    }
  }
  if (op.rotationKeys.length > MAX_ROTATION_ENTRIES) {
    throw new ServerError(
      400,
      `Too many rotationKey entries (max ${MAX_ROTATION_ENTRIES})`,
      'invalid_rotation_key',
    )
  }
  for (const key of op.rotationKeys) {
    try {
      parseDidKey(key, { plugins: plc.ROTATION_KEY_PLUGINS })
    } catch (err) {
      throw new ServerError(
        400,
        `Invalid rotationKey: ${key}`,
        'invalid_rotation_key',
      )
    }
  }
  const serviceEntries = Object.entries(op.services)
  if (serviceEntries.length > MAX_SERVICE_ENTRIES) {
    throw new ServerError(
      400,
      `To many service entries (max ${MAX_SERVICE_ENTRIES})`,
      'invalid_service',
    )
  }
  for (const [id, service] of serviceEntries) {
    if (id.length > MAX_ID_LENGTH) {
      throw new ServerError(
        400,
        `Service id too long (max ${MAX_ID_LENGTH}): ${id}`,
        'invalid_service',
      )
    }
    if (service.type.length > MAX_SERVICE_TYPE_LENGTH) {
      throw new ServerError(
        400,
        `Service type too long (max ${MAX_SERVICE_TYPE_LENGTH})`,
        'invalid_service',
      )
    }
    if (service.endpoint.length > MAX_SERVICE_ENDPOINT_LENGTH) {
      throw new ServerError(
        400,
        `Service endpoint too long (max ${MAX_SERVICE_ENDPOINT_LENGTH})`,
        'invalid_service',
      )
    }
  }
  const verifyMethods = Object.entries(op.verificationMethods)
  if (verifyMethods.length > MAX_VERIFICATION_METHOD_ENTRIES) {
    throw new ServerError(
      400,
      `Too many Verification Method entries (max ${MAX_VERIFICATION_METHOD_ENTRIES})`,
      'invalid_verification_method',
    )
  }
  for (const [id, key] of verifyMethods) {
    if (id.length > MAX_ID_LENGTH) {
      throw new ServerError(
        400,
        `Verification Method id too long (max ${MAX_ID_LENGTH}): ${id}`,
        'invalid_verification_method',
      )
    }
    if (key.length > MAX_DID_KEY_LENGTH) {
      throw new ServerError(
        400,
        `Verification Method key too long (max ${MAX_DID_KEY_LENGTH}): ${key}`,
        'invalid_verification_method',
      )
    }
    try {
      // perform only minimal did:key syntax checking, with no restrictions on
      // key types
      const multikey = extractMultikey(key) // enforces did:key: prefix
      // enforces base58-btc encoding; @atproto/crypto caps the length at 128
      // characters by default, and the key length is already checked above
      extractPrefixedBytes(multikey, MAX_DID_KEY_LENGTH)
    } catch (err) {
      throw new ServerError(
        400,
        `Invalid verificationMethod key: ${key}`,
        'invalid_verification_method',
      )
    }
  }
}

const HOUR_LIMIT = 10
const DAY_LIMIT = 30
const WEEK_LIMIT = 100

export const enforceOpsRateLimit = (ops: plc.IndexedOperation[]) => {
  const hourAgo = new Date(Date.now() - HOUR)
  const dayAgo = new Date(Date.now() - DAY)
  const weekAgo = new Date(Date.now() - DAY * 7)
  let withinHour = 0
  let withinDay = 0
  let withinWeek = 0
  for (const op of ops) {
    if (op.createdAt > weekAgo) {
      withinWeek++
      if (withinWeek >= WEEK_LIMIT) {
        throw new ServerError(
          400,
          `To many operations within last week (max ${WEEK_LIMIT})`,
          'rate_limit',
        )
      }
    }
    if (op.createdAt > dayAgo) {
      withinDay++
      if (withinDay >= DAY_LIMIT) {
        throw new ServerError(
          400,
          `To many operations within last day (max ${DAY_LIMIT})`,
          'rate_limit',
        )
      }
    }
    if (op.createdAt > hourAgo) {
      withinHour++
      if (withinHour >= HOUR_LIMIT) {
        throw new ServerError(
          400,
          `To many operations within last hour (max ${HOUR_LIMIT})`,
          'rate_limit',
        )
      }
    }
  }
}

// The ETag for a DID is the CID of its most recent operation.
// "If-Match: *" matches any any CID and therefor just ensures the DID is a registered DID.
export const enforceIfMatch = (
  ops: plc.IndexedOperation[],
  ifMatch: string | undefined,
) => {
  if (ifMatch === undefined) {
    return
  }
  const head = ops.at(-1)
  if (!head) {
    throw new ServerError(412, 'DID not registered')
  }
  if (ifMatch === '*') {
    return
  }
  if (ifMatch !== `"${head.cid.toString()}"`) {
    throw new ServerError(
      412,
      'If-Match does not match the most recent operation',
    )
  }
}
