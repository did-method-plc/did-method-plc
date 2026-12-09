---
'@did-plc/lib': minor
---

- Accept ML-DSA-44 and ML-DSA-65 (FIPS 204) rotation keys when verifying operation signatures. Other key types are still verified by `@atproto/crypto`.
- Add `MlDsaKeypair`, an ML-DSA keypair derived from a 32-byte seed that works with the existing operation builders, plus `parseDidKey`, `verifySignature` and `formatMlDsaDidKey`.
