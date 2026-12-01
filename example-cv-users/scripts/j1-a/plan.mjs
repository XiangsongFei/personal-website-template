import assert from 'node:assert/strict';

// Worker ingress, outbound Auth HTTP and UDS HTTP are counted at dispatch.
// A Worker service binding is additionally counted before its UDS leg.
export const limits = Object.freeze({
  startup: 12, identity: 18, read: 48, close: 12,
  auth: 28, closeAuth: 4, rpc: 24, originalKey: 2, sql: 16, closeSql: 8,
});
export const totalHttp = limits.startup + limits.identity + limits.read + limits.close;

const flow = {
  'auth-ready': ['startup', { readiness: 8, health: 1 }],
  'create-a': ['identity', { create: 1 }],
  'create-b': ['identity', { create: 1 }],
  'login-a': ['identity', { worker: 1, password: 1, user: 2, jwks: 1, logout: 1 }],
  'login-b': ['identity', { worker: 1, password: 1, user: 2, jwks: 1, logout: 1 }],
  'anonymous-worker': ['read', { worker: 1 }],
  'worker-a': ['read', { worker: 1, user: 2, jwks: 1, binding: 1, rpc: 1 }],
  'worker-b': ['read', { worker: 1, user: 2, jwks: 1, binding: 1, rpc: 1 }],
  'native-introduction': ['read', { rpc: 1 }],
  'native-profile': ['read', { rpc: 1 }],
  'native-text-key': ['read', { rpc: 1 }],
  'native-intro-key': ['read', { rpc: 1 }],
  'native-no-token': ['read', { rpc: 1 }],
  'native-wrong-profile': ['read', { rpc: 1 }],
  'logout-a': ['close', { worker: 1, logout: 1 }],
  'logout-b': ['close', { worker: 1, logout: 1 }],
  'delete-a': ['close', { delete: 1 }],
  'delete-b': ['close', { delete: 1 }],
};
for (const [phase, hops] of Object.values(flow)) Object.freeze(hops);
export const flows = Object.freeze(Object.fromEntries(
  Object.entries(flow).map(([id, [phase, hops]]) => [id, Object.freeze({ phase, hops })]),
));

const authHops = new Set(['readiness', 'health', 'create', 'password', 'user', 'jwks', 'logout', 'delete']);
const keyFlows = new Set(['native-text-key', 'native-intro-key']);
const zero = () => Object.fromEntries(Object.keys(limits).map(key => [key, 0]));

export function createMeter(clock = () => performance.now()) {
  const started = clock();
  const counts = zero();
  const byFlow = {};
  const seen = new Set();
  let phase = 'normal', closing, active;
  function charge(keys) {
    assert.ok(keys.every(key => counts[key] < limits[key]), 'J1_A_BUDGET_STOP');
    for (const key of keys) counts[key]++;
  }
  function checkTime() {
    assert.ok(phase === 'close' ? clock() - closing < 600_000 : clock() - started < 900_000, 'J1_A_TIME_STOP');
  }
  return Object.freeze({
    async step(id, perform) {
      const rule = flows[id];
      assert.ok(rule && !active && !seen.has(id) && (rule.phase === 'close') === (phase === 'close'), 'J1_A_FLOW_STOP');
      checkTime();
      seen.add(id);
      const used = byFlow[id] = {};
      const hop = name => {
        assert.equal(active, id, 'J1_A_INACTIVE_FLOW');
        checkTime();
        assert.ok(Object.hasOwn(rule.hops, name) && (used[name] ?? 0) < rule.hops[name], 'J1_A_HOP_STOP');
        charge([rule.phase, ...(authHops.has(name) ? [phase === 'close' ? 'closeAuth' : 'auth'] : []), ...(name === 'rpc' ? ['rpc'] : []),
          ...(name === 'rpc' && keyFlows.has(id) ? ['originalKey'] : [])]);
        used[name] = (used[name] ?? 0) + 1;
      };
      active = id;
      try { return await perform(hop); } finally { active = undefined; }
    },
    sql() { checkTime(); charge([phase === 'close' ? 'closeSql' : 'sql']); },
    beginClose() {
      assert.ok(phase === 'normal' && !active, 'J1_A_CLOSE_PHASE');
      phase = 'close'; closing = clock();
    },
    snapshot() { return structuredClone({ counts, byFlow, totalHttp: counts.startup + counts.identity + counts.read + counts.close }); },
  });
}
