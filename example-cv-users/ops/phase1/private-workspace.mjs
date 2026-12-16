// Offline, one private workspace at one cut. No database, archive, signing or
// authentication operations. The independent evidence provider owns provenance.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {BusinessError, uuid} from '../../lib/business/protocol.mjs';
import {resumeTextSnapshot} from '../../lib/business/resume-text-service.ts';
import {textPayload, textPublicationCommand} from '../../lib/business/text-publication.mjs';
import {
  emptyTextContent, InvalidResumeText, isTextSection, textCommand, textCommandDigest,
  textSections, wireRecordScopes,
} from '../../lib/editor/resume-text.ts';

const version = 'phase1-private/v1';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = value => hash(JSON.stringify(value));
const id = value => uuid(value) && value !== '00000000-0000-0000-0000-000000000000';
const revision = n => Number.isSafeInteger(n) && n >= 0;
const intro = 'introduction';
const init = 'create_site';
const save = 'save_text_draft';
const sections = [intro, ...textSections];

class ObservationError extends Error {
  constructor(reason, status) { super(reason); this.status = status; }
}
function check(condition, reason) {
  if (!condition) throw new ObservationError(reason, 'MISMATCH');
}
function need(condition, reason) {
  if (!condition) throw new ObservationError(reason, 'UNKNOWN');
}
function rows(source, name) {
  need(Array.isArray(source?.[name]), 'MISSING_COLLECTION');
  return source[name];
}
function index(items, key) {
  const result = new Map();
  for (const item of items) {
    check(item && typeof item === 'object', 'INVALID_ROW');
    const k = key(item);
    check(!result.has(k), 'DUPLICATE_ROW');
    result.set(k, item);
  }
  return result;
}
function take(map, key) {
  need(map.has(key), 'MISSING_ROW');
  const item = map.get(key);
  map.delete(key);
  return item;
}

// Only normalize PostgreSQL integer columns in our private copy. Nested
// result documents, commands, hashes and timestamps retain their wire types.
function normalizeRevisions(input) {
  const columns = ['draft_revision','publication_revision','site_revision','section_revision',
    'previous_revision','basis_draft_revision','basis_revision','revision'];
  const normalize = row => {
    if (!row) return;
    for (const key of columns) {
      const value = row[key];
      if (typeof value !== 'string') continue;
      check(/^(0|[1-9][0-9]{0,15})$/.test(value) && revision(Number(value)), 'REVISION_ENCODING');
      row[key] = Number(value);
    }
  };
  for (const row of [input.site,input.site_publication,input.section_state]) normalize(row);
  for (const name of ['draft_revisions','operation_requests','text_publication_audit',
    'resume_text_revisions','resume_text_receipts']) rows(input,name).forEach(normalize);
}

function closure(observed) {
  need(observed && Object.hasOwn(observed, 'credentialWatermark'), 'MISSING_WATERMARK');
  const {credentialWatermark} = observed;
  // null explicitly reports no row. Retain microseconds without Number conversion.
  check(credentialWatermark === null || (typeof credentialWatermark === 'string' &&
    /^[1-9][0-9]*$/.test(credentialWatermark)), 'WATERMARK');
  need(typeof observed.watermarkEverActivated === 'boolean','MISSING_FENCE');
  const result = {credentialWatermark,watermarkEverActivated:observed.watermarkEverActivated};
  for (const name of ['scopeRows','activeGrants','loginRoles','backendConnections']) {
    need(Object.hasOwn(observed,name), 'MISSING_COUNT');
    check(observed[name] === 0 || observed[name] === '0', 'NOT_EMPTY');
    result[name] = 0;
  }
  for (const name of ['businessEnabled','proofVerifierReady','textEnabled','publicationEnabled','publicReadEnabled','outboxEnabled']) {
    need(Object.hasOwn(observed,name), 'MISSING_GATE');
    check(observed[name] === false, 'NOT_CLOSED');
    result[name] = false;
  }
  return result;
}

