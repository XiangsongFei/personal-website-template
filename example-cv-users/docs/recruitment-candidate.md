# Managed recruitment candidate

This change is closed by default. It adds a separate opt-in dashboard and signed RPC protocol. It does not install a database schema or activate any binding. The existing synthetic routes stay isolated.

## Release boundary

The entry checks the production build, the existing managed product configuration and an explicit list of stages. A database rollout and actor-specific eligibility are required separately. Missing configuration, mixed environments and absent team permissions deny access. Keep the existing text and publication configuration intact. Never use a local role, test issuer, fake plan, simulator flag or example order to grant a managed capability.

The candidate assembly in scripts/recruitment/install.mjs checks its predecessor and emits a transaction. Source fragments are outside automatic migrations. The extension uses the established private actor, session, signing, replay protection, security hold and workspace ownership rules. Only the authenticated signed RPC is intended for the public API schema. Server routing uses a fixed destination and fresh proofs. Direct table grants to client roles are prohibited.

## Data boundaries

- An account starts with no recruitment card. A private draft can contain controlled career terms and selected highlights. Saving it cannot publish the contents. Only explicitly selected terms, an affirmative search decision, a separate contact choice, a preview of the same values, version and revision may create or replace the approved projection.
- Organization access requires a current membership. Joining uses an application reference without direct contact details. Only separately authorized reviewers may approve new organizations. Operations and business access are distinct.
- Proposals are in-app state records. Pending requests can be declined or blocked. The service checks current recipient and organization eligibility and rolling limits. It never forwards personal contact details or sends mail.
- Job filtering includes all-skills and any-skill logic. Omitted logic means all. Revalidation is required after a revision change. No selection decision, score, external AI, broad export or automated invitation is implemented.
- The assistant requires current criteria, explicit capacity, review, then a single-use human confirmation. Response recovery uses a request identifier, without storing an executable request. No payment provider or subscription simulation is part of the managed candidate.
- The operator view exposes case categories and limited action history. An operator cannot approve their own company or grant themselves recruiting permissions.

## Local validation

Use an isolated checkout with the pinned Node dependencies, the repository's Playwright fixture, and the exact PostgreSQL, Auth and PostgREST images specified in tests/recruitment/stack.mjs. The fixture does not publish a port or pull images. All account data and key material are synthetic. The production-shaped browser origin is served in process. Browser network fallback is disabled.

Build with S5_PRODUCTION_BUILD=1 for the isolated managed tests. Run the named suites in tests/recruitment using node --test. The tests cover signed existing workspace upgrades, two roles changing data concurrently, visibility, shutdown, rejection, independent logical recovery, usage, JD editing and browser behavior. Never point the fixture at a remote project.

## Remaining admission decisions

A local rehearsal does not certify the actual managed service. Require an independently verified recovery point and restore path, approved operational identities, a separate non-production admission check, quota and cost ceilings, rollback monitoring and release-owner review. Keep rollout and new bindings absent until those conditions are proven. The local shutdown candidate removes access while preserving history. It is not a reverse migration or an instruction to remove data.

## Candidate transitions and required review

The offline renderers return SQL strings only. No automatic migration, promotion or operator account is included. The managed entry requires all three revocation event dependencies. Installing the base schema alone leaves the service unavailable, even if someone changes rollout flags.

1. Use `install()` for an absent extension. The distinct `upgradeFromFirst()` candidate only applies to the first private revision. It checks the old function definitions and owners, table count, RLS, login privileges, original actor, project and closed switches. It keeps original receipts, jobs, grant history and anonymous projections. Missing `skillMode` continues to require all selected skills. Old pending requests lapse. No new information becomes visible.
2. Review `eventReadiness()` independently. It reads metadata only. A trigger grant alone cannot prove the right to detach the new Auth trigger. The ordinary fixture role has that grant but lacks ownership. Treat this result as a release blocker. The disposable fixture rehearses `revocationEvents()` only inside its private cluster. Do not attach events to a managed project without an approved, tested restoration path for all three tables and review of Auth availability, contention and failure behavior. Do not grant additional rights to force admission.
3. A verified change to the account, identity or publication suspension invalidates pending requests and approvals. Where the person owns an organization, pending delegation is invalidated for that organization too. The existing credential watermark remains independent.
4. To rehearse closure, the test reads the current generation for each stage and exercises `stopStage(stage, generation)` from 13 to 8. A stale generation fails. Stopping the operations page alone preserves allocation enforcement. Stopping recruitment proposals retires outstanding proposals. The final `shutdown()` revokes the new signed entry and retains data. Check the original account RPC after every step, then verify access, receipts and consent again after a cold start. Logical closure leaves the new triggers attached. Physical removal needs separate owner review and a rollback drill.
5. Explicitly selecting a field from the private workspace creates a versioned copy in the personal draft. Changes to the source require review. A named card requires explicit selection of any prose or site reference. Anonymous cards only expose controlled job information. Replacing an approval rotates the public reference and drops stale bookmarks. A team invitation requires a recipient-created window and individual acceptance.
6. Reports tied to a specific proposal require an existing recipient relationship. Operators with a conflict cannot handle that case. Holds apply only to recruiting activity. A case-specific release requires human confirmation and does not restore old invitations. The service ledger reports scoped allocations and usage without enabling checkout, an entitlement simulator or automatic contact.

