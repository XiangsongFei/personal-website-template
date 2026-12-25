# Text publishing with a local PostgreSQL database

The isolated setup uses the compiled Users Worker, its normal session and workspace checks, the real editor, PostgreSQL transactions, and J6 public rendering. Authentication and AI are synthetic. The older in-memory rehearsal remains available separately.

## Run the product checks

Use the Node version from package.json, the locked dependencies, a local Docker Unix socket and an already installed official postgres:17.12 image. The runner checks the running server version. It never pulls an image, mounts a host directory, publishes a port, connects to an existing database or creates a remote resource.

Set S5_PLAYWRIGHT_MODULE to the absolute path of the Playwright or Playwright Core ES module. Set S5_CHANNEL to chrome if using an installed Google Chrome. Use a private output directory outside the checkout for S5_EVIDENCE.

```sh
export S5_EVIDENCE="$(mktemp -d)"
npm run test:s5:persistent
```

The combined command typechecks, builds and runs the following two opt-in suites. Once built, each may also be run separately.

| Command | Evidence |
|---|---|
| npm run test:s5:postgres | Real transactions, races, server-side authorization, original-key receipts, rollback, independent visibility choices and restart |
| npm run test:s5:browser | Real Chrome, two private sessions, visitors, AI adoption, saves, lost replies, isolated release controls, three restart checkpoints, keyboard and responsive layout |
| node --test tests/s5-postgres-contract.test.mjs | Wire validation, binding separation and default production closure. This subset runs in ordinary CI without Docker. |

The runner provisions two empty private workspaces. Tests save through the Worker. For H4, compare the two publication pointers and the hashes of four bilingual document bodies before and after a fresh Worker and then a clean shutdown and restart of the same cluster. No seeding or replay occurs at restart. After withdrawal, both languages must be unavailable and the other site must remain identical. A later explicit release must use a new reviewed version. Each test discards only its own disposable container and volume at teardown. Do not use this setup for user data.

## What is persisted

- The local identity adapter maps a verified password session to its actor. No caller chooses a publication owner. Gateway and visitor connections have separate grants. Only the setup and independent test observer use the local administration connection.
- The local foundation supplies the site, text revision, receipt, ownership, pointer, audit and outbox structures needed by the application. J5 appearance and the J6 release and public pointer SQL run from their existing candidates without editing those files.
- The S5 owner RPC takes the same site lock as text saves and appearance changes. It prepares a filtered immutable version and records the selected slug, publication revision and visibility choices. An unchanged review can reuse the same ID within its session. A review does not reserve a slug or publish.
- A submit checks the original receipt first, compares the actor, session, saved basis and publication revision, and reserves the first address under a unique constraint inside the J6 transaction. An error rolls back the address, snapshot, receipt, audit, outbox and pointer together. Withdrawal keeps the address and private draft. Retrying an old committed request only returns the earlier receipt.
- Text-only versions omit file references and hidden content. Contact, email and social links are separately opt-in. The public service receives a normalized test hostname without browser credentials and resolves only the current pointer. HTML and JSON responses use no-store.

## Boundary for a future deployment

The text-postgres selector requires the isolated environment, batched private reads, the owner and public J6 test bindings and the J5 appearance binding. The UI identifies this as a local database. The in-memory selector retains its existing combined links option. Neither selects a live release service.

The test foundation is a constrained compatibility schema. It supplies synthetic sessions and the text-only J5 table shape. Its introduction and saved sections share one revision table. Production managed text has a different source, and a full J5 installation uses its own history and restore policies. Keep release reviews out of restorable private history. Never deploy the fixture, grant the synthetic identity role to clients, or enable a test selector on a shared environment.

Before a separately authorized pilot, adapt the capture to the real managed workspace and revision source with the same writer locks, use live session and owner authorization, isolate review records, and verify the public projection and hostname ownership. Validate closed installation, failed writes, restart and withdrawal in a nonproduction environment. Preserve all existing Worker bindings and leave file access and file history closed. No Hosted migration or Worker upload is part of these commands.
