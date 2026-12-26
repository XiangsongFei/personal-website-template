# Recruiting assistant rehearsal

The local agent is a human-controlled workflow. It requires the synthetic S8 through S11 gates and a separate S12 capability. It never calls a model or sends messages to external recipients. The disabled future capabilities remain closed.

A verified company owner, admin or HR member selects a versioned internal job and sets a recruiting goal. The local draft adapter uses only that job's structured criteria. Goal and JD text never become search predicates. Review the generated JD, edit and save changes, then explicitly approve the current revision. A changed job requires a new task. The review panel delegates discovery and evidence to S11, including skill OR. Unknown fields are not evidence against a person. There are no hiring decisions, scores or rankings.

Select an individual result and review the current authorization before drafting copy. The internal draft is an aid to review. The only execution is a single synthetic S10 intent without text or private coordinates. A ten-minute ticket binds the actor, task revision and disclosure version. Explicit individual confirmation is mandatory and is checked again in the transaction. Pause, resume, cancellation, superseding edits and expired or revoked authorization invalidate old tickets. Use contact history to withdraw an existing intent. Cancelling a task does not undo a previously acknowledged action.

The task report counts actions and live S10 response states, retaining no candidate snapshot. Owners and admins can review team tasks. HR membership grants only the member's own tasks. Viewers have no agent access. Operator commands check the active session, company, membership and replay fingerprint. A lost acknowledgement can be reconciled with the same command and key. The original receipt does not re-run the action.

Run the scoped tests from the users package with the existing isolated prerequisites. Test cases use separate synthetic accounts, temporary PostgreSQL and a loopback Worker. The browser test requires the existing Playwright and Chromium setup.

```sh
node --test tests/s12-model.test.mjs tests/s12/{task,actions,roles}.mjs
node --test tests/s12/browser.mjs
```
