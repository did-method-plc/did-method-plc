// ML-DSA (FIPS 204) rotation keys.
//
// @atproto/crypto only knows secp256k1 and P-256. This module adds ML-DSA-44
// and ML-DSA-65 did:keys and signatures, and delegates every other key type
// to @atproto/crypto. It is self-contained so it can move into
// @atproto/crypto later.

import * as crypto from '@atproto/crypto'
import type { ExportableKeypair, ParsedMultikey } from '@atproto/crypto'
import { ml_dsa44, ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import * as uint8arrays from 'uint8arrays'

export const ML_DSA_44_JWT_ALG = 'ML-DSA-44'
export const ML_DSA_65_JWT_ALG = 'ML-DSA-65'

export type MlDsaJwtAlg = typeof ML_DSA_44_JWT_ALG | typeof ML_DSA_65_JWT_ALG

type MlDsaParams = {
  jwtAlg: MlDsaJwtAlg
  // unsigned-varint encoding of the multicodec code
  prefix: Uint8Array
  publicKeyLength: number
  signatureLength: number
  dsa: typeof ml_dsa44
}

const PARAMS: readonly MlDsaParams[] = [
  {
    jwtAlg: ML_DSA_44_JWT_ALG,
    prefix: new Uint8Array([0x90, 0x24]), // mldsa-44-pub, 0x1210
    publicKeyLength: 1312,
    signatureLength: 2420,
    dsa: ml_dsa44,
  },
  {
    jwtAlg: ML_DSA_65_JWT_ALG,
    prefix: new Uint8Array([0x91, 0x24]), // mldsa-65-pub, 0x1211
    publicKeyLength: 1952,
    signatureLength: 3309,
    dsa: ml_dsa65,
  },
]

const paramsForAlg = (jwtAlg: string): MlDsaParams => {
  const params = PARAMS.find((p) => p.jwtAlg === jwtAlg)
  if (!params) {
    throw new Error(`Unsupported ML-DSA parameter set: ${jwtAlg}`)
  }
  return params
}

const hasPrefix = (bytes: Uint8Array, prefix: Uint8Array): boolean =>
  bytes.length >= prefix.length && prefix.every((b, i) => bytes[i] === b)

type ParsedMlDsaKey = ParsedMultikey & { params: MlDsaParams }

// Returns null when the did:key is not an ML-DSA key; throws when it is an
// ML-DSA key with the wrong public key length.
const parseMlDsaDidKey = (did: string): ParsedMlDsaKey | null => {
  const multikey = crypto.extractMultikey(did)
  const prefixed = crypto.extractPrefixedBytes(multikey)
  const params = PARAMS.find((p) => hasPrefix(prefixed, p.prefix))
  if (!params) return null
  const keyBytes = prefixed.slice(params.prefix.length)
  if (keyBytes.length !== params.publicKeyLength) {
    throw new Error(
      `Invalid ${params.jwtAlg} public key length: ${keyBytes.length}`,
    )
  }
  return { jwtAlg: params.jwtAlg, keyBytes, params }
}

/**
 * Parses a did:key for any supported rotation key type: secp256k1, P-256,
 * ML-DSA-44 or ML-DSA-65. Throws for anything else.
 */
export const parseDidKey = (did: string): ParsedMultikey => {
  const mldsa = parseMlDsaDidKey(did)
  if (mldsa) {
    return { jwtAlg: mldsa.jwtAlg, keyBytes: mldsa.keyBytes }
  }
  return crypto.parseDidKey(did)
}

export const formatMlDsaDidKey = (
  jwtAlg: string,
  publicKey: Uint8Array,
): string => {
  const params = paramsForAlg(jwtAlg)
  if (publicKey.length !== params.publicKeyLength) {
    throw new Error(
      `Invalid ${params.jwtAlg} public key length: ${publicKey.length}`,
    )
  }
  const prefixed = uint8arrays.concat([params.prefix, publicKey])
  return `did:key:z${uint8arrays.toString(prefixed, 'base58btc')}`
}

/**
 * Verifies a signature against a did:key. ML-DSA keys use FIPS 204
 * ML-DSA.Verify (pure mode, empty context) over the message bytes; a
 * wrong-length signature is invalid. Other key types are verified by
 * @atproto/crypto with its default (strict, low-S) rules.
 */
export const verifySignature = async (
  didKey: string,
  data: Uint8Array,
  sig: Uint8Array,
): Promise<boolean> => {
  const mldsa = parseMlDsaDidKey(didKey)
  if (!mldsa) {
    return crypto.verifySignature(didKey, data, sig)
  }
  if (sig.length !== mldsa.params.signatureLength) {
    return false
  }
  return mldsa.params.dsa.verify(sig, data, mldsa.keyBytes)
}

const randomBytes32 = (): Uint8Array =>
  globalThis.crypto.getRandomValues(new Uint8Array(32))

export type MlDsaKeypairOpts = {
  /**
   * Sign deterministically (FIPS 204 deterministic variant) instead of the
   * default hedged signing. Verification is the same either way.
   */
  deterministic?: boolean
  /**
   * Source of the 32 random bytes used by hedged signing. Defaults to the
   * platform CSPRNG. Ignored when `deterministic` is set.
   */
  extraEntropy?: () => Uint8Array
}

/**
 * An ML-DSA-44 or ML-DSA-65 keypair, derived from a 32-byte seed, usable
 * anywhere an @atproto/crypto Keypair is accepted.
 */
export class MlDsaKeypair implements ExportableKeypair {
  readonly jwtAlg: MlDsaJwtAlg
  private readonly params: MlDsaParams
  private readonly seed: Uint8Array
  private readonly secretKey: Uint8Array
  private readonly publicKey: Uint8Array
  private readonly didKey: string
  private readonly deterministic: boolean
  private readonly extraEntropy?: () => Uint8Array

  private constructor(
    params: MlDsaParams,
    seed: Uint8Array,
    opts: MlDsaKeypairOpts,
  ) {
    const { secretKey, publicKey } = params.dsa.keygen(seed)
    this.jwtAlg = params.jwtAlg
    this.params = params
    this.seed = seed
    this.secretKey = secretKey
    this.publicKey = publicKey
    this.didKey = formatMlDsaDidKey(params.jwtAlg, publicKey)
    this.deterministic = opts.deterministic ?? false
    this.extraEntropy = opts.extraEntropy
  }

  static fromSeed(
    jwtAlg: MlDsaJwtAlg,
    seed: Uint8Array,
    opts: MlDsaKeypairOpts = {},
  ): MlDsaKeypair {
    if (seed.length !== 32) {
      throw new Error(`ML-DSA seed must be 32 bytes, got ${seed.length}`)
    }
    return new MlDsaKeypair(paramsForAlg(jwtAlg), seed.slice(), opts)
  }

  static create(
    jwtAlg: MlDsaJwtAlg,
    opts: MlDsaKeypairOpts = {},
  ): MlDsaKeypair {
    return MlDsaKeypair.fromSeed(jwtAlg, randomBytes32(), opts)
  }

  publicKeyBytes(): Uint8Array {
    return this.publicKey.slice()
  }

  did(): string {
    return this.didKey
  }

  async sign(msg: Uint8Array): Promise<Uint8Array> {
    const extraEntropy = this.deterministic
      ? false
      : (this.extraEntropy ?? randomBytes32)()
    return this.params.dsa.sign(msg, this.secretKey, { extraEntropy })
  }

  /** Returns the 32-byte seed. */
  async export(): Promise<Uint8Array> {
    return this.seed.slice()
  }
}
