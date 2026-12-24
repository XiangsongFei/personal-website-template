# Saved text and isolated publication

The website page offers a private saved preview wherever the managed text product is available. It refreshes the scoped snapshot after a confirmed text save. Failed reads keep the canvas empty and offer a retry. The editor still supports a local preview with optional examples.

The release panel requires the isolated Worker, a synthetic text service, J5 metadata, the text rehearsal owner binding and a J6 test projection. Production keeps its existing publication gates. No DNS, database installation or file activation is part of this change.

## Reproduce locally

Use the Node version in package.json and the locked dependencies. For browser runs, set S5_PLAYWRIGHT_MODULE to the absolute path of an installed Playwright ES module and S5_EVIDENCE to a private output directory outside the checkout. Set S5_CHANNEL to chrome for an installed Chrome, or leave it unset for the matching bundled Chromium.

```sh
npm run typecheck
npm run build
node --test tests/s5-*.test.mjs tests/managed-product.test.mjs
node --test --test-concurrency=1 --test-timeout=60000 tests/browser/s5-private.mjs tests/browser/s5-lifecycle.mjs
node tests/browser/s5-public-sites.mjs chromium
```

Browser contexts block service workers and dispatch requests to Miniflare. The fixture accepts synthetic accounts and binds all outbound calls to local adapters. The visitor hosts under sites.example.test exist only inside the test. Use synthetic text exclusively.

## Release contract

1. GET the J6 owner review resource to read the current revision, pinned version, address, publication time, visibility choices and whether saved changes are pending.
2. POST the site ID, revision, slug and two opt-ins to the same resource. The authenticated service prepares an immutable J5 version from the owner's saved text and appearance. It rejects missing names and occupied or reserved addresses. The rendered review includes both languages. Contact details and social links are separate opt-ins. J6 filters hidden sections. The fixture contains no file references.
3. Confirm the exact version in the dialog. The existing J6 submit and receipt resources bind the operation to the current session and site. Recheck the saved basis, publication revision and address uniqueness at commit. Reserve the address on first publication and keep ownership on withdrawal.
4. For an unknown result, query the original operation. The UI allows an explicit same-key retry only after an unknown receipt. It never automatically submits a new publication on reload.
5. Resolve the active pointer on each public request. A withdrawal removes the pointer and keeps the private draft. Republishing requires a new review.

The reference service in tests/fixtures/s5-rehearsal.mjs is in memory. It loses state on process exit. A durable implementation needs transaction-level uniqueness, revision checks, authenticated receipt retention and independent cache and withdrawal checks before any live enablement.
