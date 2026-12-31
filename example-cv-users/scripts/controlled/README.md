# Private service bindings

Use Node 24 and the locked Users dependencies on the trusted host. These handlers do not create listeners. Supply each function only as the indicated private service binding. Never map a public hostname to these handlers. They expect authenticated service transport from the named caller. Input validation here does not authenticate a caller.

## Portfolio

Create mediaBindings with site, origin, policyPath, authority, generation, control, expiresAt, bucket, lookup and pointer. Use the recovery procedure in ../s5/PORTFOLIO.md. Keep the private catalog, read-only bucket handle and independent recovery watermark on the host. Expose ECV_IMAGE_POLICY only to the owner Worker and SITE_MEDIA only to the S5 visitor Worker.

- pointer(site) reads the authoritative live public projection. It returns site, origin, revision, snapshot (UUID), generation, published, approved and the visible projects array of ordered IDs. Re-read on every call. Return null during recovery or on any uncertainty. Never derive the result from a caller's request body.
- lookup({site,asset,version}) reads the approved immutable receipt for that publication. Return publicationRevision equal to version, siteId, assetId, objectVersion, nativeVersion, size, sha256 and kind. Do not use the latest private draft or accept an object key from a client.
- bucket.get must expose the existing pinned read contract. There is no bucket write in this adapter. Do not activate until the real object lookup, withdrawal, identity mapping and two-node purge drill are approved.

## Enterprise editor

Use materialBinding(options) with the same options as privateEditor. See ../../tests/recruitment/MATERIAL-WORKSPACE.md. Bind only ECV_REVIEW_SERVICE to Users. Keep reconcile local to the billing owner and do not expose it on a route. Use one persistent ledger, a reviewed opening balance and one controlled execution host. Never reset a hold to make a retry fit. Disable the mode before draining and closing either service.

## Local checks in example-cv-users

~~~sh
node --test tests/controlled-bindings.test.mjs
S5_PRODUCTION_BUILD=1 npm run build
node --test --test-concurrency=1 tests/recruitment/material-workspace.mjs tests/recruitment/material-browser.mjs
~~~

The tests use local fixtures. No real model, user data, live storage or provider qualification request is needed.
