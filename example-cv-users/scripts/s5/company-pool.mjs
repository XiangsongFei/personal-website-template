// Operator-side rehearsal only. The caller must supply the independent
// company-address storage, not an editor command or a restored site snapshot.
import { lifecycle } from '../../lib/publication/address-lifecycle.ts';
import { addressRoom } from '../../lib/company/address.mjs';
import { reviewInput, stamp, trialLabel } from './single-pool.mjs';

const positive = n => Number.isSafeInteger(n) && n > 0;
function requireOne(ok) {
  if (!ok) throw Error('POOL_REVIEW_CONFLICT');
}

// No fetch handler, environment switch or directory RPC is added. Ordinary
// addressStore callers cannot reach this path or supply operator evidence.
export function reviewOneCompany(authority, plan, clock = Date.now) {
  requireOne(authority?.id?.name === addressRoom(trialLabel));
  const { storage } = authority;
  const query = (q,...args) => storage.sql.exec(q,...args).toArray();
  return storage.transactionSync(() => {
    const now = clock();
    const { freeze, evidence:e } = reviewInput(plan,'company',now);
    const { action, slug, owner, request, release, epoch, revision, floor, until } = plan;
    const reclaim = action === 'review';
    requireOne((reclaim || action === 'hold') && positive(revision));
    requireOne(reclaim ? positive(floor) && positive(until) : floor === 0 && until === null && !freeze);
    const signature = stamp(['company-pool/v1',action,slug,owner,request,release,epoch,
      revision,floor,until,plan.issuedAt,plan.validUntil,e]);
    const [row] = query('SELECT body FROM website_address WHERE k=1');
    requireOne(row);
    const data = JSON.parse(row.body);
    const record = data.record;
    const summary = () => ({
      namespace:'company',state:data.record.state,epoch:data.record.epoch,
      revision:data.record.revision,until:data.record.until,active:false,
      publicationId:null,floor:data.last,applied:data.applied,
    });
    requireOne(record.slug === slug && record.publicationId === null);
    const [prior] = query('SELECT signature,revision FROM website_address_log WHERE request=?',request);
    if (prior) {
      requireOne(prior.signature === signature && prior.revision === record.revision && data.applied === request);
      return summary();
    }
    // The existing directory exports the lease epoch. Its internal record
    // advances on each release even when the same owner cancels and keeps
    // the lease. Check the public lease and use only the stored generation.
    requireOne(record.revision === revision && data.lease === epoch && record.epoch >= epoch && record.until === until &&
      data.applied === release && data.last === floor);
    if (reclaim) {
      requireOne(record.state === 'recovering' && record.org === owner && now >= until && plan.issuedAt >= until);
    } else {
      requireOne(record.state === 'available' && record.org === null &&
        typeof data.retired === 'string' && data.retired !== stamp(owner));
    }
    const next = lifecycle(record,{
      action:freeze?'freeze':action, org:owner, slug, expected:revision, epoch:record.epoch,
      checks:{ordinary:e.ordinary,disputed:e.disputed,protected:e.specialRights,verified:e.verifiedCompany,
        priorRouteClosed:e.routeClosed,cacheCleared:e.cacheCleared,mediaRevoked:e.imagesRevoked},
    },now);
    requireOne(next.state === (freeze?'frozen':reclaim?'available':'held'));
    data.record = next;
    data.lease = next.epoch;
    data.last = 0;
    data.applied = request;
    if (reclaim) data.retired = stamp(owner);
    else delete data.retired;
    query('INSERT INTO website_address_log(request,signature,revision) VALUES(?,?,?)',request,signature,next.revision);
    query('UPDATE website_address SET body=? WHERE k=1',JSON.stringify(data));
    return summary();
  });
}
