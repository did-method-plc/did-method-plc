import { describe, expect, it } from 'vitest'
import { cidForCbor } from '@atproto/common'
import {
  ML_DSA_44_JWT_ALG,
  ML_DSA_65_JWT_ALG,
  MlDsaKeypair,
  Secp256k1Keypair,
  parseDidKey,
  verifySignature,
} from '@atproto/crypto'
import * as uint8arrays from 'uint8arrays'
import * as operations from '../src/operations.js'
import { InvalidSignatureError } from '../src/error.js'

const seed = (n: number) => new Uint8Array(32).fill(n)

const opts = { plugins: operations.ROTATION_KEY_PLUGINS }

const sets = [
  { jwtAlg: ML_DSA_44_JWT_ALG, code: 0x1210, keyLen: 1312, sigLen: 2420 },
  { jwtAlg: ML_DSA_65_JWT_ALG, code: 0x1211, keyLen: 1952, sigLen: 3309 },
] as const

const cat = (parts: ArrayLike<number>[]) =>
  uint8arrays.concat(parts.map((p) => Uint8Array.from(p)))

const multikeyBytes = (did: string) =>
  uint8arrays.fromString(did.slice('did:key:z'.length), 'base58btc')

const didKeyFromBytes = (bytes: Uint8Array) =>
  `did:key:z${uint8arrays.toString(bytes, 'base58btc')}`

describe.each(sets)(
  '$jwtAlg rotation keys',
  ({ jwtAlg, code, keyLen, sigLen }) => {
    const key = new MlDsaKeypair(jwtAlg, seed(1), false)
    const other = new MlDsaKeypair(jwtAlg, seed(2), false)

    const create = () =>
      operations.createOp({
        signer: key,
        signingKey: 'did:key:zQ3shXjHeiBuRCKmM36cuYnm7YEMzhGnCmCyW92sRJ9pribSF',
        handle: 'alice.example.com',
        pds: 'https://example.com',
        // a secp256k1 key first, so ML-DSA sigs are also tried against it
        rotationKeys: [
          'did:key:zQ3shXjHeiBuRCKmM36cuYnm7YEMzhGnCmCyW92sRJ9pribSF',
          key.did(),
          other.did(),
        ],
      })

    it('encodes the did:key with the multicodec prefix and raw public key', () => {
      const varint = [(code & 0x7f) | 0x80, code >> 7]
      expect(multikeyBytes(key.did())).toEqual(
        cat([varint, key.publicKeyBytes()]),
      )
      const parsed = parseDidKey(key.did(), opts)
      expect(parsed.jwtAlg).toBe(jwtAlg)
      expect(parsed.keyBytes).toEqual(key.publicKeyBytes())
      expect(parsed.keyBytes.length).toBe(keyLen)
    })

    it('signs and verifies create, update and tombstone ops', async () => {
      const { op, did } = await create()
      expect(uint8arrays.fromString(op.sig, 'base64url').length).toBe(sigLen)
      await operations.assureValidCreationOp(did, op)

      const update = await operations.updateHandleOp(op, other, 'bob.example')
      expect(await operations.assureValidSig(op.rotationKeys, update)).toBe(
        other.did(),
      )

      const tombstone = await operations.tombstoneOp(
        await cidForCbor(update),
        key,
      )
      expect(await operations.assureValidSig(op.rotationKeys, tombstone)).toBe(
        key.did(),
      )
    })

    it('derives the key from the seed and signs hedged', async () => {
      const again = await MlDsaKeypair.import(jwtAlg, seed(1))
      expect(again.did()).toBe(key.did())
      const msg = new Uint8Array([1, 2, 3])
      const sig = await again.sign(msg)
      expect(await verifySignature(key.did(), msg, sig, opts)).toBe(true)
      expect(sig).not.toEqual(await key.sign(msg))
    })

    it('rejects a tampered op', async () => {
      const { op } = await create()
      const tampered = { ...op, alsoKnownAs: ['at://mallory.example.com'] }
      await expect(
        operations.assureValidSig(op.rotationKeys, tampered),
      ).rejects.toThrow(InvalidSignatureError)
    })

    it('rejects a wrong-length signature', async () => {
      const { op } = await create()
      const sig = uint8arrays.fromString(op.sig, 'base64url')
      for (const bad of [sig.slice(0, -1), cat([sig, [0]])]) {
        const badOp = { ...op, sig: uint8arrays.toString(bad, 'base64url') }
        await expect(
          operations.assureValidSig(op.rotationKeys, badOp),
        ).rejects.toThrow(InvalidSignatureError)
      }
    })

    it('rejects a wrong-length public key', () => {
      const bytes = multikeyBytes(key.did())
      expect(() =>
        parseDidKey(didKeyFromBytes(bytes.slice(0, -1)), opts),
      ).toThrow()
      expect(() =>
        parseDidKey(didKeyFromBytes(cat([bytes, [0]])), opts),
      ).toThrow()
    })
  },
)

describe('ML-DSA parameter sets', () => {
  const k44 = new MlDsaKeypair(ML_DSA_44_JWT_ALG, seed(3), false)
  const k65 = new MlDsaKeypair(ML_DSA_65_JWT_ALG, seed(3), false)
  const msg = new Uint8Array([4, 5, 6])

  it('rejects a signature from the other parameter set', async () => {
    expect(
      await verifySignature(k65.did(), msg, await k44.sign(msg), opts),
    ).toBe(false)
    expect(
      await verifySignature(k44.did(), msg, await k65.sign(msg), opts),
    ).toBe(false)
  })

  it('rejects a public key labelled with the other parameter set', () => {
    const relabel = (did: string, prefix: number[]) =>
      didKeyFromBytes(cat([prefix, multikeyBytes(did).slice(2)]))
    expect(() => parseDidKey(relabel(k44.did(), [0x91, 0x24]), opts)).toThrow()
    expect(() => parseDidKey(relabel(k65.did(), [0x90, 0x24]), opts)).toThrow()
  })

  it('rejects ML-DSA-87 keys', () => {
    // mldsa-87-pub (0x1212) with a 2592-byte key
    const did = didKeyFromBytes(cat([[0x92, 0x24], new Uint8Array(2592)]))
    expect(() => parseDidKey(did, opts)).toThrow('Unsupported key type')
  })

  it('still verifies secp256k1 rotation keys', async () => {
    const k256 = await Secp256k1Keypair.import(seed(5))
    expect(
      await verifySignature(k256.did(), msg, await k256.sign(msg), opts),
    ).toBe(true)
    expect(parseDidKey(k256.did(), opts).jwtAlg).toBe('ES256K')
  })
})
