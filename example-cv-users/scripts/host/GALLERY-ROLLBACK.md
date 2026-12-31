# Keep the Users namespaces during a gallery cutover

This kit builds local files only. It contains no deployment command. The input is a projection of names and migration history, never a copy of the live environment. The approved Mac operator must verify the actual account, Worker, namespace identities, traffic, pinned site, rollback build and existing allowance separately.

## Why a compatibility build

A class lifecycle change prevents [rolling back across that boundary](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/). Do not select the pre-migration version ID or remove the new class. Keep the same account, script name, class names and SQLite namespaces. Preserve the existing migrations flow without mixing in [declarative exports](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/). Do not delete, rename, recreate or transfer either class.

The fallback is a new build of the old application with two inert exports. It forwards the default handler and RecoveryState unchanged. Both PortfolioRead and PortfolioGrants return an empty, non-cacheable 404 even when called by an older S5 binding. They do not read, reset or write the gallery database. Existing recovery counters persist. Use the old release's own assets plus the current hashed static files to support old tabs. Conflicting file contents at the same path must stop assembly.

## Offline reproduction

Run in example-cv-users with the existing locked dependencies and Node 24.22.1. From a separate clean checkout of the pre-gallery application (tested at 646b6e64), run S5_PRODUCTION_BUILD=1 npm run build and set LEGACY_USERS_DIST to its absolute dist directory. The current clean checkout must include #326 and this kit. Only use new output directories outside both builds. The example is for isolated tests only.

~~~sh
set -eu
export LEGACY_USERS_DIST
OUT="$(mktemp -d)"
export SYNTHETIC_GALLERY="$OUT/art"
export ROLLBACK_KIT="$OUT/compat"
S5_PRODUCTION_BUILD=1 npm run build
node scripts/s5/visitor-build.mjs
node scripts/showcase/run.mjs export "$OUT/png"
node scripts/host/stage-variants.mjs "$OUT/png" "$SYNTHETIC_GALLERY"
PLAN=scripts/host/gallery-rollback.example.json
node scripts/host/gallery-rollback.mjs "$PLAN"
node scripts/host/gallery-rollback.mjs "$PLAN" "$LEGACY_USERS_DIST" dist "$ROLLBACK_KIT"
(cd "$ROLLBACK_KIT" && shasum -a 256 -c SHA256SUMS)
node --test tests/gallery-rollback.test.mjs tests/gallery-rehearsal.mjs
~~~

The test uses loopback workerd, persistent local SQLite and test R2. The production-shaped login handler, S5 and PortfolioRead are compiled application code. SITE_READER returns a synthetic published record. The test exercises the class binding, not Cloudflare's remote migration API. Inactive and revoked fetches intentionally log unavailable. The assertions check status codes, specific bytes, page rendering, recovery counters and old links.

## Operator checklist

1. Replace example names locally. Verify the complete existing durable_objects and migrations match the projection before generating deltas. The helper only supports users-v1 with RecoveryState, or that history plus the already-installed approved gallery tag. Stop on a different history or target. The JSON is a fragment, not a replacement. Keep existing routing, all unrelated bindings, variables, secrets, full service definitions, asset rules and migration history. Never use the example reader or site for a real deployment.
2. With the same Users name, keep USERS_RECOVERY_STATE and append ECV_GALLERY_STATE for PortfolioGrants. Append exactly one new_sqlite_classes migration for PortfolioGrants under a unique approved tag. If installed, append nothing. Do not append both the native-plan delta and this migration. Keep ECV_GALLERY_ACTIVE=no. Keep all ownership pins and the private file gate. Observe a closed revision, both namespace IDs and current login first. Record its version for a same-schema stop.
3. Preserve S5 SITE_READER and self-publish-v1. Add only SITE_MEDIA bound to the existing Users named entrypoint PortfolioRead with SITE_MEDIA_ORIGIN set to the approved canonical root. No new route. Verify text and closed image access. Refer to NATIVE.md for the independent asset and activation checks. After consent and explicit publish, capture two projects' list and detail URLs. Revoke one. Check two old URLs return empty 404, while the second project's two hashes still match. Repeat in a new session after purge.
4. Stop new grants and writes, disable the gallery and remove the visitor binding and origin as a pair. Verify text remains available and previous image URLs fail closed. If the old app is needed, use the compatibility server/rollback.js as the unbundled entrypoint with the supplied server modules and client directory, using the same reviewed Users binding history and post-migration identity. Retain the ESModule rules, additional-module handling and all existing private resources. Preserve the grant store outside any recovery snapshot. Check login, static assets and both namespace IDs. Do not use the unmodified old script alone.
5. A same-generation continuity check is only safe in the isolated no-write rehearsal. After a real fallback or uncertain restore, keep the old visitor unbound, return to current code closed, set the last trusted epoch as ECV_GALLERY_PREVIOUS, choose a fresh ECV_GALLERY_EPOCH and confirm retirement via the normal internal service on the same site object. Require new consent and publication. Stop if the authority, identifiers or recovery history are uncertain. Verify all old URLs still fail. Already downloaded files are outside this guarantee.
