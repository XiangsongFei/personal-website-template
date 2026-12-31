# Controlled portfolio image trial

This candidate is off by default. The normal self-publishing text snapshot remains the source for the two language routes and the authoritative order of project IDs. No historical site needs republishing to keep serving text. New image consent needs a new confirmed publication revision. Preserve the existing V98 file pilot, role checks and login.

## Isolated verification

Use Node 24 with the repository dependencies. In example-cv-users run the following.

~~~sh
S5_PRODUCTION_BUILD=1 npm run build
npm run typecheck
node scripts/s5/visitor-build.mjs
node --test tests/s5-p74-visitor.mjs tests/s5-portfolio-live.mjs tests/portfolio-reader.test.mjs tests/recovery-generation.test.mjs tests/image-policy.test.mjs
node --test tests/s5-portfolio-browser.mjs
~~~

The last suite needs existing Playwright and Chromium. S5_PLAYWRIGHT_MODULE can point to the installed Playwright entry module. Local fixtures only. A shared IP making four rapid visits to the 40-project case can exhaust the existing 120/min limiter. Retain the limit and check the delayed manual retry separately from initial rendering.

## Mac integration contract

1. Use one explicitly approved fictional site. Keep the private native bucket and raw catalog out of the Visitor Worker. The host must supply the internal Node renderer with persistent single-writer SQLite storage, sharp, a separate recovery authority, an authoritative control read and a verified object stream. The Node module is a private service composition, not a public HTTP endpoint or a direct Worker bundle. A production bridge to this host is required.
2. Use portfolioService in lib/assets/portfolio-service.node.mjs with site UUID, canonical origin (no trailing slash), policyPath, authority, generation, control, read and an absolute expiresAt in Unix milliseconds. Follow the recovery-generation module's initialize, rotate, cleanStore and activate sequence outside the restored business backup. One active policy per site. Never put a policy backup back into service under a current epoch. Stop ingress and rotate in the independent domain **before** any restore. Require reconciliation, cache purge and all-instance acknowledgement. If unavailable, keep media disabled.
3. Bind read via portfolioReader in lib/assets/portfolio-reader.ts where a private bucket reader is available. The host's lookup must resolve the authorized site, asset and committed version to the immutable receipt including siteId, assetId, kind, objectVersion, nativeVersion, size and sha256. Return null on any discrepancy. Never source this from URL or client data. See tests/portfolio-reader.test.mjs. Keep this capability private to the renderer.
4. Route the owner and visitor methods via separate private service bindings. Users requires ECV_MEDIA_PILOT_SITE equal to the selected site UUID plus ECV_IMAGE_POLICY to owner. Existing private pilot membership still applies. The user's editor exposes the existing per-image choice. Select a file, attach it, explicitly consent and confirm publication. The library alone grants nothing.
5. The self-publish-v1 Visitor receives SITE_MEDIA_ORIGIN for the exact selected root and SITE_MEDIA to visitor alongside SITE_READER. The immutable release pointer is re-read during image delivery. No client cookie is forwarded. Only the host-scoped thumb and detail WebP routes are served. Set CDN bypass on these routes and HTML. Do not cache successful or denied responses.
6. Before any traffic, verify both origins where applicable, all hidden/missing slots, expiry, withdrawal while reading, project replacement, unpublish, fresh publication, pointer drift and a prior snapshot with a new recovery epoch. At two real edge locations record time, cache status, body size, variant and release version only. Confirm retired URLs fail on new requests after purge. Already delivered pixels cannot be recalled.
7. Stop visitor media and purge first. Disable new grants, preserve the external revocation state and private read compatibility, then remove both visitor options and both owner options together. Verify prior text, legacy origin and previous account reads. Re-enable only after fresh consent and publication. Do not treat a text-only rollback as cancellation of existing delivery elsewhere.
