---
'@did-plc/lib': minor
---

- Accept ML-DSA-44 and ML-DSA-65 (FIPS 204) rotation keys when verifying operation signatures, using the opt-in ML-DSA plugins in `@atproto/crypto`. ML-DSA-87 and other key types are rejected.
- Export `ROTATION_KEY_PLUGINS`, the `@atproto/crypto` plugin list for rotation keys (P-256, secp256k1, ML-DSA-44, ML-DSA-65). The existing operation builders sign with `@atproto/crypto`'s `MlDsaKeypair` like any other keypair.
- Temporary: `@atproto/crypto` is installed from `github:fil-forge/atproto#02310888972ef7b87d5d0bb125a0a34e1e326d03&path:packages/crypto`: the head of bluesky-social/atproto#6150 (`3b65d2ce`) plus one commit that adds only the built `dist/`, on branch `hannahhoward/mldsa-dist`, until that change is published. Do not release with this dependency.
