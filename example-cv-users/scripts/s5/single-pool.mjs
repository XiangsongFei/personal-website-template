// Narrow local rehearsal. Only a trusted operator supplies these attestations.
// No connection, expiry job, directory enumeration or public route.
import { createHash } from 'node:crypto';
import { exact, uuid } from '../../lib/business/protocol.mjs';
import { ordinaryLabel } from '../../lib/publication/address-lifecycle.ts';

export const trialLabel = 'testing-lagoon';
export const stamp = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function reviewInput(plan, namespace, now = Date.now()) {
  const common='mode namespace slug owner epoch request release issuedAt validUntil approved evidence'.split(' ');
  exact(plan, [...common,...(namespace==='personal'?['site']:['action','revision','floor','until'])]);
  if (!['personal', 'company'].includes(namespace) || plan.namespace !== namespace ||
      plan.mode !== 'single-synthetic-v1' || plan.approved !== true ||
      plan.slug !== trialLabel || !ordinaryLabel(plan.slug) ||
      ![plan.owner,plan.request,plan.release].every(uuid) ||
      new Set([plan.request,plan.release,plan.owner]).size !== 3 ||
      (namespace==='personal'&&(!uuid(plan.site)||[plan.owner,plan.request,plan.release].includes(plan.site))) ||
      !(namespace === 'personal' ? uuid(plan.epoch) : Number.isSafeInteger(plan.epoch) && plan.epoch > 0) ||
      !Number.isSafeInteger(plan.issuedAt) || !Number.isSafeInteger(plan.validUntil) ||
      !Number.isSafeInteger(now) || plan.issuedAt > now || now >= plan.validUntil ||
      plan.validUntil - plan.issuedAt > 600000) throw Error('INVALID_POOL_SCOPE');
  const fields = 'ordinary verifiedCompany disputed specialRights routeClosed cacheCleared imagesRevoked recoveryChecked'.split(' ');
  const e = plan.evidence;
  exact(e,fields);
  if (!fields.every(key => typeof e[key] === 'boolean') || !e.recoveryChecked) throw Error('REVIEW_INCOMPLETE');
  const freeze = !e.ordinary || e.verifiedCompany || e.disputed || e.specialRights;
  if (!freeze && !(e.routeClosed && e.cacheCleared && e.imagesRevoked)) throw Error('REVIEW_INCOMPLETE');
  return { freeze, evidence: Object.fromEntries(fields.map(k => [k,e[k]])) };
}

// Only generates a transaction body for the already guarded #337 function.
// All values are either validated UUIDs, the fixed label or literal booleans.
export function personalPoolReview(plan) {
  const { evidence, freeze } = reviewInput(plan, 'personal');
  return `DO $scope$ BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>current_user
   OR current_setting('server_version_num')<>'170012'
   OR current_setting('ecv.synthetic_pool',true) IS DISTINCT FROM 'single-synthetic-v1'
   OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
 THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(3303,55);
 IF NOT floor(extract(epoch FROM clock_timestamp())*1000) BETWEEN ${plan.issuedAt} AND ${plan.validUntil-1}
 THEN RAISE EXCEPTION 'EXPIRED_REVIEW'; END IF;
 -- A pre-issued review cannot turn into a delayed automated return.
 IF NOT ${freeze} AND NOT EXISTS(
   SELECT FROM cv_product_private.s5_release_log
    WHERE owner_id='${plan.owner}' AND site_id='${plan.site}' AND slug='${trialLabel}'
      AND epoch='${plan.epoch}' AND request_id='${plan.release}' AND op='release'
      AND extract(epoch FROM expires_at)*1000<=${plan.issuedAt}
 ) THEN RAISE SQLSTATE 'PT409'; END IF;
END $scope$;
SELECT cv_product_private.s5_reclaim_address('${plan.site}','${plan.owner}','${trialLabel}',
 '${plan.request}','${plan.release}','${plan.epoch}','${JSON.stringify(evidence)}'::jsonb);
`;
}
