# First two platform sites

Run from example-cv-users with Node 24.22.1 and a restricted local working directory.
Keep both files outside the checkout. They contain internal IDs.

    node scripts/s5/address-pair.mjs < pair.json > proposed.json

The command prepares one offline change packet. Check its exit status before
using the output. It cannot verify the provenance of the inputs, reserve a
hostname, issue a certificate, change a mapping or publish a website.

Collect the two approved owner, site, primary domain and slug tuples separately
from the current Stage 40 records. Supply exactly two rows in each array.
The fixture in tests/s5-address-pair.test.mjs shows the input shape.

* approved contains ownerId, siteId, domainId and slug.
* sites contains those fields plus hostname (hostname_normalized), kind,
  primary (is_primary), domainState (reserved), domainVerifiedAt (null),
  active (site status), ownerActive (active owner
  membership for that owner), addressAssigned (any matching site, domain or
  hostname in owner_release_addresses), publicationState (unpublished),
  publicationRevision and snapshotId.
* defaultAddressVerifiedAt is the Stage 34 global timestamp. enabledAddresses
  counts enabled mappings across the target, including those outside the pair.

Use independently read, complete inventory with unfiltered counts. The first
pilot requires unused platform domains, no publication history and the default
route off. A conflict requires separate review. Never remove existing rows to
make a packet pass.

Only customDomains contains provider-facing data. Review each exact hostname
against the intended zone, existing DNS, routes and the approved Worker version.
Registration requires separate TLS and routing verification and a transactional
recheck of ownership and publication state. An operator must supply the actual
verification time. Keep the resulting binding IDs and mapping generations for
rollback. Match those generations before acting on suspendIndividually.
Suspension does not withdraw a publication. Check the owner's withdrawal
receipt and the retired media URLs before restoring access.
visitorRequests lists the public HTML and JSON reads for a separately approved
check. Never forward owner credentials to those addresses.
