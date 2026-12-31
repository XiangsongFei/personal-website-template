# Approved fictional employer only

The only permitted target is a dedicated, empty test workspace. Never use normal employers, private profiles or real credentials in fixtures. Real account creation, verification, membership and review require the authorised human operator. Use the existing personal domain first. HR and OPS DNS are not prerequisites.

Run node scripts/trial/company.mjs plan once to generate an offline template with stable operation IDs. Keep it private across retries. The operator signs up normally, confirms the dedicated empty user's site UUID and sets site and approved in that local file. Use the existing Playwright installation via S5_PLAYWRIGHT_MODULE. No passwords are supplied to the program.

~~~sh
node scripts/trial/company.mjs inspect "$PLAN"
node scripts/trial/company.mjs create "$PLAN" "$SITE@create"
~~~

Record only the returned fictional org in that same plan. Confirm the fictional label is correct. The next step submits the normal review flow without a real company identity or evidence. Never auto-approve it. Stop if a separate test-only review or test-tenant isolation cannot be guaranteed.

~~~sh
node scripts/trial/company.mjs submit "$PLAN" "$SITE@submit"
node scripts/trial/company.mjs jobs "$PLAN" "$SITE@jobs"
~~~

Only after the designated reviewer independently confirms a test scope may the owner create the two synthetic jobs. This program has no action to send messages, invite people, join a real employer, create a model allowance or publish a talent profile. Those flows are exercised only on the isolated fixture with a second organisation, team membership and a synthetic card. An ambiguous create result requires readback and matching the original request; never regenerate a request file to try again.

After scope approval restrict the enterprise service to the exact org via ECV_REVIEW_ORGS and the corresponding private ledger allocation. Keep contact off until the separately approved scripts/contact/RELEASE.md process is verified. Stop by removing eligibility and disabling the service binding, preserving the original actor IDs, requests, reserves and private data. Re-enable only after rechecking membership, authorised projections and current data.

Local rehearsal uses node --test tests/recruitment/company-trial.mjs. It requires only the existing disposable database fixture.