For a positive transition rehearsal, use a full checkout containing the first candidate tree and run `node --test scripts/recruitment/verify-upgrade.mjs` from the users application. This test reads only the original SQL fragments from Git objects and checks the assembled digest before creating its own sealed cluster. A missing predecessor or changed digest stops the test. It exercises rollback, policy drift, nonempty anonymous projections, existing bookmarks, cancelled proposals, old job criteria and restart behavior.

Directory access resolves the caller within each statement and independently validates each card. It checks the current caller, organization and role again before returning. A change to a returned card, the extra pagination record or an affirmative contact permission during a route wait rejects the response. Clients must re-read. No cross-request identity or card cache is used. The dashboard requests its unread indicator with the stage check. The trusted Worker and database both require the inbox stage.

For the isolated site integration, run `node --test scripts/recruitment/verify-s5.mjs` with the fixture images, OpenSSL and GnuPG available. This flow installs the private history and local meter definitions and the S5 release, address and history candidates in a disposable database. The file dependency is a closed marker only. It checks an unknown AI receipt without calling a model or issuing usage. Visitor reads use a temporary local recipient. No public site, real website account or external queue is involved. The test covers publication updates and renames, independent recruitment consent, cold restart and shutdown with the original site still readable.

### Binding compatibility

The existing authenticated site profile keeps its original setting names. Only a validated stage list can accompany workspace self-publication. A legacy pilot, a partial publication combination, unexpected file adapter, direct share binding or any other unknown user setting cannot authorize recruitment. File and share services remain unavailable under this candidate profile. Ordinary navigation without a stage or conflicting binding keeps its previous authentication behavior.

The signed publication test also needs a local production-shaped build for its Worker case. It uses the same account for a website status read and a recruitment draft, verifies both stage checks and checks the original website path after closing recruitment. The isolated binding matrix runs in the recruitment suites. No real file, provider, or share is needed.

### Revocation and operational limits

On PG 17.12 the event installer and every signed call verify the complete trigger definitions under an empty search path. Preserve the independent credential watermark. Review the live account and session owner, project and issuer, TLS, membership grantors, the complete dependency set, trigger definitions and lock impact before any change. The direct ownership check still reports false where the installer has only TRIGGER. Do not change table ownership. A pre-existing installer grant must be reconciled by its owner before applying a change.

The separate detachEvents() renderer is for reviewed retirement after shutdown, with external DDL excluded and restore evidence verified. It requires closed switches, a revoked RPC and verifier, the original credential listener and the exact function body. It removes only the extension-owned listener routine and its three validated dependents inside one transaction. Any unexpected object, new dependency, concurrent migration, lock timeout, inconsistent receipt or missing recovery point stops the procedure. Do not run a general schema drop. Compare the independent trigger, membership, ACL, RLS and account inventory after retirement. Reattaching the listeners does not restore the public grants or reopen the service. A rollback within one session does not verify a durable restore.

The dashboard pauses background reads after two idle minutes and rechecks access before displaying the view again. Transient read errors use bounded backoff. The personal support counter uses the existing rolling 24-hour report cap. Organization task capacity remains explicitly allocated and independent of support. The client timer is not an account spending cap. Keep the service closed until real service budgets, continuity and authorized review identities are verified.

The local browser suite also supports RECRUITMENT_BROWSER=chrome with an existing Chrome installation. Keep the isolated network policy and all assertions unchanged.
