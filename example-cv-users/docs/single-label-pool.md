# One-label recovery and return rehearsal

This is an offline operator candidate for the synthetic label testing-lagoon
only, in two **independent** namespaces. Neither a release nor expiry is an
assignment. No website, identity, approval or right is manufactured by the
tools. No schedule, bulk API, live service binding or customer-facing control
is added. Existing normal withdrawal keeps the name.

## Required evidence

Use a new signed-off plan after 720 hours, based on independently retained
release and recovery records. Confirm the actual label is a designated
synthetic trial. Deny a missing proof, paused recovery, unresolved ownership
or unresolved cache status. Do not treat a caller-supplied JSON document as
operator authorization. The helper validates shape and timing; upstream
custody and operator identity are separate checks.

- Use mode single-synthetic-v1 and approved true. The issue and expiry times
  are UTC milliseconds, at most ten minutes apart. Submit one object, never
  an array. Operator time and the service or database clock must agree.
- Bind the exact namespace, slug, owner, epoch, release receipt and new
  request UUID. Evidence consists of the eight booleans ordinary,
  verifiedCompany, disputed, specialRights, routeClosed, cacheCleared,
  imagesRevoked and recoveryChecked. Only ordinary unencumbered names with
  all closure checks satisfied may be returned. Flagged rights freeze the
  name. No transfer of a frozen name is supported.
- Confirm both text and retired images are unavailable before return. A
  restored directory alone does not establish ownership or the current epoch.
  Reconcile independent evidence before reenabling reads and writes.

## Personal

scripts/s5/single-pool.mjs exports personalPoolReview. It accepts the exact
personal site UUID, owner UUID and independent release scope epoch. It
renders SQL for the existing internal s5_reclaim_address routine and never
connects. The disposable PG17.12 test wraps the body in a single explicit
transaction with SET LOCAL ecv.synthetic_pool='single-synthetic-v1'. A fresh
review must postdate the exact released row's deadline. Never submit a plan
created before expiry and wait for a timer. The release receipt must still
be current. Separate ordinary reservation after return acquires only the name.

The #337 candidate now consistently reports PT409 when an old cancel loses
to a completed review under the same eligible scope. No assignment is
changed. The installer is for the reviewed predecessor, not an in-place
upgrade for a previously installed copy. Inspect the live preimage separately.

## Company

scripts/s5/company-pool.mjs exports reviewOneCompany. The operator supplies
the corresponding isolated address authority (id.name matching addressRoom
for this exact trial slug and transaction-capable storage). No company
Worker, virtual publisher, login, approval or billing route calls it.
The test uses the same addressStore state and schema in an ephemeral SQLite
database. A future deployed invocation needs a separate, explicitly reviewed
operator binding. Do not add the operator fields to the editor API.

The first action, review, uses the company UUID as owner and matches the
last release request, public lease epoch, revision, floor and deadline.
Check the exact directory view rather than guessing its internal transition
counter. The result is available or frozen with an empty publication pointer.
A separate hold action requires a different eligible synthetic organization,
new request, review receipt, the returned epoch and revision, zero floor and
null deadline. The holder starts with no publication. Require a fresh approval
for that organization and epoch and an explicit publication. A stale owner,
old request, publication ID or previous lease must not restore old content.

## Local checks

~~~sh
node --test tests/{address-pool,address-lifecycle,address-recovery,company-address}.test.mjs
node --test tests/s5-release-address-db.mjs
~~~

Preserve the previous journal and recovery watermark when rolling back.
Do not reopen old routes or reassign pending labels by reverting code.
