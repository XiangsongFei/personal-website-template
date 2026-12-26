# S8 · Isolated talent pool

Run in example-cv-users on Linux with Node 24.22.1, tmux, rootless Docker on a local Unix socket and an existing postgres:17.12-bookworm image. Run npm ci, npm run build, then scripts/start-s8-preview.sh. Open http://127.0.0.1:38180/login through a loopback SSH tunnel. Use only the A and B synthetic identities from tests/auth-fixture.mjs in separate browser profiles. B alone can exercise search. New example.invalid test users need a password login after confirmation. scripts/stop-s8-preview.sh checks PID, start time, command and working directory. The four-hour preview is disposable. Stopping it discards all synthetic state. S5 sessions and the S5 publishing rehearsal have shorter lifetimes. No real credentials, mail, AI, files or external identity services.

## Owner and simulator

The existing Career & privacy link opens /dashboard/talent only when the isolated Worker has both the synthetic-only mode and binding. The S8-only app uses the existing password identity adapter, same-origin JSON POST /api/talent, session-bound workspace header and server-verified bearer. No client-selected actor. The local RPC runs as s5_gateway with claims from the synthetic authority. Database qualification, workspace lock, site check, revision and per-site request UUID protect mutations. Commands return a revision. Retry the same request with exactly the same input, then read current state. A conflict requires a fresh read. The browser never persists this form in local storage.

- read returns only the caller's state. sources requires the caller's site and returns selectable snippets of saved text. Choosing one replaces the corresponding talent field. The draft keeps the source section revision as a change hint only.
- save takes site, revision, request and draft containing values, show and sources. This never changes live consent. confirm takes site, revision, request, agree=true and separate boolean search and contact choices. Review the saved version again after any edit. Missing name limits disclosure to controlled terms and years. Named free text is checked for common contact patterns. This heuristic cannot guarantee redaction of obfuscated data. Keep all input fictional.
- pause, withdraw and revoke use the same revision envelope. Revoking contact reissues only the previously confirmed fields. Pause and withdrawal remove the search row synchronously. Immutable consent snapshots remain private. Retention, erasure and production identity/freeze integration need review before real use.
- search takes filters and zero-based page. Allowed filters include q, min/max years and keys from model.options. Comma-separated exact terms use OR within a field and AND across fields. Keywords use case and Unicode normalization and substring matching. No relevance score. Updated time and ID order fixed datasets. Concurrent changes can shift page offsets. detail takes the projection ID and rechecks the live table. No cached responses. The simulator refreshes on visibility change and every 15 seconds. Previously delivered information cannot be recalled.
- /dashboard/talent/search runs list and detail in one view. /s8-site/{slug} bridges only the S5 synthetic public projection for .sites.example.test links. Site publication has its own consent and lifecycle.

The SQL candidate installs once on the local S5 fixture only. It refuses missing prerequisites, other targets and a second install. Its gate starts closed. There is no Hosted migration or production route enablement. Only the trusted synthetic harness can provision records or attach the search role. Projection writes use the command validator and database transaction together. Do not expose the fixture roles as end-user credentials.

## Future contracts

lib/talent/future.ts defines disabled boundaries. S9 must validate organization membership, scope, expiry and current projection before every read. S10 bookmarks should retain only references and resolve again. Requests require fresh consent and an in-app decline/stop path. S11 may receive structured jobs, taxonomy codes and specifically allowed matching fields only under a distinct unexpired revocable grant. S12 supports a read or preparation proposal with human approval and an audit reference. No send or hiring action. S13 usage metadata excludes talent content and requires separate quota, plan and billing authorization. Attachments remain references only.

## Local checks

Run npm run typecheck and npm run build. The isolated suites use separate containers.

```sh
node --test tests/s8-future.test.mjs tests/s8/{database,isolation,search,closed}.mjs
node tests/s8/performance.mjs
npm install --prefix .runtime/s8-tools --no-audit --no-fund playwright@1.65.2
# Requires matching installed Chromium, fonts and browser libraries. Port 38181 must be free.
node --test tests/s8/browser.mjs
```

Performance reports 20 EXPLAIN ANALYZE executions and 20 independent Docker/psql calls per shape. The HTTP simulator also performs one owner authorization call. No throughput guarantee. CI runs the pure contract tests. Browser, Docker and performance runs are separate local checks.

## Mobile review and regression

Use the three steps for preferences, display and consent. Choose visible fields explicitly. Unsaved edits prompt before following links or leaving the document. Search terms remain in memory on return from detail. Advanced filters include experience bounds (inclusive whole years, 0–70, either end optional). Counts describe only the current authorized page. This protocol has no persistent cursor or cached result. Replaying a page number performs a fresh query. Denied accounts cannot use search. A 401 requires login, while a 403 requires a different grant. Contact permission is displayed but this simulator cannot send invitations.

Use a separate build directory when an older preview is running. The browser test covers 320, 360, 390, 430, 768, 1024, 1280, 1440 and 1920 CSS pixels, including mobile empty state, mixed language and cancellation. It uses simulated viewports in Chromium. These are not physical device tests.

For the stacked enterprise worktree see [S9 isolated setup](S9-isolated.md). Its separate preview requires current organization membership for directory access. The original simulator role is confined to the S8-only harness.
