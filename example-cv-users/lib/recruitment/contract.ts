import { validFilters, validOnly } from './search.ts';
import { validCompanyData } from './company.ts';
import {
  detailKeys,
  sourceMap,
  validDetails,
  validSources,
  validPublicLink,
  reviewDetails,
} from './disclosure.ts';
import { valid } from '../matching/model.ts';
import { uuid } from '../business/protocol.mjs';

// Only this protocol crosses the managed boundary. No synthetic tag, company
// role, user id, credential, free-form search expression or price is accepted.
export const commands = {
  modules: [0, ''],
  visibility: [8, ''],
  invitationPreference: [10, ''],
  self: [8, ''],
  source: [8, 'section'],
  website: [8, ''],
  consentLog: [8, ''],
  saveDraft: [8, 'revision spec details? sources?'],
  publishCard: [
    8,
    'revision show agree search contact consentVersion preview disclosure? website?',
  ],
  pause: [8, 'revision'],
  withdraw: [8, 'revision agree'],
  revokeContact: [8, 'revision'],
  organizations: [9, 'page?'],
  createOrg: [9, 'name profile?'],
  teamInbox: [9, ''],
  openWindow: [9, 'human'],
  closeWindow: [9, 'human'],
  inviteMember: [9, 'org id access human'],
  replyMember: [9, 'org id decision human'],
  leave: [9, 'org human'],
  editOrg: [9, 'org revision name profile?'],
  submitOrg: [9, 'org revision'],
  disableOrg: [9, 'org revision human'],
  reviewQueue: [9, ''],
  approve: [9, 'org revision human'],
  reject: [9, 'org revision human reason'],
  members: [9, 'org'],
  apply: [9, 'org'],
  admit: [9, 'org id revision human access'],
  decline: [9, 'org id revision human'],
  changeRole: [9, 'org id revision human access'],
  remove: [9, 'org id revision human'],
  browse: [9, 'org page spec? saved? filters? sort?'],
  inspect: [9, 'org id revision'],
  star: [9, 'org id revision'],
  unstar: [9, 'org id'],
  inbox: [10, 'page?'],
  badge: [10, ''],
  readAll: [10, ''],
  sent: [10, 'org page?'],
  preferences: [10, 'badge accepting revision'],
  block: [10, 'org'],
  unblock: [10, 'org'],
  read: [10, 'id'],
  propose: [10, 'org id revision human'],
  cancelIntent: [10, 'org id'],
  reply: [10, 'id decision'],
  compare: [11, 'spec'],
  jobs: [11, 'org'],
  saveJob: [11, 'org id? title revision spec'],
  match: [11, 'org job jobRevision page only? filters? sort? saved?'],
  taskAccess: [12, 'org revision'],
  tasks: [12, 'org'],
  taskDetail: [12, 'org task revision'],
  newTask: [12, 'org job jobRevision title jd'],
  editTask: [12, 'org task revision jd'],
  activate: [12, 'org task revision human'],
  stopTask: [12, 'org task revision'],
  resumeTask: [12, 'org task revision'],
  cancelTask: [12, 'org task revision human'],
  arm: [12, 'org task revision id version human'],
  execute: [12, 'org task revision id version ticket human'],
  usage: [13, 'org?'],
  report: [13, 'subject id? note?'],
  reports: [13, 'page?'],
  desk: [13, 'page?'],
  resolve: [13, 'id revision decision human response?'],
  holdSender: [13, 'id revision human reason'],
  holdOrg: [13, 'id revision human reason'],
  releaseHold: [13, 'id revision human reason'],
  receipt: [0, 'request'],
} as const;
export type Op = keyof typeof commands;
export const reads: readonly Op[] = [
  'modules',
  'visibility',
  'invitationPreference',
  'self',
  'source',
  'website',
  'consentLog',
  'organizations',
  'teamInbox',
  'members',
  'reviewQueue',
  'browse',
  'inspect',
  'inbox',
  'badge',
  'sent',
  'jobs',
  'match',
  'compare',
  'taskAccess',
  'tasks',
  'taskDetail',
  'usage',
  'reports',
  'desk',
  'receipt',
];
export type Cmd = { op: Op } & Record<string, unknown>;
export function permits(stages: readonly number[], op: Op) {
  if (['taskAccess', 'newTask', 'arm'].includes(op) && !stages.includes(13))
    return false;
  return businessStages(stages, op);
}

// Only an existing signed receipt can use this path. S13 authorizes a new
// charge, not recovery of an already recorded task or approval.
export function permitsReceipt(stages: readonly number[], op: Op) {
  if (op === 'newTask' || op === 'arm') return businessStages(stages, op);
  return permits(stages, op);
}

