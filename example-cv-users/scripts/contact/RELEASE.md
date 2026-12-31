# Two-party contact release

This generator is offline. It does not connect to a database, select an account,
modify bindings or start a migration. The existing isolated installer and the
existing Worker keep their defaults. An operator must separately authorize
installation and enablement.

## Prepare

Use the reviewed commit and Node 24.22.1 from the Users directory. Verify a
recoverable backup, the operator's rollback capability and the exact environment.
Keep the contact binding absent on every Worker while making changes.
The target is PostgreSQL 17.12, database and session role postgres over TLS,
with the application's active runtime and the #260 inbox projection installed.
Check the existing route's SHA256 over its UTF-8 prosrc against the two
variants in release.mjs. Use original for the base route or members for the
optional member extension. Stop on an unknown fingerprint or version. Do not
add a grant to make a failing check pass.

The role needs the existing installer rights, including SELECT on auth.users
and TRIGGER on the initial installation. The listener watches email and
email-confirmation changes. It is intentionally left inert on rollback, since
the installer might not own the Auth table. Physical removal requires separate
approval by its owner. Review this dependency before activation.

## Generate the read-only probe

The example below writes SQL text to stdout. Run it offline. The reviewed
operator controls any separate application. Use one dedicated connection and
abort on the first exception.

~~~sh
node --input-type=module <<'JS'
import {contactPreflight} from './scripts/contact/release.mjs';
const direction = 'up', variant = 'original';
console.log('BEGIN READ ONLY;');
console.log("SET LOCAL ecv.contact_release='confirmed-email-v1-"+direction+"';");
console.log(contactPreflight(direction,variant));
console.log('ROLLBACK;');
JS
~~~

For the approved change only, use contactRelease in place of contactPreflight,
BEGIN instead of BEGIN READ ONLY, and COMMIT instead of ROLLBACK. Retain the
direction-specific SET LOCAL. Use down for a reversal, keeping the same variant.
Never split the body or run its statements in autocommit. The body takes both
transaction locks, rechecks the router and inbox, uses temporary role authority
and verifies its removal before returning. Replaying a completed direction is
an error. After an interrupted connection, verify the installed route, the
trigger, migration state and authority before deciding which preflight to run.
Do not blindly resubmit.

## Activate and observe

Recheck the route and listener with the down preflight, still read-only.
Verify the counts of intents, tasks and usage have not changed. The feature
needs the existing stages 8–11 plus ECV_CONTACT_EXCHANGE=confirmed-email-v1
on each participating application. Leave all other switches unchanged.
Do not use the binding to widen the existing population. HR routing remains
subject to its own deployment review. No messages or emails are sent here.

Verify an accepted intent leaves the address hidden. Bind a job, select the
single current verified email and confirm on each side. Check the 72-hour
waiting window and the 24-hour display after the last confirmation. Check
change, withdrawal, expiry, restart and reload. Confirm only the expected
roles see the result. Keep evidence to aggregate counts, without addresses,
login material or row contents.

## Roll back and recover

Disable the binding on all participating Workers, drain in-flight requests,
then perform the reviewed down preflight and change. Check the original route,
the inaccessible contact schema, disabled choices, no active displays, retained
events and the normal sent/inbox paths. Do not unwind #260 or the member
extension as part of this change. Reinstall using up only after another probe.

During recovery keep the binding absent. A snapshot may contain previously
withdrawn approvals. Reconcile the source and rotate or retire all restored
active exchanges offline before exposure. The installer does not provide an
independent disaster-recovery watermark. Do not claim a restored grant is live
based solely on a database snapshot.

## Run isolated checks

~~~sh
npm run typecheck
S5_PRODUCTION_BUILD=1 npm run build
node --test --test-concurrency=1 tests/recruitment/{inbox-release,p237-inbox,contact-release,contact-release-worker}.mjs
~~~

These tests use disposable PostgreSQL, GoTrue, PostgREST and locally compiled
Workers with fictional actors. Production activation and real-account browser
verification remain separate.
