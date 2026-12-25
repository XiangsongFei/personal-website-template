# S5 P7.6 — committed website history (candidate)

## User contract

The existing Preview & publish links and the History page now lead to an owner-only
publication activity list and published versions list. First publication, update,
withdrawal and republication are derived from the committed sequence; a withdrawal
is an activity, not a published snapshot. The number is the existing publication
revision (not a new version numbering scheme). Each entry preserves its original
consented address, time and visibility choices. Historical previews render the
immutable, already-filtered published snapshot in both languages. They do not
read a private draft, generate a new review, alter the current public pointer,
restore, publish or change a reservation. Times display in Asia/Shanghai.

An address-only rename does not create a new publication revision. The historical
address is explicitly labeled as the address at the time of the publication event;
it does not resolve or redirect old URLs. The rename audit is separately retained.

## Boundary

The existing authenticated, signed S5 release dispatcher and current Owner,
Workspace, password-purpose and Session checks are reused. The subordinate
SECURITY INVOKER function is callable only by the existing Writer internally.
No new public RPC, role, table reader, direct browser database capability,
permission to draft reviews, historical file access or anonymous capability is added.
Nonce handling remains the existing signed gateway's normal behavior. The history
operation itself does not write business rows. Private and published version
histories remain distinct; closed or unavailable history does not show sample data.

List reads 20 entries at a time by descending immutable publication revision with
strictly exclusive, bounded safe-integer cursor. Details use a revision, resolved
against the server-owned Site and Owner. Consent and event identity must match;
invalid or missing consent, contradictory snapshots and unexpected fields fail
closed. The client receives neither request IDs nor session/actor/signing fields.
The worker validates the snapshot and its privacy settings and prohibits file
references and method-pair material. All responses are private/no-store.

## Independent installation and stop

Render `p76Install(verifiedActorHash)` using the candidate assembler. Before a
separately authorized actual deployment, verify the exact V65 worker and P75
database preimage (actor, signed dispatcher, release, lock, RLS, effective roles),
current gates and original event/consent/address hashes. The migration installs
only a closed history gate and the tightly scoped internal read function plus
release routing. No existing publication or address data is changed. Re-read the
gate, definitions, permissions, membership, preimage hashes and all other gates
on a fresh connection. Preserve the previous V65 Worker as rollback.

Deploy the fixed, tested Worker; then enable only `publication_history_enabled`
under separate authorization using `p76Control(true)`. The stop uses
`p76Control(false)` and leaves historic records, the published site and its
public pointer unchanged. If the Worker must roll back, retain the additive
closed schema (do not delete any evidence or reset the public site). The file
and historical-file gates remain closed; do not modify AI, DNS, R2, or billing.
