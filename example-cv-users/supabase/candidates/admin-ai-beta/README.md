# AI Beta candidate: policy delta only

Review on V41 application compatibility and installed AI baseline at
`7a4e33dfa9a27fb532d36cf3d3b0d81cad0c2812`. **Not an installation approval.**
Do not replay initial `admin-ai/meter.sql` on an installed database. No dispatcher,
billing tariff, meter ID, provider, ledger schema, receipts, or V41 save changes.

- Forward: require closed/zero/drained AI, exact predecessor admission-body and installed dispatcher fingerprints, forced RLS and existing role boundaries. Add two columns and replace only the two policy expressions. Preserve original defaults 3 admissions per UTC day and 20 seconds. Scope temporary DDL privilege to the transaction and withdraw it before commit.
- Pilot policy (not applied by migration): nullable `per_account_daily_limit` = NULL means no fixed daily count; `min_request_interval_seconds` can be 5–20. Application daily $1/monthly $10 remain separate runtime settings, not defaults. Existing one-pending limit, $0.09 reserve, receipt semantics, exact accounting and shared budget interlock are unchanged.
- Close: disable AI and zero budgets through the previously reviewed procedure; verify no live reservations. Do not clear history. Roll back only via separately approved `02-rollback.review.sql`: restore original policy expressions and remove only the two new columns. Old Worker/public save continue to use the same wire contract. Stop on a guard failure or unknown commit result; do not rerun blindly.

## Synthetic 17.12 acceptance

Use the sealed **Example-CV-AI-Closed-Install-V41-Rollback.zip** and its
`replay/native.mjs`, in a disposable local-only TLS lab. Follow the sealed
runner's environment and package setup through `node replay/rollback.mjs setup`;
do **not** run the old rollback suite, and never point this verifier at Supabase.
With the lab still running, set `ECV_SYNTHETIC_REPLAY` to the absolute extracted
`replay` directory and execute:

```sh
node supabase/candidates/admin-ai-beta/verify-isolated.mjs --synthetic-only
```

The verifier uses synthetic identities, no provider and no paid inference. It
checks exact forward/rollback definitions, default and NULL policy, cooldown,
two parallel reservations, timeout reserve, platform budgets and signed V41
save/read. Run away from a UTC day boundary. A prepared verifier is not a PASS.

## Browser and acceptance notes

Preferences are local to one browser and keyed by an opaque account-derived
namespace, not by the authorization session or the raw account ID. Local
storage holds only notice/preference values, never résumé text. It is not an
authorization mechanism or a legal consent audit log. New notice versions
require fresh acknowledgement and explicit re-enablement of automatic
translation. Existing authorization, field validation and result receipt
checks remain server-side. Local translation cache is in memory only and
scoped to the mounted workspace; dismount/account switches clear it.
Keyboard shortcuts operate in the target field: Tab adopts short unflagged
suggestions in empty fields, Esc dismisses, overwrite/long/flagged results
still use review. No adoption saves or publishes.
