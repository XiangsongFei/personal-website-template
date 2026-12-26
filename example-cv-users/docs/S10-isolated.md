# ECV-S810-R192 · in-app contact rehearsal

This local-only branch follows S8.9 and S9.7–9.8. Each test creates its own offline authority, Worker and network-disabled PostgreSQL 17.12 container. Never use actual account credentials, company information, or personal data. This rehearsal has no message text, sends no email, SMS or third-party request, and enables no job posting, attachment or billing capability.

## Run

From example-cv-users use the existing Node 24.22.1, rootless Docker context with postgres:17.12-bookworm already present, tmux, ss, flock and curl. Use npm ci, npm run typecheck and npm run build. Start scripts/start-s10-preview.sh and stop scripts/stop-s10-preview.sh. The loopback default is 40180. A four-hour shutdown discards the synthetic cluster. S5 session qualification has its own shorter window. Use distinct browser profiles even across ports.

See S9-isolated.md for fixture codes. The synthetic authentication constant is exported by tests/auth-fixture.mjs. Use A for opt-in and D for a recruiter in G. A must publish a talent version and separately choose discovery and contact. D selects the organization, finds the synthetic person and proposes contact. A opens /dashboard/notifications, marks read, accepts, declines or ignores. These actions expose no private coordinates. G may open verified organization records from the enterprise contact panel. R is a synthetic reviewer only. D and E belong to different organizations. F is frozen.

## Boundaries

The Worker requires both prior local gates and USERS_S10_MODE set to synthetic-only. Actual binding creation is restricted to the joint harness. Only then does the verified Dashboard expose the center. The existing same-origin POST /api/talent supports action notifications with a payload validated in scripts/s10/store.mjs. Read commands mail and badge never accept a caller identity. The mail command takes a zero-based page, optionally scoped to an organization. Mutations take a request UUID and are replayable only for the same verified actor and identical command. The existing S9 intent and respond actions route through the same authorization path. A failed acknowledgement can be reconciled using the original key during the same inbox session.

The database requires all three candidate scripts in order. Keep the feature closed until they succeed. The development harness activates it only on its new cluster. The application role has no direct grants to private tables. The migration restricts the old S9 RPC and wraps its existing validation. A delivery holds a reference, recipient and timestamps. Receipts have no résumé contents. Existing invitations can be linked only through currently authorized projections. Terminal states omit candidate identity, including after changes to visibility. Expiration is computed at read and action time. Revoking a projection cancels pending proposals. Completed outcomes remain private status receipts.

Company owners and admins see their organization. HR sees only their own requests. Viewers cannot read contact history. Disabled organizations, invalid sessions and removed members cannot reuse old entries. Candidate read flags are private. Accepting contact does not authorize disclosure of a telephone number or email. Badge suppression changes only presentation. Opt-out and company blocking cancel pending invitations; re-enabling does not restore them. The isolated policy applies a 10-minute cooldown, a limit of 10 proposals per organization and 5 per recipient over 24 hours. These limits are development choices and need review before real use. Inactive pages and offline clients may retain previously rendered information. No server can revoke content that has already been read.

## Checks

Use Playwright 1.65.2 installed in .runtime/s8-tools, its matching Chromium, and existing browser libraries. No tests require a public connection. The following use independent containers and ports.

```sh
node --test --test-concurrency=2 tests/s10/{schema,lifecycle,organization,preferences,limits,protection,worker}.mjs
node --test --test-concurrency=1 tests/s10/{browser,responses,keyboard}.mjs
```

The S10 browser test runs on 40181. Other tests use 40183, 40184 and 40188. Screenshots and video are synthetic only. Simulated touch, viewport and keyboard results are not physical-device acceptance. Production signing, privacy retention, legal review, real identity verification, durable operations and external delivery remain out of scope.
