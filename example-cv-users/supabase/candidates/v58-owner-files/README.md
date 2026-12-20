# V58 production PNG/PDF candidate

This draft is for review and isolated rehearsal. Production installation, Worker rollout, and file activation each require approval.

## Verified baseline

Business `main` was `7fd9ba68b2ad9c3398035a0ed9c45080346f646e`. The first candidate commit, `42f1245`, preserves all 22 previously verified V58 application files. The file integration adds to the preserved configuration and history surfaces. It leaves the AI prompts, generation, translation, rewriting, activity classification, and text-save implementation at the recovered V58 baseline.

Production catalog verification found migration `v58_restore_activity_history`, version `20261219144444`, and confirmed the deployed `cv_product_gate.dispatch(text,text)` definition SHA-256 `860f5bcef24a5dcf0c16bd928805eb2e3b1018f818e3921e0f69806e34e88d45`. Its body matches the definition retained in the Alpha 0.5 installation package. The final V58 migration file remains unavailable. The catalog fingerprints and original Worker archive support the existing production baseline.

The increment preserves all 11 dispatcher cases and adds exactly five owner-file cases. It also adds private file tables, forced RLS, and the reviewed limited NOLOGIN receipt role. The R2 receipt function is from the Hosted closed review package, which disambiguates `actor_sid` in the reservation and seal predicates. Installation leaves files disabled. Existing account admission and signing configuration are outside the increment.

## SQL sequence

Run the `.psql` files through `psql -X` from a newly approved, TLS-verified operator window. Each entrypoint enables exit on error. The entrypoints resolve helper files relative to their own directory.

1. Run `00-preflight.psql`. V58 definitions, ACL, Owner policies, target identity, and absence of a previous file installation must match. Reconcile any drift before going further.
2. Run `01-install.closed.psql` as a single transaction, then use a separate connection for `02-readback.closed.psql`. Require `V58_FILE_INCREMENT_CLOSED`. Stage the closed build with the existing production account and signing configuration. Keep file admission closed.
3. After independent acceptance and approval, bind an approved private R2 bucket to `USERS_PRIVATE_FILE_R2` and select `USERS_OWNER_FILE_MANAGED_MODE=v41-native-r2-v1` when preparing production file activation. The checked-in Wrangler configuration ships disabled and declares no bucket. Confirm the two gates and the rollback path before allowing users to upload.
4. For an approved rollback, use `03a-stop-files.psql` to commit file closure independently of dispatcher or ACL drift. Use `03-rollback.closed.psql` to restore the exact V58 dispatcher when its preimage still matches. The scripts retain object rows and file history. Read back `V58_DISPATCHER_RESTORED_FILES_CLOSED` with `04-readback.rollback.psql`, then restore the verified V58 Worker under the separate rollout approval.

The installed dispatcher body SHA-256 is `73f6efd7a7168c0aa277c1966d5d5c51d7f056061bd3d781512d524b8cf41744`. The rollback body SHA-256 is `42dca737376b8494fa3a8d4e49d98aae1538eb31520e649ea6c0a6077c365267`. A rollback with retained file tables intentionally rejects a fresh install. Reconcile retained state separately before reactivation.

## Verification and open acceptance

- The isolated PostgreSQL 17.12 rehearsal ran with verified loopback TLS and the fingerprint-matched V58 dispatcher, actor and text functions. It exercised text and AI routing, history restore, idempotency, the five file operations, fixed references, and owner denial. The rollback retained synthetic text, activity and file records.
- The compiled Worker regression proves signed uploads with an isolated R2 binding, PNG/PDF fixed bytes and cross-owner rejection. Database and Worker isolation cover different layers. The third Hosted B01–B06 result is prior Lab evidence.
- The five test corrections follow the preserved V58 contract. They pin current prompt bytes and planned reserve, check ordinary body drift separately from oversized drift, and assert the current history copy and the original section and revision during restore reconciliation.
- The owner can check a pending request by its original ID. Recovery reads and verifies the existing object and can seal its observed version. The recovery route performs no PUT. It leaves missing and unreserved objects pending and treats an uncertain provider read or seal as an unknown result.
- No production install, production file-behavior acceptance, public rollout, or resource creation was exercised.

## Pending receipt reconciliation

The application first checks the original receipt through its read-only GET. The managed upload binding marks eligible pending receipts, and the user's check then sends a same-origin POST with the original request ID. The worker authenticates the account session and workspace scope. The signed database operation returns the reserved claim only for the original Owner, workspace and session. It derives the object key from that claim and verifies the object key, media type, length and SHA-256. The worker binds the provider version to the immutable key and checks the active session again before requesting the existing seal. The database serializes seal calls by Owner and accepts a repeated seal only for the identical native version.

| State | Result |
| --- | --- |
| Pending row with a complete existing object | Read, verify, and seal without another write to R2. |
| Unreserved row or R2 reports no object | Remains pending. A missing observation cannot establish that a previous write is finished. |
| Failure or uncertainty reading, verifying, or sealing | Remains unknown or pending. The same request can be checked again. |
| Expired session, wrong Owner or changed workspace | Authentication or ownership checks stop recovery. A fresh session cannot acquire the old claim. |
| Concurrent or repeated check | The same immutable object may be verified more than once. The final receipt stays bound to one native version. |

For a record that cannot be reconciled by the original session, an independently authorized operator may capture the original request ID, asset ID, object version, expected digest, and result of a scoped read using the existing audit boundary. Keep the reservation held if the outcome remains uncertain. This package provides no operator override, re-upload, object replacement or data deletion. If investigation requires stopping traffic to files, the independent file stop can be committed before a guarded dispatcher rollback. Both retain the original evidence.
