# One additional owner, separate from the synthetic gallery

For a fifth explicitly designated owner or to manage seats four and five
together, follow [FIVE-OWNERS.md](FIVE-OWNERS.md). Do not run the earlier
four-seat transition on a live five-seat schema.

These settings default to absent. Keep the three original file pilot hashes and
the existing gallery rows unchanged. The separate, inactive PG17 candidate below is required for additional HD
writes. There is no login, DNS or bucket change. Recheck the current build, class identities, project
capacity, old URLs and recovery controls before any controlled deployment.

## Optional verified owner

On the Users Worker only, ECV_VERIFIED_PHOTO_OWNER is a single JSON string,
not a list. Start from the operator-verified personal site row described in
PERSONAL.md with site, ownerDigest, origin, epoch, manifest, expiresAt and
enabled. Require both verified and optIn set to boolean true after the approved
owner has explicitly opted in. Use that person's independently verified project
site ID and existing file-pilot-v1 digest derived on the operator side. The
existing ECV_FILE_TEST_DIGEST must be valid and contain exactly three distinct
other digests. Expiry is UTC milliseconds. Invalid or absent additional
configuration does not displace anyone.

optIn enables this one identity's private file use. Start with enabled false
to keep image display off. The operator must separately approve the site's
canonical URL in the S5 visitor SITE_MEDIA_ORIGINS list (up to four personal
roots), and set enabled true only after verifying both sides. Each asset still
needs the owner's explicit consent and manual publication. No public handle
is issued by changing a setting. Retiring access requires stopping display,
removing the additional origin and retiring the epoch before removing the
owner configuration. Recheck old links. Do not recycle a previous generation.

## Optional PostgreSQL migration for the fourth HD writer

Use supabase/candidates/verified-owner/transition.sql only after independent
review of this exact commit, authorization, a tested recovery point and the
existing P1777 file contract. Stop new file writes, drain pending claims and
confirm all three existing owners and their original bindings. The installer
requires PostgreSQL 17.12 over TLS, database and role postgres, the existing
routine fingerprints and the existing private file schema. Do not change the
three-element array, weaken its constraint or expand its role permissions.

Each direction uses its own explicit transaction. Use SET LOCAL for
ecv.photo_owner_action, insert the complete reviewed body once, then commit.
On any exception roll back and inspect the actual state before retrying.
The body does not connect, enable publication, or change any existing asset.

- up installs three nullable columns and changes only the three pinned routine
  bodies. It admits no fourth user.
- admit requires separate approval. Supply ecv.photo_owner_uid,
  ecv.photo_owner_site and ecv.photo_owner_until as local transaction settings
  for one verified owner, corresponding personal site and unambiguous UTC
  expiry. Use the same owner as the Worker. Keep the Worker private access
  lease long enough to finish pending receipts and compatibility reads.
  Recheck the original three, this user and a nonparticipant. Neither the
  database gate nor a private upload grants a public handle.
- stop requires the same UID and site. It clears the extra HD writer only.
  Expiry also closes new HD admissions. R2 can still finish a previously issued
  matching claim. Pending rows block installation, stop and rollback. Inspect
  incomplete writes before any change. The existing three users are unaffected.
- down requires a stopped, drained slot. It restores the original functions
  and removes only the inactive extra columns. Retain the HD-compatible
  reader, the existing R2 metadata and the approved private Worker identity
  for readback; do not roll back to a pre-HD binary. Large files remain
  readable and no new large reservation is permitted for the removed slot.
  This does not disable the ordinary private file tier. End all private access
  separately in the Worker only when authorized. Revoke published links and
  retire the epoch first.

## One revoked image on the existing synthetic site

Keep the active synthetic-v1 site, route, pinned WebPs and text publication in
place. Do not change the personal pilot rows. After verifying the exact
withdrawn item, set ECV_GALLERY_REISSUE to a separate operator-approved JSON
string with the following fields.

- revokedSyntheticOnly is boolean true. approval is a fresh UUID for this
  action. expiresAt is the approved short deadline in UTC milliseconds.
- site, origin, epoch and manifest match the live fictional gallery exactly.
- snapshot is the public snapshot UUID and version is its positive integer
  revision. project is the existing project UUID, asset is the current private
  asset UUID and sha256 is its previously approved source digest.

The owner explicitly re-grants this slot, reads its updated state and uses
the separate single-image publish button. Neither a checkbox alone nor
reloading the page publishes. If the slot was already checked before approval,
withdraw its private grant before explicitly checking it again. Do not edit
the text, reserve an address or run normal site publication for this operation.
The existing approved publication remains authoritative. The second action
must match the fresh consent challenge. A stale action is rejected. Withdraw
again to stop sharing. Remove the temporary approval after the checkpoint.

## Two-location evidence

On each authorized computer use scripts/showcase/cdn.mjs only on the approved
fictional address. Keep reports private until paths have been reduced to
hashes. Record the same nine projects' thumb/detail pairs in stable order before
and after the action. Append the new pair only to the second visible report.
Check both old paths remain 404 with empty bodies at both points. Label the
stages before and after. Each contains visible and retired reports plus
textHash, a SHA256 digest of the same canonical public text snapshot, excluding
media and volatile response metadata. Save the two or more location objects
as an array and run node scripts/showcase/reissue-edges.mjs FILE locally.
This tool issues no requests. It requires distinct observed points of presence,
stable text and unaffected image hashes, fresh paths, ordered times and
uncached results. It does not promise that previously downloaded copies have
been erased. No real user credentials or personal content belong in a report.
