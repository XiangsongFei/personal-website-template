# Platform sandbox

This isolated extension sits on the recruiting assistant and prior synthetic workspaces. It cannot process real payments or issue live entitlements. The Worker requires all local gates and the platform binding. Database installation rejects other targets. It starts closed and only the local fixture assigns a separate operator identity. It never creates a production administrator or contacts an external AI, notification or payment provider.

## Example policy

All amounts and limits are example values for development. There is no currency, renewal charge, invoice, real subscription or provider callback. A simulated order stores the quoted point amount. The organization owner manages its plan. Members can view aggregate use within their own verified organization. Personal plans are independent.

| Sandbox plan | Example points per 30 days | Mock units per UTC month | Active team tasks | Detailed usage |
| --- | ---: | ---: | ---: | --- |
| Free | 0 | 4 | 1 | No |
| Pro | 30 | 20 | 3 | Yes |
| Enterprise (teams only) | 120 | 80 | 8 | Yes |

Local JD creation, invitation preparation and a personal mock practice exercise each consume one synthetic unit. Consumption is recorded in the same transaction as the operation. A failed command or replay cannot charge again. Capacity means simultaneously active recruiting tasks. Pause or cancellation releases a slot. An over-limit team retains read and pause/cancel access. No plan bypasses identity, job restrictions, membership, consent or S10 contact limits. The basic editor, matching and privacy controls remain available without payment.

New orders require a current configuration revision. Payment, refund and cancellation are explicit sandbox commands. Repeated confirmation does not extend a term. A refund ends an entitlement only if that order is still its source. Expiry and immediate downgrade fall back to Free. Scheduled ending retains access until the existing term ends. Keeping a subscription active does not charge or renew it.

## Operations

Use the existing local identity fixtures in separate browser profiles. The operator fixture O sees only synthetic account codes, organization summaries, plan controls, aggregate metrics and submitted cases. It cannot grant itself reviewer approval. The independent reviewer R uses the existing organization verification queue. Freezes created from this desk are tracked separately so the desk cannot lift an existing fixture freeze. Cases require a manual response and a matching version. No automated complaint resolution or recruitment decision is performed. Use fictional input only.

## Reproduce

From the users package run npm ci and npm run build with the existing local Linux, Docker, terminal multiplexer and browser prerequisites. Start scripts/start-s13-preview.sh. The default port is 43180 on loopback. Stop with scripts/stop-s13-preview.sh. The four-hour timer discards all test records. The authentication and S5 rehearsal windows can expire earlier. Do not share browser profiles between different localhost rehearsals.

```sh
node --test --test-concurrency=2 tests/s13/{quota,config,billing,operations,guard}.mjs
node --test --test-concurrency=1 tests/s13/{browser,tabs}.mjs
```

The browser scripts use isolated application instances and synthetic users. They cover nine identities, two-tab contention, lost acknowledgement, offline recovery, simulated billing, manual review and restart. There is no claim of production readiness, real payment compatibility or physical-device testing.