function unpublished(row) {
  need(row, 'MISSING_PUBLICATION');
  check(row.state === 'unpublished' && row.publication_revision === 0 && row.snapshot_id === null, 'PUBLICATION');
}
function introPayload(value) {
  const payload = textPayload(value);
  check(payload.entries.length === 1 && payload.entries[0].position === 0, 'INTRO_ENTRY');
  return payload;
}
function readHistory(input, ownerId, siteId) {
  const history = rows(input,'draft_revisions').slice().sort((a,b)=>a.site_revision-b.site_revision);
  const journal = index(rows(input,'operation_requests'), row => row.id);
  const audit = index(rows(input,'site_audit_events'), row => row.operation_id);
  const changes = index(rows(input,'text_publication_audit'), row => row.operation_id);
  const operations = [], revisions = [], events = [];
  need(history.length > 0, 'MISSING_INITIAL');
  for (const [i,row] of history.entries()) {
    check(row.site_id === siteId && row.actor_auth_user_id === ownerId && row.section_key === intro &&
      row.schema_version === 1 && row.site_revision === i && row.section_revision === i &&
      row.previous_revision === (i === 0 ? null : i-1), 'INTRO_REVISION');
    const content = introPayload(row.payload);
    const op = take(journal,row.operation_id);
    check(row.schema_version === op.result_schema_version,'RECEIPT_SCHEMA');
    const initial = i === 0;
    check(op.operation === (initial ? init : save), 'INTRO_SOURCE');
    if (initial) {
      // PostgreSQL jsonb::text is a different digest domain from JSON.stringify.
      need(typeof row.payload_text === 'string', 'MISSING_PG_TEXT');
      check(row.digest_encoding === 'pg-jsonb-text-v1' && hash(row.payload_text) === row.digest &&
        equal(JSON.parse(row.payload_text),content), 'INITIAL_DIGEST');
      check(equal(content.entries[0].translations,{zh:'请填写个人介绍。',en:'Add your introduction.'}),
        'PRIVATE_INITIAL_CONTENT');
      const event = take(audit,op.id);
      check(event.site_id === siteId && event.actor_auth_user_id === ownerId &&
        event.action === init && event.section === intro && event.result === 'succeeded','INITIAL_AUDIT');
    } else {
      check(row.digest_encoding === 'js-json-stringify-v1' && row.digest === digest(content) &&
        !equal(content,revisions[i-1].content), 'INTRO_CONTENT');
      const event = take(changes,op.id);
      check(event.action === save && event.site_id === siteId && event.actor_auth_user_id === ownerId &&
        event.actor_session_id === op.actor_session_id && event.draft_revision === i &&
        event.publication_revision === 0, 'INTRO_AUDIT');
    }
    revisions.push({content, digest:row.digest});
    events.push([op.id,op.operation,op.request_id,i]);
    operations.push(introOperation(op,siteId,ownerId,i,content,true));
  }
  // A confirmed no-op has a receipt but no new history or change audit.
  for (const op of journal.values()) {
    check(op.operation === save && revision(op.basis_draft_revision) &&
      op.basis_draft_revision < history.length, 'ORPHAN_OPERATION');
    const i = op.basis_draft_revision;
    operations.push(introOperation(op,siteId,ownerId,i,revisions[i].content,false));
  }
  check(!audit.size && !changes.size, 'ORPHAN_AUDIT');
  return {operations,revisions,events};
}

function introOperation(op,siteId,ownerId,number,content,changed) {
  const result = op.result;
  need(result && op.state === 'succeeded','UNCONFIRMED_OPERATION');
  // No-op saves have no revision row to validate the receipt envelope against.
  check(op.result_schema_version === 1,'RECEIPT_SCHEMA');
  check(id(op.id) && id(op.request_id) && id(op.actor_session_id) && op.site_id === siteId &&
    op.actor_auth_user_id === ownerId && result.schema_version === 1 &&
    result.request_id === op.request_id && result.site_id === siteId, 'INTRO_RECEIPT');
  unpublished(result.publication);
  let basisRevision = null;
  if (op.operation === init) {
    check(number === 0 && result.persisted === true && !Object.hasOwn(result,'draft_revision') &&
      op.payload_digest === hash('ecv.private_workspace.v1'), 'INIT_RECEIPT');
  } else {
    basisRevision = number-Number(changed);
    check(op.basis_draft_revision === basisRevision && result.draft_revision === number &&
      result.changed === changed && op.digest_encoding === 'js-json-stringify-v1', 'INTRO_BASIS');
    const command = textPublicationCommand(save,{schema_version:1,request_id:op.request_id,
      expected_draft_revision:basisRevision,payload:content});
    const canonical = JSON.stringify({operation:save,...command});
    check(op.canonical_request === canonical && op.payload_digest === hash(canonical), 'INTRO_DIGEST');
  }
  return {operation:op.operation,section:intro,requestId:op.request_id,state:op.state,
    basisRevision,revision:number,digest:op.payload_digest,actorSid:op.actor_session_id};
}

const key = (section,requestId) => JSON.stringify([section,requestId]);
async function readText(input,siteId,ownerId,operations) {
  const records = index(rows(input,'resume_text_record_ids'), row=>row.record_id);
  const used = new Set();
  const receipts = index(rows(input,'resume_text_receipts'), r=>key(r.section,r.request_id));
  const bySection = new Map(textSections.map(section=>[section,[]]));
  for (const row of rows(input,'resume_text_revisions')) {
    check(isTextSection(row.section) && row.site_id === siteId && row.actor_uid === ownerId, 'TEXT_OWNER');
    bySection.get(row.section).push(row);
  }
  const history = new Map();
  for (const [section,entries] of bySection) {
    const contents = [emptyTextContent(section)];
    for (const row of entries.sort((a,b)=>a.revision-b.revision)) {
      check(row.revision === contents.length && id(row.request_id), 'TEXT_REVISION');
      const receipt = take(receipts,key(section,row.request_id));
      check(receipt.actor_uid === ownerId && receipt.site_id === siteId && id(receipt.actor_sid) &&
        receipt.revision === row.revision && receipt.basis_revision === row.revision-1, 'TEXT_RECEIPT');
      const command = textCommand({siteId,section,requestId:row.request_id,
        expectedRevision:receipt.basis_revision,content:row.content});
      check(await textCommandDigest(command) === receipt.digest,'TEXT_DIGEST');
      for (const record of wireRecordScopes(section,command.content)) {
        const original = records.get(record.id);
        need(original,'MISSING_RECORD');
        check(original.site_id === siteId && original.section === section &&
          original.record_scope === record.scope,'RECORD_SCOPE');
        used.add(record.id);
      }
      contents.push(command.content);
      operations.push({section,operation:'save_resume_text',requestId:receipt.request_id,
        state:'saved',basisRevision:receipt.basis_revision,revision:row.revision,digest:receipt.digest,actorSid:receipt.actor_sid});
    }
    history.set(section,contents);
  }
  check(!receipts.size && used.size === records.size,'ORPHAN_TEXT');
  return history;
}

