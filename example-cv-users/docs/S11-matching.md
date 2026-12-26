# Job comparison in the isolated workspace

This extension runs on the disposable S8–S10 simulator. It is a manual review aid with no scoring, hiring decisions, external models, external delivery or export interface. The matching route requires the local-only build and all prior synthetic feature gates. No production installation is included.

## Try it

Use the same local prerequisites as the contact rehearsal. From the users package run npm ci and npm run build, then scripts/start-s11-preview.sh. The default loopback port is 41180. Stop with scripts/stop-s11-preview.sh. The four-hour timer also disposes the fixture. Stopping discards the synthetic data.

- In your personal workspace, open Job comparison. Enter structured requirements or use a local example, review the editable terms and compare. This only uses the current searchable projection belonging to the signed-in person. A private draft or unconfirmed edit does not change the comparison. A skill prompt invites the person to supply an example if relevant.
- In your enterprise workspace, choose a verified organization. An owner, admin or recruiter can save a private draft; viewers can read. No vacancy is published. Edit and confirm terms before starting a comparison. Use the individual review button to check the exact candidate projection and job versions again.
- Try “Looking for a full-time frontend engineer in Shanghai with React and SQL, 3 years of experience” or “寻找上海的全职前端工程师，熟悉 React 和 SQL，至少 3 年工作经验”. Mock AI is a local alias dictionary. Neither parser sends or stores the original sentence. An unsupported fragment rejects the entire proposal. Check structured fields even after successful parsing.

## Contract and access

The existing workspace POST endpoint accepts the matching action with a closed payload. Operations are spaces, jobs, save, find, inspect and compare. Job changes use the expected revision and an actor-scoped request UUID. A replay returns only the original receipt. Reject stale jobs instead of silently refreshing their criteria. Empty or unauthorized personal comparisons produce no candidate data. Reads use the existing session qualification, organization lock, active membership, projection policy and contact preference gates. The contact indicator never authorizes a send. S10 rechecks that separately.

The vocabulary is a closed set of roles, skills, preferred work cities, work types and a whole-year experience reference. Cities are job preferences only. No demographics, identity, residence, educational pedigree, employer history or contact status enters the matching criteria. Only exact disclosed vocabulary terms and the experience value are compared. Incomplete or unmapped information remains unknown. Each criterion is explained separately. Explicit filters require evidence for all or any requested skills according to the saved AND or OR selection (legacy drafts default to AND), any selected option within each other group, and the chosen experience reference when selected. They are off by default. Results retain consent-time order and an ID tie-breaker, with ten entries per page. No match history is cached or written to the database. Active views recheck regularly and clear on permission failure, offline state or backgrounding. Already delivered content cannot be recalled.

There is a local capacity limit of 50 draft jobs per organization and ten codes per category. Offset pages can shift when consent changes. The schema, controlled vocabulary, procedures and rollback candidate are local fixtures only. Rollback refuses enabled or populated job stores. To test, use the existing Chromium setup with Playwright and run:

```sh
node --test tests/s11-parser.test.mjs tests/s11-explain.test.mjs tests/s11/{schema,jobs,results,self,guard}.mjs
node --test tests/s11/browser.mjs
node tests/s11/performance.mjs
```

The performance harness measures a two-filter page on synthetic populations. SQL execution, complete loopback API time and browser click-to-frame latency are distinct. These checks do not establish service capacity, independent device acceptance or permission for a production release.
