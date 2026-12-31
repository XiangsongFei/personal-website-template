# Synthetic trial only

Use Node 24.22.1, the locked Users dependencies, the same fonts for all runs and the existing Playwright installation via S5_PLAYWRIGHT_MODULE. The ten bilingual studies and portrait are original synthetic SVG compositions, rendered to bounded PNG locally. No external asset service or real data is used.

~~~sh
node scripts/showcase/run.mjs
node scripts/showcase/run.mjs export "$EMPTY_NEW_DIRECTORY"
node scripts/showcase/run.mjs check "$LOCAL_PLAN"
~~~

For an authorised operator, LOCAL_PLAN is a private JSON file with origin https://admin.example-cv.com, site (exact approved empty synthetic site UUID), syntheticAccountOnly true, operatorApproval (approval reference), and slots (explicit approved subset of slot names from demo.json). Confirm the owner and site using the existing tools before running. Each step uses a new visible browser. Sign in directly through the existing login page. Never send cookies or passwords to another machine.

~~~sh
node scripts/showcase/run.mjs save "$LOCAL_PLAN" "$SITE@save"
node scripts/showcase/run.mjs upload "$LOCAL_PLAN" "$SITE@upload"
node scripts/showcase/run.mjs link "$LOCAL_PLAN" "$SITE@link"
node scripts/showcase/run.mjs grant "$LOCAL_PLAN" "$SITE@grant"
node scripts/showcase/run.mjs revoke "$LOCAL_PLAN" "$SITE@revoke"
~~~

Run revoke only when stopping the selected grants. No address is claimed. Inspect the saved preview and confirm the selected slug and bilingual content on the existing website page. Use its normal check, reserve, review and explicit publication controls. Do not substitute a script for that consent. If an entry has been edited or a slot occupied, stop and use the normal workspace. For urgent withdrawal use the individual image controls, unpublish and stop the host. Existing authorisations and history must not be silently restored.

For two-location readback prepare a local plan with approvedSynthetic true, site, region, origin (exact public trial root), paths (only the issued /images/…thumb.webp and /images/…detail.webp suffixes), and expected 200 or 404. Run node scripts/showcase/cdn.mjs "$EDGE" to validate offline, then on approved visitor computers append "$ORIGIN@$SITE" for actual anonymous GETs. Use the same paths after withdrawal and purge, repeat after restarts and again after explicit republication. Check the new paths separately. Do not share URLs containing retired handles. This utility does not purge or change any object.
