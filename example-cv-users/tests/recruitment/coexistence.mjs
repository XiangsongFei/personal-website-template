import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { runtime } from '../runtime.mjs';
import { env } from '../fixtures/product-text.mjs';
import { managedMode } from '../../lib/site/managed-product.ts';

const recipient = 'https://share.example-cv.com';
const managed = {
  ...env,
  USERS_PRODUCT_TEXT_MODE: managedMode,
  USERS_PRODUCT_RPC_SECRET: randomBytes(32).toString('hex'),
  USERS_PRIVATE_TEXT_HISTORY: 'private-text-v1',
};
const website = {
  USERS_S5_SITE_MODE: 'workspace-v1',
  USERS_S5_PUBLISH_MODE: 'self-publish-v1',
};
const recruiting = { USERS_RECRUITMENT_STAGES: '8,9,10,11,12,13' };
const sharing = {
  USERS_PDF_SHARE_RECIPIENT_MODE: 'verified-v1',
  USERS_PDF_SHARE_MODE: 'owner-v1',
  USERS_PDF_SHARE_ORIGIN: recipient,
};
function check(t, options, withBindings = false) {
  let calls = 0;
  const closed = () => {
    calls++;
    return new Response(null, { status: 503 });
  };
  const worker = runtime({
    bindings: { ...managed, ...options },
    outboundService: closed,
    serviceBindings:
      withBindings === 'catalog'
        ? {
            USERS_OWNER_FILE_CATALOG_RPC: closed,
            USERS_PRIVATE_ASSET_CONTENT: closed,
          }
        : withBindings
          ? {
              USERS_OWNER_PDF_SHARE: closed,
              USERS_VERIFIED_PDF_SHARE_READER: closed,
            }
          : {},
  });
  t.after(async () => {
    await worker.dispose();
    assert.equal(calls, 0);
  });
  return async (path, method = 'GET', origin = env.USERS_APP_ORIGIN) => {
    const r = await worker.dispatchFetch(origin + path, {
      method,
      redirect: 'manual',
    });
    await r.arrayBuffer();
    assert.match(r.headers.get('cache-control') ?? '', /no-store/, path);
    return r.status;
  };
}
for (const stages of [null, '8', '8,10,13', '8,9,10,11,12,13']) {
  test(
    'managed publishing admission remains present with ' +
      (stages ?? 'no recruitment stages'),
    async (t) => {
      const call = check(t, {
        ...website,
        ...(stages ? { USERS_RECRUITMENT_STAGES: stages } : {}),
      });
      const s = await call('/api/sites/publication/releases');
      assert.ok(
        [401, 403].includes(s),
        'signed website gate must remain present, got ' + s,
      );
      assert.equal(await call('/api/recruitment', 'POST'), stages ? 403 : 404);
      assert.equal(await call('/api/talent', 'POST'), 404);
    },
  );
}
for (const [label, extra] of [
  ['duplicate stages', { USERS_RECRUITMENT_STAGES: '8,8' }],
  ['unapproved binding', { USERS_UNREVIEWED: 'unsupported' }],
  ['retired owner trial', { USERS_S5_OWNER_PIN: 'a'.repeat(64) }],
  ['experimental talent', { USERS_S8_MODE: 'synthetic-only' }],
  ['invalid publication', { USERS_S5_PUBLISH_MODE: 'other' }],
  [
    'unapproved file mode',
    { USERS_OWNER_FILE_MANAGED_MODE: 'v41-native-r2-v1' },
  ],
  ['unapproved history', { USERS_J5_METADATA_MODE: 'managed-history-v1' }],
  ['recipient mix', sharing],
]) {
  test(
    'reject a mixed managed environment before credentials: ' + label,
    async (t) => {
      const call = check(t, { ...website, ...recruiting, ...extra });
      assert.equal(await call('/api/sites/publication/releases'), 404);
      assert.equal(await call('/api/recruitment', 'POST'), 404);
      assert.equal(await call('/dashboard/recruitment'), 404);
    },
  );
}
for (const [name, flags] of [
  ['website', website],
  ['recruiting', recruiting],
  ['combined', { ...website, ...recruiting }],
]) {
  test(
    'direct share paths remain closed under ' +
      name +
      ' with unexpected bindings',
    async (t) => {
      const call = check(t, { ...flags, ...sharing }, true);
      const results = [];
      for (const [path, method, base] of [
        ['/api/resume-shares', 'GET'],
        ['/api/resume-shares', 'POST'],
        ['/api/resume-shares/receipt', 'POST'],
        ['/dashboard/shares', 'GET'],
        ['/dashboard/shares', 'HEAD'],
        ['/share/resume', 'GET'],
        ['/share/resume/pdf', 'GET'],
        ['/share/resume', 'GET', recipient],
        ['/share/resume', 'HEAD', recipient],
        ['/share/resume/pdf', 'GET', recipient],
        ['/share/resume/pdf', 'POST', recipient],
      ])
        results.push(await call(path, method, base));
      assert.deepEqual(results, Array(results.length).fill(404));
    },
  );
}

test('a mixed S5 profile never falls back to legacy catalog bindings', async (t) => {
  const call = check(
    t,
    {
      ...website,
      USERS_OWNER_FILE_CATALOG_MODE: 'owner-read-v1',
      USERS_PRIVATE_ASSET_CONTENT_MODE: 'owner-version',
    },
    'catalog',
  );
  for (const path of [
    '/api/files',
    '/api/files/history/latest',
    '/dashboard/files',
    '/dashboard/shares',
  ])
    assert.equal(await call(path), 404, path);
});

for (const patch of [
  { USERS_S5_SITE_MODE: 'workspace-v1' },
  { ...website, USERS_S5_PUBLISH_MODE: 'confirmed-v1' },
])
  test(
    'recruitment does not upgrade an earlier publication profile: ' +
      (patch.USERS_S5_PUBLISH_MODE ?? 'base'),
    async (t) => {
      const call = check(t, { ...patch, ...recruiting });
      assert.equal(await call('/api/recruitment', 'POST'), 404);
      assert.equal(await call('/api/sites/publication/releases'), 404);
    },
  );
