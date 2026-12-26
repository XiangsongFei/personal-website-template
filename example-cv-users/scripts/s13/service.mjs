import { agentApp } from '../s12/service.mjs';
import { platform, sql } from './store.mjs';
import { exact, uuid, deny } from '../../lib/business/protocol.mjs';
const read = ['identity', 'desk', 'summary', 'cases'];
const customer = [
  'order',
  'pay',
  'refund',
  'void',
  'end',
  'resume',
  'downgrade',
  'summary',
];
const shapes = {
  identity: [],
  summary: [],
  desk: [],
  cases: [],
  practice: [],
  report: ['subject', 'details'],
  resolve: ['id', 'revision', 'state', 'response', 'human'],
  freeze: ['tag', 'human'],
  restore: ['tag', 'human'],
  disableOrg: ['id', 'revision', 'human'],
  configure: [
    'plan',
    'revision',
    'price',
    'allowance',
    'slots',
    'unitPoints',
    'human',
  ],
  order: ['plan', 'planRevision', 'human'],
  pay: ['id', 'human'],
  void: ['id', 'human'],
  refund: ['id', 'human'],
  end: ['id', 'human'],
  resume: ['id', 'human'],
  downgrade: ['id', 'human'],
};
const invalid = () => deny('invalid', 400);
export async function dispatch(db, actor, cmd) {
  const { action, payload: p } = exact(cmd, ['action', 'payload']);
  if (
    action !== 'platform' ||
    typeof p?.op !== 'string' ||
    !Object.hasOwn(shapes, p.op)
  )
    invalid();
  const decision = [
    'resolve',
    'freeze',
    'restore',
    'disableOrg',
    'configure',
  ].includes(p.op);
  if (decision && !['SAFETY', 'CASE', 'CONFIG', 'ACCESS'].includes(p.category))
    invalid();
  exact(p, [
    ...(decision ? ['category'] : []),
    'op',
    ...shapes[p.op],
    ...(customer.includes(p.op) && 'org' in p ? ['org'] : []),
    ...(read.includes(p.op) ? [] : ['request']),
  ]);
  for (const k of ['id', 'org', 'request'])
    if (k in p && !uuid(p[k])) invalid();
  for (const k of ['details', 'response'])
    if (
      k in p &&
      (typeof p[k] !== 'string' ||
        !p[k].trim() ||
        p[k].length > 500 ||
        /[@\p{Cf}]|https?:|(?:\d[ .+-]*){7}/iu.test(p[k].normalize('NFKC')))
    )
      invalid();
  for (const [k, max] of [
    ['revision', 2147483646],
    ['planRevision', 2147483646],
    ['price', 100000],
    ['slots', 25],
    ['allowance', 1000],
    ['unitPoints', 100],
  ])
    if (
      k in p &&
      (!Number.isInteger(p[k]) || p[k] < (k === 'price' ? 0 : 1) || p[k] > max)
    )
      invalid();
  if ('plan' in p && !['free', 'pro', 'enterprise'].includes(p.plan)) invalid();
  if (p.op === 'configure' && (p.plan === 'free') !== (p.price === 0))
    invalid();
  if ('human' in p && p.human !== true) invalid();
  if (
    'subject' in p &&
    !['CONTACT', 'COMPANY', 'ACCESS', 'BILLING', 'OTHER'].includes(p.subject)
  )
    invalid();
  if ('state' in p && !['REVIEW', 'RESOLVED', 'DISMISSED'].includes(p.state))
    invalid();
  if (
    'tag' in p &&
    (typeof p.tag !== 'string' || (!uuid(p.tag) && !/^[A-Z]$/.test(p.tag)))
  )
    invalid();
  try {
    return await platform(db, actor, p);
  } catch (e) {
    if (e.code === 'P0013') deny('quota', 429);
    if (['PT409', '23505', '55P03'].includes(e.code)) deny('conflict', 409);
    throw e;
  }
}
export const platformApp = (
  port,
  count = 30,
  closeMatching = false,
  closeInbox = false,
) =>
  agentApp(port, count, {
    closeMatching,
    closeInbox,
    dispatch,
    async prepare(db) {
      for (const file of ['01-plans', '02-service', '03-operations'])
        await db.sql(sql(file));
      await db.sql(
        "UPDATE platform.runtime SET enabled=true,operator_id=(SELECT uid FROM hr.people WHERE tag='O')",
      );
    },
  });
