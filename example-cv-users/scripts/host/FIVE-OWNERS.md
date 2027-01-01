# Fifth personal photo pilot

Operator procedure for a separately approved change. No new participant,
credential, binding, upload or publication is created by this code. Preserve
the original three digests, their SQL array, and the fourth owner's approval.
Do not copy a real identity, photo or database snapshot into review materials.

## Verify the target

1. Use the reviewed release, a tested recovery point and the existing P1777
   HD-capable reader. Verify the operator, database, PG 17.12 over TLS, private
   bucket binding, capacity, current rollout and latest file history contract.
2. Confirm the fourth-slot transition in [ONE-OWNER.md](ONE-OWNER.md) is
   installed. No fourth identity must be enrolled just to install the schema.
   Do not rerun its installer on an already migrated database.
3. Verify each designated owner and personal site independently, including the
   approved expiry, exact canonical root, owner digest and origin. If any
   preimage, permission, quota or ownership check fails, keep that slot closed.
4. Stop new file writes and drain issued claims. The upgrade refuses pending
   objects and pins the three function bodies. Reconcile outstanding writes
   first. Do not discard a pending record to proceed.

## Database

Use supabase/candidates/verified-owner/fifth.sql only as a single body inside
one explicit transaction per action. Supply all settings using SET LOCAL on
the same installer connection. On any error roll back, inspect and resolve the
cause before retrying. Do not run in autocommit or leave session settings.

|ecv.photo_fifth_action|Additional settings and result|
|---|---|
|up|Install the fifth-slot fields, initially empty. Repeated installation is rejected.|
|admit|Set ecv.photo_owner_slot to four or five. Provide ecv.photo_owner_uid, ecv.photo_owner_site and ecv.photo_owner_until (future UTC timestamp). The owner must be verified, match the site, be outside the original array and distinct from the other slot.|
|stop|Select four or five and supply the exact current UID and site. Disable only its new HD reservations.|
|down|First stop slot five. Restore the fourth-slot routine bodies and remove only fifth-slot metadata. Re-running up never reenrolls a user.|

While this migration is installed use these explicit actions for **both**
additional seats. Do not use transition.sql until fifth.sql down is verified.
The original maximum of three in photo_owners remains enforced. Use the
existing catalog, upload and R2 receipt APIs. After expiry an issued claim
can finish only through the existing exact matching receipt path. Terminate
an enrollment without pending writes. Do not reuse a retired site epoch.

## Users and public display

Keep ECV_FILE_WORKSPACE=private-pilot-v1, the unchanged ECV_FILE_TEST_DIGEST,
and ECV_VERIFIED_PHOTO_OWNER as approved. The optional ECV_FIFTH_PHOTO_OWNER
is one standalone JSON string using the fourth-owner schema. Required fields
are ownerDigest (file-pilot-v1 digest), site (UUID), origin, epoch, manifest,
expiresAt (UTC milliseconds), verified=true, optIn=true and enabled. Set
enabled=false for private use. Match the same operator-verified owner and
site on both services. No fallback to a sixth person is provided.

Keep the S5 visitor closed for this identity until separately approved. The
SITE_MEDIA_ORIGINS list now accepts up to five distinct canonical personal
roots in addition to the independently configured synthetic gallery. Require
a separate active row, explicit per-image authorization, and a changed,
confirmed manual publication for each new public grant. No editing or
republication of the original users' content is required.

For withdrawal revoke display first, verify retired URLs from the approved
edge checkpoints, retire the gallery epoch, and remove this origin from S5.
Disable HD writes with stop. Keep the approved private Worker access lease
long enough for compatibility readback. The existing low-size tier remains
subject to its previous rules. Ending access to all private files requires
removing the corresponding Worker setting. Never start an old binary that
cannot read HD files. Before a full reversion verify the original four users
and remove the fifth binding and origin, then apply down. Check grants,
roles, catalog, original references and file reads using approved identities.

## Isolated verification

Run the following in example-cv-users. Use the existing disposable offline
PostgreSQL 17.12, GoTrue and PostgREST fixtures. The source-level test selects
the production flag for its process only. It does not substitute for a
compiled Worker, real private bucket or CDN verification.

~~~sh
node --test --test-concurrency=1 tests/recruitment/fifth-photo-routes.mjs tests/{file-pilot,verified-owner,gallery-renewal,synthetic-showcase}.test.mjs
node --test tests/recruitment/extra-photo-owner.mjs
npm run typecheck
~~~

## Existing-site check before and after an approved change

The optional observer is a single SELECT and creates no functions. Use it only
on the existing controlled installation, from its authorized operator session.
Supply the already verified immutable user and site UUIDs as private psql
variables on that machine. Never pass a mailbox, alias or display name.
Keep transcripts, values and the mapping off GitHub.

~~~sql
BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='5s';
SET LOCAL ecv.photo_owner_slot=:'seat';
SET LOCAL ecv.photo_owner_uid=:'owner_id';
SET LOCAL ecv.photo_owner_site=:'site_id';
\i supabase/candidates/verified-owner/observe.sql
ROLLBACK;
~~~

Use a single seat of four or five. A missing row, SQL error or HOLD stops the
procedure. NEED_FOUR_SCHEMA and NEED_FIVE_SCHEMA identify the next predecessor
to verify. EMPTY_REVIEW_ONLY permits operator review only. No check here
replaces the installers' exact source, privilege and lock checks. No observer
result grants access. publicGrant=false means this check authorizes no display,
not that an independent public service has revoked existing images.

On ACTIVE_VERIFY_UPLOAD verify the independent private Worker binding, perform
one controlled upload and a fresh login/readback under the same approved
identity. Do not republish the site. For EXPIRED_STOP_FIRST, first drain
outstanding claims and stop the exact slot before considering renewal. Re-run
the check after stopping, admitting or rolling back. Verify the stopped user's
legacy catalog and already uploaded bytes independently. Neither the inspector
nor an empty SQL slot proves that the R2 objects were deleted. A private-only
user needs no exhibition Worker, enterprise service or new public grant.
