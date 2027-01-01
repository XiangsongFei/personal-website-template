# Restore coverage for explicitly enabled additions

This supplement to RECOVERY.md is offline. No network, deployment, write,
model call or balance adjustment is supported. Keep manifests private. Do
not transmit backups, secrets, logins, object addresses or customer rows.
Always stop readers and writers, inventory **all** actual installations and
seal the expected scope outside the application backup. Never infer that a
missing export means the service was absent.

Run from example-cv-users with the existing Node 24 environment.

~~~sh
node scripts/rehearsal/optional-coverage.mjs plan
node scripts/rehearsal/optional-coverage.mjs schema fifth
node scripts/rehearsal/optional-coverage.mjs schema personalPool
node scripts/rehearsal/optional-coverage.mjs inspect provider LOCAL_COPY
node scripts/rehearsal/optional-coverage.mjs inspect companyMedia LOCAL_COPY
node scripts/rehearsal/optional-coverage.mjs inspect companyPool LOCAL_COPY
node scripts/rehearsal/optional-coverage.mjs compare LOCAL_MANIFEST
~~~

The schema commands only print read-only PG queries. Run a selected query
on the authorized operator side at the same stopped point and on its decrypted
copy. Require exactly one valid JSON result per check. Repeat for every
daily and weekly point. Continue the existing schema, privilege, constraint,
routine fingerprint, history, object and byte-by-byte recovery checks. The
supplement cannot substitute for them.

|Feature|Additional checks|
|---|---|
|fifth|Three original slots plus fourth and fifth owner/site/expiry, runtime controls, file claims, references and three patched procedures. Verify both independent opt-ins and retire stale eligibility before any readmission.|
|personalPool|Personal release scope, event history, name, publication pointer, generation and operator review. A missing release must not make the name available.|
|companyPool|Read the separate company directory and its ordered receipt history. Check the current event. Never restore the live revocation authority from the site copy.|
|companyMedia|The renderer derives thumb and detail on demand. Inventory private company_media and the company_site references, receipts, drafts, versions and grants. Regenerate both tiers in isolation, validate dimensions, pixels and disclosure, and prove retired links remain denied. There is no new persistent company derivative table. Personal R2 derivatives remain separate.|
|provider|Require provider_decisions, provider_allocation and provider_attempts with the existing calls, budgets, prior, drafts and simulation data. Reconcile the permanent allocation and independent per-attempt holds. Unknown, reserved or overrun observations keep review on hold. A restored balance never authorizes a retry or releases a hold.|

## Comparing the records

Keep the original comparePoint envelope. Add a top-level features array of
objects with feature and the opaque id of the corresponding inventory row,
one per selected feature and object. Store each result at
inventory[i].features[feature] in both source and copy. Keep the original
inventory digest and size unchanged. Multiple PG checks may reference one
PG entry. For SQLite the ordinary inventory digest is also the feature
frontier. Do not mix a moving source with the selected point.

On the independent authority record also require readerStopped and
writerStopped true. Store frontiers keyed by feature + "/" + id. Each
must have current (the independent, current frontier), receipt (a separate
review digest), reconciled and independent true. Require thumbChecked,
detailChecked and revokedDenied for companyMedia and ledgerReconciled for
provider. Never populate the independent side by copying the backup. An
older snapshot after a revocation, claim, debit or change of owner must HOLD.
Resolve it through the live independent journal and issue fresh evidence
before another comparison.

An installation with none of these features may omit both features and
frontiers to retain the previous policy. This requires the operator's
inventory to establish the true deployment scope. For enabled additions,
use this comparison; the older command alone does not inspect new proofs.
Malformed or missing input, wrong generations, lost receipts or inconsistent
rows prevent clearance. Exit 2 is HOLD. Exit 0 for compare only qualifies
the *supplied* evidence for manual review. mayActivate is always false.
No offline check can verify original custody or an item omitted everywhere.
