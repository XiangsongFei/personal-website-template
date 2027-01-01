# Company website translation

Off by default. No shared preferences, personal site binding, hiring tasks or copied translation from the bilingual copy tool. A separate per-editor switch is shown only when the server returns a valid grant. It starts off each session. The personal editor is unchanged.

## Local check

Use Node 24.22.1 and the repository's local PG17, GoTrue, PostgREST and Playwright prerequisites. Run from example-cv-users. The browser script requires the installed Playwright module via S5_PLAYWRIGHT_MODULE. All identities, translations and usage in this test are synthetic. Do not supply a model key.

```sh
node --test tests/company-translation.test.mjs tests/company-editor.test.mjs
S5_PRODUCTION_BUILD=1 ECV_TEST_COMPOSITION=miniflare-only npm run build
S5_LOCAL_CHROMIUM=1 node --test tests/company/translation-browser.mjs
```

The first flag enables managed recruitment routes. The second flag is for the local fixture only. Never release that artifact. An ordinary release-shaped regression uses a separate build.

```sh
S5_PRODUCTION_BUILD=1 npm run build
npm run typecheck
S5_LOCAL_CHROMIUM=1 node --test --test-concurrency=1 tests/company/template-browser.mjs tests/company/browser.mjs tests/company/virtual-preview.mjs
```

## Scope and receipts

The existing signed companySite path checks the active session, role and organization. The company object rechecks its plan, actor, epoch, saved revision, item type and stable ID, source baseline and blank target. The editor sends one edited string after composition ends and typing pauses for one second. The saved source digest binds the editing baseline, while the request fingerprint includes the exact unsaved input. Placeholders never become input. Save newly added product or case items first. Clear and save any previous target before requesting a new translation. The personal AI contract limits an input to 4200 UTF-8 bytes. Do not include private details. Pattern checks for contact details and links are additional precautions, not a guarantee that arbitrary prose is anonymous. Contact, team and founded fields are excluded.

Tab in the empty target or the suggestion button requests adoption. Long text and review notes open a confirmation dialog. A separate non-generating check validates the receipt, suggestion digest and current editing rights. The user must save edits separately. Neither adoption nor save publishes the text.

ECV_COMPANY_TRANSLATION is a separate server-only JSON setting. It requires exact org and actor UUIDs, company epoch, until in Unix milliseconds, cap in whole requests, mode and model. Synthetic mode requires the private ECV_COMPANY_TRANSLATION_FIXTURE test service and is unavailable in a normal release build. A simulated lease alone cannot grant provider access. Provider mode requires a separately approved editor, model gpt-6.2-sol and a dedicated server-only ECV_COMPANY_TRANSLATION_KEY. No binding or key is provisioned by this change. Keep it off pending separate authorization. The configured cap counts all attempts per company storage namespace and mode, including unknowns. It is not a dollar budget or invoice.

The company_translations table is initialized on first permitted use in the existing CompanySite SQLite namespace. It records request IDs, fingerprints, model, mode, timestamp, state, output digest and available token counts. A reservation precedes the provider call. Identical input at the same address and saved revision is not sent again, including after a disconnect or reload. There is no automatic retry, release, or replay of raw answers. Retain unresolved rows for operator review. No personal or recruiting balances are consumed. A new source revision is a distinct request.

## Rev300 Mac handoff

The existing CompanySite object owns the meter. The synthetic track remains limited to the local fixture. Leave all three settings absent until independent review. Set the dedicated translation secret only on the server. The JSON setting ECV_COMPANY_TRANSLATION uses this shape with operator-approved values, never test credentials.

~~~text
{ "mode":"provider", "org":"<UUID>", "actor":"<UUID>", "epoch":<number>, "until":<milliseconds>, "model":"gpt-6.2-sol", "cap":<lifetime count>, "glossary":[{"zh":"晴港","en":"Harbor Studio"}] }
~~~

For the fictional site a separate ECV_COMPANY_TRANSLATION_APPROVAL is mandatory. Copy only mode, org, actor, epoch, until, model and cap into this separate authorization, then add purpose equal to company-translation-v1, approval equal to the active virtual lease approval, and a distinct approval ticket UUID in ticket. Use an independently authorized ticket. Never reuse a simulated reviewer receipt. The deadline must fit within the active publishing lease. No extension via the text display licence. Removing the approval stops the trial. No recruitment provider rights follow from this grant.

Use only cleared synthetic examples. Check a request once and inspect the company_translations row for request, mode, state and token counts. The provider receives the request UUID for correlation. An invalid output consumes a slot. Stop on unknown or timeout, reconcile by ID without repeating a charge. No actual cost can be inferred from a token count alone. Confirm the provider model and spending controls before any real test.

| Field | Synthetic input | Check |
|---|---|---|
| Name | 晴港 | Exact approved glossary term |
| About | 晴港于 2025-03-06 启动场地调研。 | Same date, no certification |
| Product | A report costs $20. | Preserve $20 |
| Case | 两个观察点各节水 8%，对照组为 8%。 | Preserve both percentages |
| Culture | 每周讨论花园设计。 | No employee names or additional facts |
| Join | 招聘计划尚未公布。 | Never invent openings |
| Long | Two paragraphs of public landscape design notes, separated by a blank line, over 65 characters. | Paragraphs and review dialog |

## Stop and rollback

Remove the dedicated enablement setting. Reload the editor and check that the switch is absent, a pending suggestion cannot be adopted and existing manual edits can still be saved. Roll back the Users application if needed, keeping the additive table intact. No schema change to personal, hiring, media grants, or the publication snapshot is required.

## Assumptions & Blockers

- Assumptions — The editor supplies cleared business copy only.
- Blockers — Real calls and release require separate authorization and Mac review.
- Decisions — Confirm against storage on adoption. Keep unknown charges reserved.
- Known Issues — No model-quality or production acceptance. Newly created items need a saved ID.
