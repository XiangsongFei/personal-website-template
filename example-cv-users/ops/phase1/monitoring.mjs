// Pure offline contract. No logger, network, timers, user data or automatic actions.
// The caller supplies observations; receipt evidence stays in the private lane.
const operations = new Set(['login','qualification','workspace','read','save','receipt','preview','logout','stop']);
const incidents = new Set(['access_violation','false_success','unreconciled','stop_failed']);
const nonnegative = value => Number.isFinite(value) && value >= 0;

function classify(status,transport) {
  if (transport === 'timeout' || status === 408 || status === 504) return 'timeout';
  if (transport === 'network') return 'network';
  if (transport === 'invalid_body') return 'invalid_response';
  if (transport !== undefined || !Number.isInteger(status) || status<200 || status>599) return 'invalid_sample';
  if (status<300) return 'ok';
  if (status===401) return 'authentication_required';
  if (status===403) return 'denied'; // No inference about the cause or expiry.
  if (status===409) return 'conflict';
  if (status===429) return 'rate_limited';
  if (status>=500) return 'service_error';
  return status>=400 ? 'request_error' : 'invalid_response';
}

export function monitorRequest(sample) {
  const operation = operations.has(sample?.operation) ? sample.operation : 'unknown';
  const elapsedMs = nonnegative(sample?.elapsedMs) ? sample.elapsedMs : null;
  const poolWaitMs = nonnegative(sample?.poolWaitMs) ? sample.poolWaitMs : null;
  const status = sample?.status;
  const incident = incidents.has(sample?.incident) ? sample.incident : null;
  let outcome = classify(status,sample?.transport);
  if (operation==='unknown' || elapsedMs===null ||
      (sample.poolWaitMs!==undefined && poolWaitMs===null) ||
      (sample.incident!==undefined && !incident)) outcome='invalid_sample';

  // A transport error cannot decide a write. Only an explicit, consistent
  // business result can close it. A receipt lookup never sends another save.
  const tracksWrite = operation==='save'||operation==='receipt';
  const confirmed = tracksWrite && sample.result==='confirmed' && outcome==='ok';
  const rejected = operation==='save' && sample.result==='rejected' &&
    ['authentication_required','denied','conflict','request_error','rate_limited'].includes(outcome);
  const pending = tracksWrite && !confirmed && !rejected;
  if (pending && outcome==='ok') outcome='unconfirmed';
  if (operation==='stop' && outcome==='ok' && sample.result!=='confirmed') outcome='unconfirmed';
  const alarm = incident || (operation==='stop' && outcome!=='ok') ? 'STOP' :
    pending ? 'RECONCILE' : outcome==='invalid_sample' ? 'INCOMPLETE' : 'NONE';
  // Never spread sample into a log object, even for unexpected errors.
  return {operation,outcome,elapsedMs,poolWaitMs,incident,alarm};
}

function distribution(values) {
  const sorted = values.filter(nonnegative).sort((a,b)=>a-b);
  const percentile = p=>sorted.length ? sorted[Math.ceil(sorted.length*p)-1] : null;
  return {count:sorted.length,p95:percentile(0.95),p99:percentile(0.99)};
}

// Summarize one predeclared operation class and interval. Thresholds are
// caller-owned, not product defaults. Never mark a sample as formal acceptance.
export function summarizeRequests(samples,limits) {
  if (!Array.isArray(samples)) throw new TypeError('EXPECTED_SAMPLES');
  const events = samples.map(monitorRequest);
  const total = events.length;
  const latencyMs = distribution(events.map(e=>e.elapsedMs));
  const poolWaitMs = distribution(events.map(e=>e.poolWaitMs));
  const errors = events.filter(e=>e.outcome!=='ok'||e.incident).length;
  const errorRate = total ? errors/total : null;
  const outcomes = {};
  for (const event of events) outcomes[event.outcome]=(outcomes[event.outcome]??0)+1;
  const reasons = new Set();
  for (const event of events) {
    if (event.alarm==='STOP') reasons.add(event.incident??'stop_failed');
    if (event.alarm==='RECONCILE') reasons.add('receipt_unknown');
    if (event.outcome==='invalid_sample') reasons.add('invalid_sample');
  }
  const classes = new Set(events.map(e=>e.operation));
  if (!total) reasons.add('no_samples');
  if (classes.size>1) reasons.add('mixed_operations');
  const valid = limits && nonnegative(limits.maxP95Ms) && nonnegative(limits.maxP99Ms) &&
    limits.maxP95Ms<=limits.maxP99Ms && nonnegative(limits.maxErrorRate) && limits.maxErrorRate<=1;
  if (!valid) reasons.add('no_valid_limits');
  const checkPool = limits?.maxPoolWaitP99Ms!==undefined;
  if (checkPool && (!nonnegative(limits.maxPoolWaitP99Ms)||poolWaitMs.count!==total))
    reasons.add('incomplete_pool_wait');
  const breached = [];
  if (valid && total) {
    if (latencyMs.p95>limits.maxP95Ms) breached.push('p95');
    if (latencyMs.p99>limits.maxP99Ms) breached.push('p99');
    if (errorRate>limits.maxErrorRate) breached.push('error_rate');
    if (checkPool && nonnegative(limits.maxPoolWaitP99Ms) && poolWaitMs.p99>limits.maxPoolWaitP99Ms)
      breached.push('pool_wait_p99');
  }
  const alarm = events.some(e=>e.alarm==='STOP')||breached.length ? 'STOP' :
    reasons.has('receipt_unknown') ? 'RECONCILE' : reasons.size ? 'INCOMPLETE' : 'NONE';
  return {version:'phase1-metrics/v1',operation:classes.size===1?events[0].operation:null,
    total,errors,errorRate,outcomes,latencyMs,poolWaitMs,alarm,reasons:[...reasons].sort(),
    breached,executable:false};
}
