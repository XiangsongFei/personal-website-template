# Enterprise rehearsal on top of S8

Use only the disposable profile database, fake identities and fictional organization information. This draft depends on the S8 draft. Do not install either candidate on Hosted. No live authorization, messages, paid services, files or production credentials are required.

## Running locally

From example-cv-users on Linux, use Node 24.22.1, tmux, curl, ss, a local rootless Docker context and the pre-existing postgres:17.12-bookworm image. Run npm ci and npm run build. Start scripts/start-s9-preview.sh on a free 39180 loopback port. Use scripts/stop-s9-preview.sh for an identity-checked shutdown. The four-hour timer invokes the same cleanup. Stopping the preview discards its synthetic database. The restart test exercises a Worker and database restart inside one fixture lifetime. It does not promise recovery after the fixture is destroyed.

Open /login on the loopback origin. Use user-{letter}@example.invalid in lowercase and the test constant in tests/auth-fixture.mjs. Separate browser profiles isolate the accounts. A is a candidate, B can apply, C can receive membership, D belongs to verified synthetic G, E belongs to unverified H, F is frozen and R is the separate synthetic reviewer. R is assigned only by the offline harness. The dashboard links to /dashboard/enterprise and the personal talent screen. The organization selector also returns to the invitation inbox.

1. A opts into discovery and decides on contact separately. B creates a company, previews the form, saves and submits. A reviewer can reject or approve a pending version. Changing an approved profile suspends access until reviewed again.
2. Invite C using the synthetic member code. C accepts from the personal invitation inbox. Choose the verified organization to search. Returning to search in the same workspace retains the current filters. Switching organizations clears that context.
3. Save a candidate reference. A contact proposal requires current search visibility, current version and independent contact consent. The candidate may accept, decline or ignore it. The result is local state only. Neither party receives private contact details. A pause or withdrawal removes current results and visible bookmarks. There is no external delivery or job posting.

## Access boundaries

| Role | Verification / disable | Manage members | Search / read | Save / propose |
| --- | --- | --- | --- | --- |
| Owner | Submit, edit, disable | All except ownership | Yes | Yes |
| Admin | No | HR and viewer only | Yes | Yes |
| HR | No | No | Yes | Yes |
| Viewer | No | No | Yes | No |

All directory checks require an active account, membership and unexpired verified organization. Ownership is a required column, separate from removable membership. Owners cannot leave. No admin role is inferred from personal login. The S8-only preview retains its B simulator. The joint preview switches that path off and adds a restrictive database policy to the search role. A service binding uses the existing verified workspace and password session. The database validates the fixture session, locks the organization and checks the current role; clients never supply an actor. No production-only build enables this path. The S5 admission logic and independent asset capability flags are retained.

POST /api/talent accepts the existing S8 envelope for personal actions. Discovery uses search or detail with an additional org ID. Organization calls use action enterprise and a payload whose fields are checked in scripts/s9/service.mjs. Home and activity are reads. Mutations require a fresh request UUID. The transaction records a unique receipt without profile text. Duplicate mutations roll back on conflicts. Verification commands require a matching revision. The seven-day synthetic review, 24-hour membership and contact tickets and ten-minute contact cooldown use database time. Current projection data is resolved on read. Bookmarks hold only references. Contact proposals pin a projection revision. Membership changes cancel pending proposals from that member. Current saved results are paged. The sent panel shows up to 30 recent states. No bulk export is available. Database projection reads and the client refresh are distinct. An already open page may show previously delivered information until refocus or the next 15-second refresh.

## Verification

Run npm run typecheck and npm run build. For Chromium, install playwright@1.65.2 only in .runtime/s8-tools with the matching browser, host libraries and fonts available.

```sh
node --test --test-concurrency=2 tests/s9/{schema,company,members,directory,guard,intent}.mjs
node --test tests/s9/browser.mjs
node --test tests/s9/continuity.mjs
node tests/s9/performance.mjs
```

Browser, performance and continuity fixtures use 39181, 39182 and 39183 respectively. The performance sample separates database execution of the projection statement, same-host HTTP and browser response-end through two animation frames. Database times exclude the preceding transaction setup. No service-level objective or physical-device certification is implied. Before any future release, independently review privacy, retention, audit, identity verification and the production database design.
