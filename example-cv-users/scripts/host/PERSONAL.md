# Controlled personal portfolios

These are candidate bindings for the existing compiled Users and S5 Workers.
The default deployment does not enroll anyone. No new endpoint, DNS route,
encoder host, certificate or paid image service is required. Do not activate
until the operator verifies existing Workers CPU limits, R2 capacity and
operation allowances, the persistent SQLite Durable Object namespace, rollback
compatibility and independent review of the exact build.

## Users

Retain the existing private-pilot-v1, png-v2, private bucket and recruitment
settings. Retain ECV_GALLERY_STATE bound to PortfolioGrants without a second
migration or namespace change. If not already present, use the separately
reviewed migration and same-class rollback kit. Never migrate by renaming or
removing classes. Do not set ECV_IMAGE_POLICY.

The optional ECV_GALLERY_SITES is a JSON **string** containing at most three
operator-approved rows. Each row has the following fields.

|Key|Meaning|
|---|---|
|site|Verified owner workspace site UUID|
|ownerDigest|Existing file-pilot-v1 digest for that owner, already in ECV_FILE_TEST_DIGEST|
|origin|Exact canonical personal URL, no trailing slash|
|epoch|Fresh UUID for this authorization generation|
|manifest|Fresh UUID for the isolated derivative prefix|
|previous|Only for rotation, the exact current epoch|
|expiresAt|Absolute expiry, integer milliseconds UTC|
|enabled|Boolean, start false|

Use one row per approved identity only. A missing, malformed or duplicated
list keeps personal media closed. An owner digest must come from the same
existing file pilot, not an enterprise identity. Distinct ECV_MEDIA_PILOT_SITE
and ECV_GALLERY_ORIGIN may keep the approved synthetic-v1 gallery online.
Do not set a new synthetic site or change that site's pins to enroll a user.

## S5 visitor

Keep SITE_READER, SITE_VISIBILITY=self-publish-v1 and SITE_MEDIA bound only to
Users PortfolioRead. Keep SITE_MEDIA_ORIGIN for the existing synthetic gallery.
Set SITE_MEDIA_ORIGINS to the JSON string of approved personal origins only.
The text renderer still requires the current published snapshot and a matching
site, revision, project ID and origin. No old user is required to republish
text. Only a confirmed, changed publication issues fresh handles.

After approval, enable one row. Confirm the unchanged file manager, select an
image, attach it to a saved project or avatar, explicitly consent in the editor
and publish a new version. Check zh/en, zoom and old links. Never batch-approve.
The Worker reads the pinned private PNG and writes only derived, stripped RGB
PNGs on white to ecv-portfolio-v2 under the site and epoch in private storage.
Private objects and gallery handles are distinct. Transform failures must not
fall back to an original. Test transparent art and realistic images first.
Large images may cost CPU time. No paid capacity is approved by this kit.

Deactivate the row and remove its visitor origin, purge and verify stale links
before removing the private pilot. Keep the persistent authority. In recovery
keep the binding closed, rotate epoch and manifest with previous, confirm old
URLs no longer read, then require new per-image consent and a new publication.
Do not restore the authority from a snapshot. On uncertainty keep access off.
Stale bytes in an already-open window cannot be recalled. Revocation closes
URLs, not physical storage; object cleanup requires a separate retention plan.

## Existing fictional site only

Before 2027-01-07 verify the exact last approved identity, expiry and current
state with the operator. Run node scripts/showcase/renewal.mjs PLAN locally.
PLAN.current contains the existing synthetic binding metadata only. The first
pass returns a target digest. For an explicitly approved extension, set
PLAN.approval with target, syntheticOnly=true, reviewedAt and expiresAt in ms,
currentReceiptVerified=true and pauseAndRevocationVerified=true. Run again.
The only change it may propose is ECV_GALLERY_END. The tool does not deploy.
If paused, expired, mismatched or uncertain, require fresh authorization.
Check live stop/revoke and renewed expiry independently before claiming success.

## Edge evidence

Only the approved operator may perform live anonymous requests to the explicitly
approved fictional site. Use scripts/showcase/cdn.mjs as in ../showcase/README.md.
Collect two distinct locations with matching paths before withdrawal (200),
then again after withdrawal and purge (404, empty). Save those four reports as
a local JSON object with before and after arrays, grouped by region. Run
node scripts/showcase/compare-edges.mjs REPORTS. It checks identical hashes,
two independent observed PoPs, time ordering, cache status and empty responses.
No PoP or ambiguous cache status means incomplete evidence. The tool does not
issue requests. Repeat after restart and renewed publication. Keep addresses
and handles private. This is a receipt comparison, not proof of a global purge.
