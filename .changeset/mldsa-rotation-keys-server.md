---
'@did-plc/server': minor
---

- Accept ML-DSA-44 and ML-DSA-65 rotation keys, parsed with the ML-DSA plugins in `@atproto/crypto`. ML-DSA-87 and other key types are still rejected.
- Raise the maximum operation size from 4000 to 14000 bytes of DAG-CBOR.
- Allow `verificationMethods` `did:key` values up to 4096 characters (previously 256), to fit post-quantum public keys such as ML-KEM-1024.
- Temporary: `@atproto/crypto` is installed from a build of bluesky-social/atproto#6150 (head `3b65d2ce` plus a dist-only commit, `fil-forge/atproto#02310888`) until that change is published.
