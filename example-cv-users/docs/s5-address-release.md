# Address release candidate

This is a closed, single-site opt-in. It does not change withdrawal, legacy address redirects, the original publication forms, production configuration or existing assignments. No batch expiry, moderator API, billing, automated recycling or external deployment is included.

## Local check

Run from example-cv-users using the repository Node version, available Docker PG17.12 and the existing synthetic browser environment.

~~~sh
node --test tests/address-lifecycle.test.mjs
node --test --test-concurrency=1 tests/s5-release-address-db.mjs
S5_PRODUCTION_BUILD=1 npm run build
node --test tests/browser/s5-release-address.mjs
~~~

Use addressReleaseInstall(actorHash) from scripts/s5/address-release.mjs to assemble the transaction offline. It checks the P76 release and committed history routines, P75 slug function, actor, installation privileges, forced RLS, PostgreSQL version and TLS before any change. Never run template fragments separately. An aborted install must roll back completely. A second install refuses. Review plans and independent backups before a separate authorized deployment.

## Gates and owner behavior

Only ordinary shared-path reservations are supported. The Worker requires ECV_ADDRESS_RELEASE_SITE set to the exact approved site ID, ECV_ADDRESS_RELEASE_MODE set to text-only-v1 for a text-only site with no attached media provider, or media-v1 with an active provider. Never select text-only for a site that has used shared pictures. The trusted owner resolves the site, version, session and media catalog. The database also requires an explicitly enrolled row in cv_product_private.s5_release_scope with that site ID, an independently recorded fresh epoch UUID and enabled. This table starts empty. Changes to the enrollment and control records require the same exclusive advisory lock (3303,55) as the installer. No deployment binding is checked into source.

Media authorization is reset before the destructive change, including cancellation. A failed or racing transaction may leave images private; re-read status and require new consent. Never replay a release with a new ID following an uncertain response. Reload the status or retry the exact request. If the provider will not acknowledge clearing images, stop and reconcile it; withdrawal remains available.

Release of a live site calls the existing withdrawal transaction, then appends a 720-hour claim. Cancel only before the deadline. Releasing a reservation without any publications leaves an empty public history. Cancellation never reinstates an active pointer. The SQL gate blocks publication and rename while pending, including requests from stale tabs. No custom domains, verified subdomains, reserved roots or protected addresses are returned to the pool.

## Operator-only process

Carry out manual review per release, never in a bulk job. The internal invoker function cv_product_private.s5_reclaim_address requires postgres, the exact site, owner, label, new request UUID, expected release UUID and independently reconciled epoch. Keep signed-off proof outside the restored database; pass only the following booleans from the authorized review. Reject incomplete attestations. This function cannot independently inspect a CDN, company registry or external dispute records.

~~~json
{"ordinary":true,"verifiedCompany":false,"disputed":false,"specialRights":false,"routeClosed":true,"cacheCleared":true,"imagesRevoked":true,"recoveryChecked":true}
~~~

Fail closed when rights, cache, signatures, external evidence or origin mapping are uncertain. Freeze flagged records for separate manual handling. Existing P75 retired labels are never returned. A fresh owner gets a name only. Original publication events stay with the original site. Prior content must never be looked up by the name alone.

## Restore and rollback

Drain new releases by disabling the Worker profile after the cancellation window or providing an approved assisted recovery procedure. Leave the registry, published history and pending holds in place. Do not revert data or drop the guards. Do not open a restored reader until the external ledger and address/log generations match, the committed pointer is reconciled and all old media links fail after cache clearance. Keep visitor ingress and publication off while restoring. Isolate the old snapshot from users and other reader instances. Missing evidence or a stale epoch requires manual reconciliation. An old database alone cannot establish currency. No access is restored merely by cancelling or recovering a name.

Company addresses are separate from personal S5 paths. The pure lifecycle helper requires the enterprise registry to supply its own trusted membership, occupancy, CAS, active epoch, expiry, transaction and operator evidence. It does not provision a company host or mutate a registry.

## Independent manifest comparison

Before a reader restart, run the offline checker locally with a pseudonymized input on stdin. Use Node 24 and the exact fields illustrated by tests/address-recovery.test.mjs. Each row represents a current address control in a namespace, including frozen and returned names. Use matching opaque 64-character lower-case hexadecimal identifiers for address, epoch, latest event, owner and current publication. Include a positive monotonic sequence. Do not send the manifests, keys or database to another party. Never derive the independent side by copying the restore. Pause both ends, reconcile media, clear caches and establish retired-link denial first. Require independent custody and review of the input.

~~~sh
node scripts/s5/address-recovery-check.mjs < local-comparison.json
~~~

Exit 2 means HOLD. Exit 0 only permits operator review of matched fields, never automatic activation. An offline comparison cannot verify attestations, prove custody or detect material omitted from both inputs. Record only its aggregated output and the authorized release decision outside the restore domain.