async function map(input,observed) {
  need(input?.site && observed, 'MISSING_CUT');
  normalizeRevisions(input);
  const {cutId,site} = input;
  const {id:siteId,owner_auth_user_id:ownerId} = site;
  check(input.kind === 'synthetic' && observed.kind === 'synthetic' && id(cutId) && id(siteId) &&
    id(ownerId) && observed.cutId === cutId && observed.siteId === siteId &&
    observed.ownerId === ownerId,'CUT_BINDING');
  const closed = closure(observed.closed);
  for (const name of ['site_domains','site_settings','owner_release_addresses'])
    check(rows(input,name).length === 0,'NOT_PRIVATE');
  const members = rows(input,'site_members');
  check(members.length === 1 && members[0].site_id === siteId && members[0].auth_user_id === ownerId &&
    members[0].role === 'owner' && members[0].state === 'active','MEMBER');
  const locales = rows(input,'site_locales');
  check(locales.length === 2 && locales.every(l=>l.site_id===siteId) &&
    equal(locales.map(l=>l.locale).sort(),['en','zh']),'LOCALES');
  unpublished(input.site_publication);
  check(input.site_publication.site_id === siteId, 'PUBLICATION_SITE');

  need(input.section_state,'MISSING_SECTION_STATE');
  check(input.section_state.site_id === siteId && input.section_state.section_key === intro &&
    input.section_state.revision === site.draft_revision,'SECTION_STATE');
  const {operations,revisions,events} = readHistory(input,ownerId,siteId);
  const texts = await readText(input,siteId,ownerId,operations);
  check(site.draft_revision === revisions.length-1, 'INTRO_HEAD');
  const heads = index(rows(observed,'heads'), row=>row.section);
  const sectionRows = sections.map(section=>{
    const head = take(heads,section);
    const values = section === intro ? revisions.map(r=>r.content) : texts.get(section);
    check(head.siteId === siteId,'HEAD_SITE');
    const content = section === intro ? introPayload(head.content) : resumeTextSnapshot(head,siteId,section).content;
    check(head.revision === values.length-1 && equal(content,values.at(-1)), 'READBACK');
    return {section,revision:head.revision,contentDigest:digest(content)};
  });
  check(!heads.size,'EXTRA_HEAD');

  // The observer must supply an independent inventory, including unchanged writes.
  const expected = index(rows(observed,'operations'),r=>key(r.section,r.requestId));
  const order = op => key(op.section,op.requestId);
  operations.sort((a,b)=>order(a)<order(b)?-1:order(a)>order(b)?1:0);
  const matched = operations.map(({actorSid,...op})=>{
    const row = take(expected,key(op.section,op.requestId));
    need(row.state && row.state !== 'unknown' && row.state !== 'UNKNOWN','UNCONFIRMED_OPERATION');
    check(row.actorSid === actorSid && row.state === op.state && row.operation === op.operation &&
      row.digest === op.digest && row.revision === op.revision && row.basisRevision === op.basisRevision, 'JOURNAL');
    return op;
  });
  need(!expected.size,'MISSING_OPERATION');
  return {version,cutId,siteId,ownerId,status:'SYNTHETIC_MATCH_CLOSED',executable:false,
    domainCount:0,addressCount:0,settingsCount:0,publication:{state:'unpublished',revision:0,snapshotId:null},
    closed,operations:matched,sections:sectionRows,
    revisionDigest:digest([revisions.map(r=>r.digest),[...texts].map(([name,values])=>[name,values.map(digest)])]),
    auditDigest:digest([siteId,ownerId,events,operations])};
}

export async function mapPrivateWorkspace(input,observed) {
  try {
    // Digest verification is asynchronous. Keep a stable view for the whole cut.
    return await map(structuredClone(input),structuredClone(observed));
  } catch (error) {
    if (error instanceof ObservationError) return {version,status:error.status,reason:error.message,executable:false};
    if (error instanceof BusinessError || error instanceof InvalidResumeText ||
        error instanceof SyntaxError || error instanceof TypeError || error.name === 'DataCloneError')
      return {version,status:'MISMATCH',reason:'INVALID_DATA',executable:false};
    throw error;
  }
}
