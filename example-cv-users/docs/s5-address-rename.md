# S5 P75 — platform address changes (closed candidate)

## Product contract

V63's My website and Preview & publish workspaces stay separate. Only My website → Website addresses can initiate a change. Existing exact-subdomain users keep that URL until they explicitly confirm a new address. A new address uses `https://sites.example-cv.com/<slug>`; no DNS record, certificate, Worker, storage binding or paid resource is created per user. Custom or wildcard subdomains remain out of scope.

Checking availability discloses a boolean, not another owner's identifier. Confirming an available name moves the current reservation. An existing published site serves the **same immutable public snapshot**, at the same publication revision and visibility, at the new path. Saved-but-unpublished content never participates. A never-published or withdrawn site remains private. Both language routes of the former address return 404, without a redirect. The old name is permanently retired for v1, including for the same owner; reclaim/redirect is a separate future policy. The UI warns before confirmation. Rename does not create a new publication event and does not modify existing events, consent, private text, files or history.

## Safety and scope

- Reuse the signed owner dispatcher, transport, account/session and workspace lock. The API accepts only exact normalized labels and fixed command shapes, with the current address, state, publication revision and snapshot ID as a compare-and-swap precondition.
- `s5_address_changes` is a private FORCE RLS append-only receipt and retired-name registry. No caller or projection role gets direct table access. Its minimal identifiers are retained independently of deletion of the old workspace, so retired names cannot be reallocated. A successful request is bound to its actor, session, site and exact request digest.
- The exclusive transaction advisory lock is taken before the existing shared S5 actor lock for a rename. It serializes with reservations, publications, operator controls and the public reader. A conflict, missing permission, stale review or statement failure rolls back the entire move. No old public bytes are copied to a draft or to a new snapshot.
- Only the two required address columns on the domain and pointer tables gain WRITE grants, guarded by restrictive per-transaction receipt policy. The visitor checks the existing publication consent and original snapshot against the immutable address-change receipt. Its signed reader and public Worker are otherwise unchanged. The new schema and gate start closed; rollback of a failed installation is transactional.
- Address lookup shares the existing hourly budget. A maximum of three committed changes per owner per hour limits name churn. Pending result is reconciled with the same request ID; no automatic mutation retry. A separate session-scoped browser receipt marker is preserved during same-account reload and cleared on logout/account change.
- Existing first-publish, public-visitor, stop/suspend, and private gates remain authoritative. Turning off rename does not unpublish sites or restore retired names. Files and AI are unchanged.

## Release and recovery boundary

This directory is a candidate, **not** a production installation approval. Generate the exact SQL offline via `p75Install(actorHash)` from the pinned P74 installation source. Do not execute unrendered SQL. Before any separately approved production change:
1. Verify current Users and public Reader deployments and main SHA; use a read-only metadata preflight for the pinned signatures, owner/role, ACL/RLS, advisory lock trigger, and current gate values. Compare the P74 policy/function fingerprints; on drift stop. Verify a protective restoration point for touched structural objects, the existing domains and pointers. Do not export signing material or CV bodies.
2. Install with `rename_enabled=false` in one transaction under the existing S5 interlock; independently read back definitions, gate, role membership and that all existing pointers and immutable snapshot/event fingerprints remain unchanged. No new DNS, Worker routes or private material.
3. Deploy the reviewed Users bundle with existing settings and bindings, retaining V63 as rollback. The visitor/reader Workers do not need redeployment. Verify existing public routes, anonymous rejection and authenticated owner UI; no user content or address is changed during this step.
4. Open only the new rename gate using `p75Control('on')` after approval. Validate scoped synthetic owners, positive and negative routes and cleanup without modifying the actual owner's existing site. Never claim a hosted acceptance from local tests.
5. Emergency stop: `p75Control('off')`. Roll back Users to V63 if necessary; leave the compatible reader SQL, retired-name registry and current pointers in place. Once any move has committed, a destructive reverse migration or blindly restoring the former routing policy would break valid public sites; do not do it. Before any move exists, a separately reviewed exact structural rollback is possible. Missing readback, unknown effects or permission drift: HOLD.

## Local verification commands

Use the repository-pinned Node runtime (24.22.1). The DB and browser fixtures use disposable local PostgreSQL 17.12, synthetic accounts and signing keys; all application/visitor egress is intercepted. No production or Hosted connection is permitted for these tests.

```sh
npm run typecheck
node --test tests/s5-p75-address.test.mjs
node --test --test-name-pattern='P75 closed migration' tests/s5-p75-db.mjs
S5_PRODUCTION_BUILD=1 npm run build
node scripts/s5/visitor-build.mjs
# Set S5_PLAYWRIGHT_MODULE to the installed Playwright module and
# S5_VISITOR_BUILD_DIR to the local visitor output directory.
node --test --test-name-pattern='P75 address-only move' tests/browser/s5-p75-rename.mjs
```

Required cases: closed migration; predecessor fingerprint rejection; verified subdomain to shared path; existing public snapshot byte equality and unchanged consent; stale review and stale pointer; taken, retired and malformed name; simultaneous name contention; injected rollback after address write; private/withdrawn remain unpublished; owner isolation and direct table/function denial; receipt replay and account-scoped browser marker; both bilingual routes and old 404; ordinary publish/update/withdraw/republish continue under the new name; emergency close keeps moved public content accessible.
