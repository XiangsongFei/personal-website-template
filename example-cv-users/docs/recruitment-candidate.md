# Managed recruitment candidate

This change is closed by default. It adds a separate opt-in dashboard and signed RPC protocol. It does not install a database schema or activate any binding. The existing synthetic routes stay isolated.

## Release boundary

The entry checks the production build, the existing managed product configuration and an explicit list of stages. A database rollout and actor-specific eligibility are required separately. Missing configuration, mixed environments and absent team permissions deny access. Keep the existing text and publication configuration intact. Never use a local role, test issuer, fake plan, simulator flag or example order to grant a managed capability.

The candidate assembly in scripts/recruitment/install.mjs checks its predecessor and emits a transaction. Source fragments are outside automatic migrations. The extension uses the established private actor, session, signing, replay protection, security hold and workspace ownership rules. Only the authenticated signed RPC is intended for the public API schema. Server routing uses a fixed destination and fresh proofs. Direct table grants to client roles are prohibited.

## Data boundaries

- An account starts with no recruitment card. A private draft is a set of controlled career terms. Saving it cannot publish the contents. Only explicitly selected terms, an affirmative search decision, a separate contact choice, a preview of the same values, version and revision may create or replace the anonymous projection.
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