function businessStages(stages: readonly number[], op: Op) {
  const part = commands[op][0];
  if (part === 0) return stages.length > 0;
  if (!stages.includes(part)) return false;
  if (
    [
      'browse',
      'inspect',
      'star',
      'match',
      'compare',
      'propose',
      'arm',
      'execute',
    ].includes(op) &&
    !stages.includes(8)
  )
    return false;
  if (
    ['holdOrg', 'holdSender'].includes(op) &&
    !(stages.includes(9) && stages.includes(10))
  )
    return false;
  if (['arm', 'execute'].includes(op) && !stages.includes(10)) return false;
  if (
    part === 12 &&
    !['stopTask', 'cancelTask'].includes(op) &&
    !stages.includes(11)
  )
    return false;
  return (
    !(
      ['propose', 'sent', 'cancelIntent', 'match', 'jobs', 'saveJob'].includes(
        op,
      ) || part === 12
    ) || stages.includes(9)
  );
}
export function parseCommand(value: unknown): Cmd | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const c = value as Cmd;
  if (typeof c.op !== 'string' || !Object.hasOwn(commands, c.op)) return null;
  const fields = commands[c.op][1].split(' ').filter(Boolean);
  if (!reads.includes(c.op)) fields.push('request');
  if (fields.some((k) => !k.endsWith('?') && !Object.hasOwn(c, k))) return null;
  for (const [k, v] of Object.entries(c)) {
    if (k === 'op') continue;
    if (!fields.includes(k) && !fields.includes(k + '?')) return null;
    if (['org', 'id', 'job', 'task', 'request', 'ticket'].includes(k)) {
      if (!uuid(v)) return null;
    } else if (['page', 'revision', 'version', 'jobRevision'].includes(k)) {
      if (
        typeof v !== 'number' ||
        !Number.isSafeInteger(v) ||
        v < 0 ||
        v > (k === 'page' ? 1000 : 2147483646)
      )
        return null;
    } else if (['agree', 'human', 'search'].includes(k)) {
      if (v !== true) return null;
    } else if (['badge', 'contact', 'accepting', 'saved'].includes(k)) {
      if (typeof v !== 'boolean') return null;
    } else if (k === 'spec' || k === 'preview') {
      if (
        !valid(v) ||
        ((c.op === 'saveDraft' || k === 'preview') && v.skillMode !== undefined)
      )
        return null;
    } else if (k === 'filters') {
      if (!validFilters(v)) return null;
    } else if (k === 'only') {
      if (!validOnly(v)) return null;
    } else if (k === 'sort') {
      if (v !== 'newest' && v !== 'oldest') return null;
    } else if (k === 'profile') {
      if (!validCompanyData(v)) return null;
    } else if (k === 'details' || k === 'disclosure') {
      if (!validDetails(v)) return null;
    } else if (k === 'sources') {
      if (!validSources(v)) return null;
    } else if (k === 'website') {
      if (!validPublicLink(v)) return null;
    } else if (k === 'section') {
      if (typeof v !== 'string' || !Object.hasOwn(sourceMap, v)) return null;
    } else if (k === 'show') {
      if (
        !Array.isArray(v) ||
        v.length < 1 ||
        v.length > 5 + detailKeys.length + 1 ||
        new Set(v).size !== v.length ||
        !v.every((x) =>
          [
            'skills',
            'roles',
            'years',
            'type',
            'cities',
            'website',
            ...detailKeys,
          ].includes(x),
        )
      )
        return null;
    } else if (k === 'consentVersion') {
      if (v !== 1 && v !== 2) return null;
    } else if (k === 'access') {
      if (
        !['viewer', 'hr', 'admin'].includes(String(v)) ||
        typeof v !== 'string'
      )
        return null;
    } else if (k === 'decision') {
      if (
        typeof v !== 'string' ||
        !(
          c.op === 'reply'
            ? ['accepted', 'declined', 'ignored']
            : c.op === 'replyMember'
              ? ['joined', 'declined']
              : ['review', 'closed']
        ).includes(v)
      )
        return null;
    } else if (k === 'subject') {
      if (
        typeof v !== 'string' ||
        !['access', 'consent', 'contact', 'company'].includes(v)
      )
        return null;
    } else if (
      k === 'reason' &&
      ['holdSender', 'holdOrg', 'releaseHold'].includes(c.op)
    ) {
      if (
        typeof v !== 'string' ||
        !['safety', 'verification', 'consent'].includes(v)
      )
        return null;
    } else if (
      ['name', 'title', 'jd', 'reason', 'note', 'response'].includes(k)
    ) {
      if (
        typeof v !== 'string' ||
        !v.trim() ||
        v.length >
          ({
            name: 90,
            title: c.op === 'saveJob' ? 80 : 120,
            reason: 240,
            note: 300,
            response: 300,
            jd: 4000,
          }[k] ?? 0) ||
        /[@\p{Cf}]|https?:|(?:\d[ .+-]*){7}/iu.test(v.normalize('NFKC'))
      )
        return null;
    } else return null;
  }
  if (c.op === 'publishCard') {
    const show = c.show as string[];
    const extras = show.filter((k) => detailKeys.some((v) => v === k));
    if (show.includes('website') !== !!c.website) return null;
    if ((extras.length || c.website) && c.consentVersion !== 2) return null;
    const d = c.disclosure ?? {};
    if (
      !validDetails(d) ||
      extras.length !== Object.keys(d).length ||
      extras.some((k) => !Object.hasOwn(d, k)) ||
      reviewDetails(d, validPublicLink(c.website) ? c.website : undefined)
    )
      return null;
  }
  if (c.op === 'report' && c.id && c.subject !== 'contact') return null;
  return c;
}
