import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cborEncode } from '@atproto/common'
import { Secp256k1Keypair } from '@atproto/crypto'
import * as plc from '@did-plc/lib'
import { base58btc } from 'multiformats/bases/base58'
import type { CloseFn } from './_util.js'
import { runTestServer } from './_util.js'

const seed = (n: number) => new Uint8Array(32).fill(n)

describe('ML-DSA rotation keys', () => {
  let close: CloseFn
  let url: string
  let client: plc.Client

  const pq1 = plc.MlDsaKeypair.fromSeed(plc.ML_DSA_65_JWT_ALG, seed(1), {
    deterministic: true,
  })
  const pq2 = plc.MlDsaKeypair.fromSeed(plc.ML_DSA_65_JWT_ALG, seed(2), {
    deterministic: true,
  })
  let k256: Secp256k1Keypair

  beforeAll(async () => {
    const server = await runTestServer({ dbSchema: 'mldsa' })
    close = server.close
    url = server.url
    client = new plc.Client(url)
    k256 = await Secp256k1Keypair.import(seed(3))
  })

  afterAll(async () => {
    if (close) await close()
  })

  // A genesis op padded with three long alsoKnownAs entries and eight extra
  // service endpoints whose total length is tuned so that the op encodes to
  // exactly `target` bytes. ML-DSA signatures have a fixed length, so the
  // encoded size grows one byte per padding character (within one CBOR
  // length-prefix size).
  const genesisOfSize = async (target: number) => {
    let pad = 2000
    for (let attempt = 0; attempt < 5; attempt++) {
      const unsigned = plc.formatAtprotoOp({
        signingKey: k256.did(),
        handle: 'alice.example.com',
        pds: 'https://pds.example.com',
        rotationKeys: [pq1.did(), pq2.did(), k256.did()],
        prev: null,
      })
      for (let i = 0; i < 3; i++) {
        unsigned.alsoKnownAs.push(`at://${i}${'a'.repeat(240)}.example`)
      }
      for (let i = 0; i < 8; i++) {
        const len = Math.floor(pad / 8) + (i < pad % 8 ? 1 : 0)
        unsigned.services[`pad${i}`] = {
          type: 'Padding',
          endpoint: `https://${'a'.repeat(len)}.example`,
        }
      }
      const op = await plc.addSignature(unsigned, pq1)
      const size = cborEncode(op).byteLength
      if (size === target) {
        return { op, did: await plc.didForCreateOp(op) }
      }
      pad += target - size
    }
    throw new Error(`could not build a ${target}-byte op`)
  }

  const post = (did: string, op: unknown) =>
    fetch(`${url}/${did}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(op),
    })

  it('accepts an ML-DSA-65 signed op of exactly 14000 bytes', async () => {
    const { op, did } = await genesisOfSize(14000)
    const res = await post(did, op)
    expect(res.status, await res.text()).toBe(200)
    const data = await client.getDocumentData(did)
    expect(data.rotationKeys).toEqual([pq1.did(), pq2.did(), k256.did()])
  })

  it('rejects an op of 14001 bytes', async () => {
    const { op, did } = await genesisOfSize(14001)
    const res = await post(did, op)
    expect(res.status).toBe(400)
    expect((await res.json()).message).toContain('Operation too large')
  })

  // did:key with the given multicodec varint prefix and deterministic
  // non-zero key bytes; the server checks verification methods for syntax only
  const fakeDidKey = (prefix: number[], keyLength: number) => {
    const bytes = new Uint8Array(prefix.length + keyLength)
    bytes.set(prefix)
    for (let i = 0; i < keyLength; i++) {
      bytes[prefix.length + i] = (i * 151 + 7) % 256
    }
    return `did:key:${base58btc.encode(bytes)}`
  }

  it('accepts a post-quantum op with an ML-KEM-1024 verification method', async () => {
    // mlkem-1024-pub (0x120d) with a 1568-byte key, x25519-pub (0xec)
    const mlkem1024 = fakeDidKey([0x8d, 0x24], 1568)
    const x25519 = fakeDidKey([0xec, 0x01], 32)
    expect(mlkem1024.length).toBe(2153)
    const unsigned = plc.formatAtprotoOp({
      signingKey: k256.did(),
      handle: 'alice.example.com',
      pds: 'https://pds.example.com',
      rotationKeys: [pq1.did(), pq2.did(), k256.did()],
      prev: null,
    })
    unsigned.verificationMethods['wrap'] = x25519
    unsigned.verificationMethods['wrap-pq'] = mlkem1024
    const op = await plc.addSignature(unsigned, pq1)
    // a typical post-quantum op, about 12.3 KB
    expect(cborEncode(op).byteLength).toBeGreaterThan(12000)
    const did = await plc.didForCreateOp(op)
    const res = await post(did, op)
    expect(res.status, await res.text()).toBe(200)
    const data = await client.getDocumentData(did)
    expect(data.verificationMethods['wrap-pq']).toEqual(mlkem1024)
    const doc = await client.getDocument(did)
    const method = (id: string) =>
      doc.verificationMethod.find((vm) => vm.id === `${did}#${id}`)
    expect(method('wrap-pq')).toMatchObject({
      type: 'Multikey',
      publicKeyMultibase: mlkem1024.slice('did:key:'.length),
    })
    expect(method('wrap')).toMatchObject({
      type: 'Multikey',
      publicKeyMultibase: x25519.slice('did:key:'.length),
    })
  })

  it('accepts a 4096-character verification method key and rejects 4097', async () => {
    const keyOfLength = (n: number) => `did:key:z${'2'.repeat(n - 9)}`
    const submit = async (key: string) => {
      const unsigned = plc.formatAtprotoOp({
        signingKey: k256.did(),
        handle: 'alice.example.com',
        pds: 'https://pds.example.com',
        rotationKeys: [pq1.did()],
        prev: null,
      })
      unsigned.verificationMethods['long'] = key
      const op = await plc.addSignature(unsigned, pq1)
      return post(await plc.didForCreateOp(op), op)
    }

    const ok = await submit(keyOfLength(4096))
    expect(ok.status, await ok.text()).toBe(200)

    const tooLong = await submit(keyOfLength(4097))
    expect(tooLong.status).toBe(400)
    expect((await tooLong.json()).message).toContain(
      'Verification Method key too long',
    )
  })

  it('rejects an ML-DSA-87 rotation key', async () => {
    // mldsa-87-pub (0x1212) with a 2592-byte key
    const bytes = new Uint8Array(2 + 2592)
    bytes.set([0x92, 0x24])
    const mldsa87 = `did:key:${base58btc.encode(bytes)}`
    const unsigned = plc.formatAtprotoOp({
      signingKey: k256.did(),
      handle: 'alice.example.com',
      pds: 'https://pds.example.com',
      rotationKeys: [pq1.did(), mldsa87],
      prev: null,
    })
    const op = await plc.addSignature(unsigned, pq1)
    const did = await plc.didForCreateOp(op)
    const res = await post(did, op)
    expect(res.status).toBe(400)
    expect((await res.json()).message).toContain('Invalid rotationKey')
  })
})
