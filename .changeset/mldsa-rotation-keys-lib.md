---
'@did-plc/lib': minor
---

- Accept ML-DSA-44 and ML-DSA-65 (FIPS 204) rotation keys when verifying operation signatures. Parsing and verification use the opt-in ML-DSA plugins in `@atproto/crypto`; ML-DSA-87 and other key types are rejected.
- Add `MlDsaKeypair`, an ML-DSA keypair derived from a 32-byte seed that works with the existing operation builders, plus `parseDidKey`, `verifySignature` and `formatMlDsaDidKey`.
- Temporary: `@atproto/crypto` is installed from `github:fil-forge/atproto#02310888972ef7b87d5d0bb125a0a34e1e326d03&path:packages/crypto`: the head of bluesky-social/atproto#6150 (`3b65d2ce`) plus one commit that adds only the built `dist/`, on branch `hannahhoward/mldsa-dist`, until that change is published. Do not release with this dependency.
