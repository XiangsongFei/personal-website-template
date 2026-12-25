# Managed text publishing candidate

The private pilot has separate release and visitor RPCs. A login and an editor save still use the account and text contracts already in the application. The browser never supplies a user ID, session ID or saved revision vector for a review. The Worker verifies the cookie and workspace scope, reads the owner's complete saved DTO twice, compares both copies, validates J5 material, then submits its revision vector. The database rechecks that vector and ownership under the managed writer lock and repeats the check at publication.

The private tables keep appearance, review, event and address data outside the existing history and restore lists. Successful operations are immutable receipt events. Only the latest published pointer is visible. A withdrawal appends an event with no snapshot, retaining the address. Email, social links and contact text are independently opt-in. Hidden sections, their labels and files are excluded. A fresh review is required after a competing save or release.

## Isolated reproduction

From example-cv-users, use the locked packages and Node 24.22.1. The tests require a local Docker Unix socket, an existing postgres:17.12 image, and a compatible Chrome and Playwright Core. Set S5_PLAYWRIGHT_MODULE to the absolute path of its index.mjs. No real application secrets, user data or database URL are needed.

```sh
export S5_CHANNEL=chrome
export S5_EVIDENCE="$(mktemp -d)"
npm run test:s5:managed
```

The command runs typecheck, build, the PostgreSQL suite and serial Chrome cases. With an existing build use npm run test:s5:managed:db or npm run test:s5:managed:browser. For an optional page-only recording use S5_UX_VIDEO=1 with a Playwright version that supports page.screencast and its matching FFmpeg. The new product tab opens after login and closes before account actions. Use only the isolated synthetic fixture. The original test:s5:persistent and in-memory workflows are separate.

The networkless local test supplies synthetic Auth and AI, injects verified claims on a fresh PostgreSQL connection as a PostgREST simulator, and checks the predecessor text envelope in the fixture. It loads the existing managed save/read routines without changing their bodies. The new signed dispatchers, nonce checks, actor checks, transaction locks, projections, receipts and rollback execute in PostgreSQL. Browser requests are intercepted by the compiled Worker. Database observation is separate from the application. Teardown removes only the disposable test volumes and containers.

## Rollout boundary

The three files under supabase/candidates/s5-managed are review candidates outside automatic migrations. Do not run the test fixtures on a hosted project or copy test accounts or signing material. Neither the repository configuration nor a normal production build enables this pilot.

- The closed increments require an independently verified isolated project matching the SQL project digest, the recorded issuer, TLS, approved actor definition, enforced row policies, existing role permissions and the previous signing gateway. Missing permissions are a stop condition. The installer does not grant itself membership. Hosted requires a separately provisioned restricted reader with reviewed role permissions. Only the fresh local database creates its test reader.
- In a separately approved pilot the Worker must use the fixed loopback application origin, matching isolated issuer, nonproduction publishable and signing credentials, mode s5-private, selector USERS_S5_MANAGED_MODE set to signed-v1, and an expiring USERS_S5_PRIVATE_UNTIL in epoch milliseconds within two hours. USERS_S5_OWNER_PINS contains one or two comma-separated SHA-256 digests of the project reference, a NUL byte, s5-owner, a NUL byte and the verified synthetic user ID. Do not log pins, credentials or tokens. This path allows session, password login, refresh and logout only. The visitor hosts remain under sites.example.test and require controlled routing.
- The private POST facade ecv_s5_text_v1 accepts only signed release and appearance commands with matching authenticated password claims. ecv_s5_public_v1 accepts only a signed hostname lookup under the anonymous role. Both consume a short-lived nonce. A direct browser call cannot select an owner or use an unsigned hostname.
- Validate the two increments in order with the runtime closed. Inspect the exact affected objects and roles. Require independent authorization before activation. There is no hosted activation script here. The stop candidate closes the runtime under the gate lock without deleting drafts, addresses or receipts. No live Worker upload, routing change or production activation is implied by merging the source.
