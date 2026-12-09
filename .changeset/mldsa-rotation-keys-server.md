---
'@did-plc/server': minor
---

- Accept ML-DSA-44 and ML-DSA-65 rotation keys. ML-DSA-87 and other key types are still rejected.
- Raise the maximum operation size from 4000 to 14000 bytes of DAG-CBOR.
- Allow `verificationMethods` `did:key` values up to 4096 characters (previously 256), to fit post-quantum public keys such as ML-KEM-1024.
