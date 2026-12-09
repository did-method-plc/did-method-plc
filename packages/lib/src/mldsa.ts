// ML-DSA (FIPS 204) rotation keys.
//
// did:key parsing, formatting and signature verification come from
// @atproto/crypto's opt-in ML-DSA plugins. did:plc rotation keys may be
// secp256k1, P-256, ML-DSA-44 or ML-DSA-65; the plugin list below leaves out
// ML-DSA-87, which did:plc rejects.

import * as crypto from '@atproto/crypto'
import type { ExportableKeypair, ParsedMultikey } from '@atproto/crypto'
import { ml_dsa44, ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'

export const ML_DSA_44_JWT_ALG = crypto.ML_DSA_44_JWT_ALG
export const ML_DSA_65_JWT_ALG = crypto.ML_DSA_65_JWT_ALG

export type MlDsaJwtAlg = typeof ML_DSA_44_JWT_ALG | typeof ML_DSA_65_JWT_ALG

const ML_DSA_JWT_ALGS: readonly string[] = [
  ML_DSA_44_JWT_ALG,
  ML_DSA_65_JWT_ALG,
]

/**
 * The @atproto/crypto plugins used to parse and verify rotation keys. The
 * list leaves out ML-DSA-87, so the library itself rejects those keys with
 * "Unsupported key type".
 */
const ROTATION_KEY_PLUGINS: crypto.DidKeyPlugin[] = [
  crypto.p256Plugin,
  crypto.secp256k1Plugin,
  crypto.mlDsa44Plugin,
  crypto.mlDsa65Plugin,
]

/**
 * Parses a did:key for any supported rotation key type: secp256k1, P-256,
 * ML-DSA-44 or ML-DSA-65. Throws for anything else, including ML-DSA-87.
 */
export const parseDidKey = (did: string): ParsedMultikey =>
  crypto.parseDidKey(did, { plugins: ROTATION_KEY_PLUGINS })

export const formatMlDsaDidKey = (
  jwtAlg: string,
  publicKey: Uint8Array,
): string => {
  if (!ML_DSA_JWT_ALGS.includes(jwtAlg)) {
    throw new Error(`Unsupported ML-DSA parameter set: ${jwtAlg}`)
  }
  return crypto.formatDidKey(jwtAlg, publicKey, {
    plugins: crypto.mlDsaPlugins,
  })
}

/**
 * Verifies a signature against a rotation key did:key. ML-DSA keys use
 * FIPS 204 ML-DSA.Verify (pure mode, empty context) over the message bytes;
 * a wrong-length signature is invalid. ECDSA keys use @atproto/crypto's
 * default (strict, low-S) rules. Throws for unsupported key types.
 */
export const verifySignature = async (
  didKey: string,
  data: Uint8Array,
  sig: Uint8Array,
): Promise<boolean> => {
  return crypto.verifySignature(didKey, data, sig, {
    plugins: ROTATION_KEY_PLUGINS,
  })
}

const randomBytes32 = (): Uint8Array =>
  globalThis.crypto.getRandomValues(new Uint8Array(32))

const NOBLE_DSA = {
  [ML_DSA_44_JWT_ALG]: ml_dsa44,
  [ML_DSA_65_JWT_ALG]: ml_dsa65,
} as const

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
 * anywhere an @atproto/crypto Keypair is accepted. It wraps @atproto/crypto's
 * MlDsaKeypair, which signs hedged with the platform CSPRNG. The
 * `deterministic` and `extraEntropy` options have no equivalent there, so
 * those signatures come from @noble/post-quantum directly.
 */
export class MlDsaKeypair implements ExportableKeypair {
  readonly jwtAlg: MlDsaJwtAlg
  private readonly inner: crypto.MlDsaKeypair
  private readonly seed: Uint8Array
  private readonly deterministic: boolean
  private readonly extraEntropy?: () => Uint8Array
  private secretKey?: Uint8Array

  private constructor(
    jwtAlg: MlDsaJwtAlg,
    seed: Uint8Array,
    opts: MlDsaKeypairOpts,
  ) {
    this.jwtAlg = jwtAlg
    this.seed = seed
    this.inner = new crypto.MlDsaKeypair(jwtAlg, seed, false)
    this.deterministic = opts.deterministic ?? false
    this.extraEntropy = opts.extraEntropy
  }

  static fromSeed(
    jwtAlg: MlDsaJwtAlg,
    seed: Uint8Array,
    opts: MlDsaKeypairOpts = {},
  ): MlDsaKeypair {
    if (!ML_DSA_JWT_ALGS.includes(jwtAlg)) {
      throw new Error(`Unsupported ML-DSA parameter set: ${jwtAlg}`)
    }
    if (seed.length !== 32) {
      throw new Error(`ML-DSA seed must be 32 bytes, got ${seed.length}`)
    }
    return new MlDsaKeypair(jwtAlg, seed.slice(), opts)
  }

  static create(
    jwtAlg: MlDsaJwtAlg,
    opts: MlDsaKeypairOpts = {},
  ): MlDsaKeypair {
    return MlDsaKeypair.fromSeed(jwtAlg, randomBytes32(), opts)
  }

  publicKeyBytes(): Uint8Array {
    return this.inner.publicKeyBytes().slice()
  }

  did(): string {
    return this.inner.did()
  }

  async sign(msg: Uint8Array): Promise<Uint8Array> {
    if (!this.deterministic && !this.extraEntropy) {
      return this.inner.sign(msg)
    }
    const dsa = NOBLE_DSA[this.jwtAlg]
    this.secretKey ??= dsa.keygen(this.seed).secretKey
    const extraEntropy = this.deterministic ? false : this.extraEntropy!()
    return dsa.sign(msg, this.secretKey, { extraEntropy })
  }

  /** Returns the 32-byte seed. */
  async export(): Promise<Uint8Array> {
    return this.seed.slice()
  }
}
