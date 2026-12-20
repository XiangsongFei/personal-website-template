# V58 production PNG/PDF candidate

This draft is **HOLD**. The scripts are for review and isolated rehearsal. Production installation, Worker rollout, and file activation each require approval.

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

The installed dispatcher body SHA-256 is `62cd9c217333aa7a9c672076dbd9ca9c03ef1e257e70434636f715b39ac544df`. The rollback body SHA-256 is `42dca737376b8494fa3a8d4e49d98aae1538eb31520e649ea6c0a6077c365267`. A rollback with retained file tables intentionally rejects a fresh install. Reconcile retained state separately before reactivation.

## Verification and open acceptance

- The isolated PostgreSQL 17.12 rehearsal ran with verified loopback TLS and the fingerprint-matched V58 dispatcher, actor and text functions. It exercised text and AI routing, history restore, idempotency, the five file operations, fixed references, and owner denial. The rollback retained synthetic text, activity and file records.
- The compiled Worker regression proves signed uploads with an isolated R2 binding, PNG/PDF fixed bytes and cross-owner rejection. Database and Worker isolation cover different layers. The third Hosted B01–B06 result is prior Lab evidence.
- Three existing JavaScript tests fail on both the unchanged V58 reconstruction and the integration. They cover the previous AI generation prompt version and two older history presentation assumptions. Those assertions remain intact.
- A failure after an upload receipt is reserved can leave it pending. Reads return an ambiguous or pending state and the app prevents a second object write. There is no automatic reconciliation for that remaining pending receipt. Agree on an operator reconciliation procedure and run production-shaped failure acceptance before activation.
- No production install, production file-behavior acceptance, public rollout, or resource creation was exercised.
