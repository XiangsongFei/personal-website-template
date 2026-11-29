import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {introductionPath, introductionText, parseSaveReceipt, prepareIntroduction, workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {resumeTextPath, textCommand, textCommandDigest} from '../../lib/editor/resume-text.ts';
import {compareHistory, historyPath} from '../../lib/history/model.ts';
import {openS49Browser} from '../s49/browser.mjs';
import {localSocketClosed} from '../s49/native-services.mjs';

const projectPath = resumeTextPath + '/projects';
const historyRequest = (view, filters = {}) => historyPath + '/' + view + '?' + new URLSearchParams(filters);
const ids = result => result.value.items.map(item => item.id);
const diagnostic = result => [result.status, result.value.code];
export const acceptedIntroductionZh = '甲站真实双语介绍';
const zh = acceptedIntroductionZh;
const en = 'Alice persisted bilingual introduction';

function project(position, zhTitle, enTitle) {
  return {id:randomUUID(), position, translations:{zh:{title:zhTitle,description:'项目说明'},en:{title:enTitle,description:'Project details'}},
    methods:{zh:[],en:[]}};
}

export function projectHistoryFixture() {
  const firstProject = project(0,'第一个项目','First project');
  const secondProject = project(1,'稳定的项目','Stable project');
  const addedProject = project(2,'新增的项目','Added project');
  firstProject.methods.en=[{id:randomUUID(),position:0,value:'Initial method'}];
  secondProject.methods.zh=[{id:randomUUID(),position:0,value:'保持项目方法'}];
  const renamed = {...firstProject,position:1,methods:{
    ...firstProject.methods,en:[{...firstProject.methods.en[0],value:'Revised method'}],
  },translations:{
    zh:{title:'改名的项目',description:'新的项目说明'},en:{title:'Renamed project',description:'New project details'},
  }};
  const projectRows = [
    [firstProject,secondProject],
    [{...secondProject,position:0},renamed,addedProject],
    [{...renamed,position:0},{...addedProject,position:1}],
  ];
  return {firstProject,secondProject,addedProject,projectRows};
}

export function verifyProjectHistory(details, expected, {firstProject,secondProject,addedProject,projectRows}) {
  const [one,two,three] = details;
  for(const [index,detail] of details.entries()){
    const {version,content} = detail;
    assert.equal(version.number,index+1);
    assert.equal(Date.parse(version.at),Date.parse(expected[index].at));
    const records = content.groups.find(group=>group.key==='records');
    assert.ok(records,'PROJECT_HISTORY_RECORDS_MISSING');
    const expectedRecords=projectRows[index];
    assert.deepEqual(records.items.map(record=>record.id),expectedRecords.map(record=>record.id));
    for(const [position,record] of expectedRecords.entries()) for(const locale of ['zh','en']){
      const group=content.groups.find(group=>group.key==='methods:'+record.id+':'+locale);
      assert.ok(group,'PROJECT_HISTORY_METHODS_MISSING');
      assert.deepEqual(group.items.map(({id,fields})=>[id,fields]),
        record.methods[locale].map(({id,value})=>[id,[{key:'method',locale,value}]]));
      assert.deepEqual(Object.fromEntries(records.items[position].fields.filter(field=>field.locale===locale)
        .map(({key,value})=>[key,value])),record.translations[locale]);
    }
  }
  assert.deepEqual(one.current,three.content);
  const changed = compareHistory(one.content,two.content);
  for(const locale of ['zh','en']) for(const field of ['title','description'])
    assert.ok(changed.some(c=>c.item===firstProject.id&&c.kind==='changed'&&c.locale===locale&&c.field===field));
  assert.ok(changed.some(c=>c.item===firstProject.id&&c.kind==='moved'));
  assert.ok(changed.some(c=>c.item===firstProject.methods.en[0].id&&c.kind==='changed'&&
    c.locale==='en'&&c.field==='method'&&c.before==='Initial method'&&c.after==='Revised method'));
  assert.ok(changed.some(c=>c.item===addedProject.id&&c.kind==='added'));
  assert.ok(!changed.some(c=>c.item===secondProject.id&&c.kind==='changed'));
  assert.ok(compareHistory(two.content,three.content).some(c=>c.item===secondProject.id&&c.kind==='removed'));
  assert.deepEqual(compareHistory(three.content,three.current),[]);
}

export function fixtureFiles(sql, owner, projectId) {
  const fixtures = [
    {slot:'avatar', name:'alice-before.png', kind:'avatar', at:'2026-11-27T23:59:58Z'},
    {slot:'project:'+projectId, name:'alice-project.png', kind:'image', at:'2026-11-27T23:59:59Z'},
    {slot:'pdf-zh', name:'alice-zh.pdf', kind:'pdf-zh', at:'2026-11-27T23:59:59Z'},
    {slot:'pdf-en', name:'alice-en.pdf', kind:'pdf-en', at:'2026-11-28T00:00:00Z'},
    {slot:'avatar', name:'alice-after.png', kind:'avatar', at:'2026-11-28T00:00:01Z'},
    {slot:'avatar', at:'2026-11-28T00:00:02Z'},
  ].map(fixture => ({...fixture, request:randomUUID(), ...(fixture.name ? {
    asset:randomUUID(), version:randomUUID(), native:randomUUID(), upload:randomUUID(),
  } : {})}));
  const {site,uid,sid,grant} = owner;
  const digest = '0'.repeat(64);
  const commands = fixtures.map((fixture, index) => {
    const {asset,version,native,request,upload,slot,name,kind,at} = fixture;
    const revision = index + 1;
    const metadata = !asset ? '' : `
      INSERT INTO site_private.s49_files(site_id,asset_id,object_version,kind,display_name,byte_size,sha256)
        VALUES ('${site}','${asset}','${version}','${kind}','${name}',1,'${digest}');
      INSERT INTO site_private.s49_file_operations(site_id,request_id,actor_uid,actor_sid,grant_id,kind,asset_id,fingerprint)
        VALUES ('${site}','${upload}','${uid}','${sid}','${grant}','upload','${asset}','${digest}');
      INSERT INTO site_private.s49_ready_files(site_id,asset_id,object_version,native_version,verifier_sha256,upload_request_id)
        VALUES ('${site}','${asset}','${version}','${native}','${digest}','${upload}');`;
    return metadata + `
      INSERT INTO site_private.s49_file_operations(site_id,request_id,actor_uid,actor_sid,grant_id,kind,fingerprint)
        VALUES ('${site}','${request}','${uid}','${sid}','${grant}','reference','${digest}');
      INSERT INTO site_private.s49_file_revisions(site_id,revision,request_id,slot,asset_id,changed_at)
        VALUES ('${site}',${revision},'${request}','${slot}',${asset ? "'"+asset+"'" : 'NULL'},'${at}');
      INSERT INTO site_private.s49_file_audit(site_id,request_id,revision,occurred_at)
        VALUES ('${site}','${request}',${revision},'${at}');`;
  });
  sql('BEGIN;\n' + commands.join('\n') + '\nCOMMIT;');
  return fixtures;
}

const persistState = `SELECT jsonb_build_object(
  'introduction',(SELECT count(*) FROM site_private.text_publication_audit WHERE action='save_text_draft'),
  'projectHistory',(SELECT count(*) FROM site_private.resume_text_revisions WHERE section='projects'),
  'projectReceipts',(SELECT count(*) FROM site_private.resume_text_receipts WHERE section='projects'),
  'drafts',(SELECT count(*) FROM site_data.draft_revisions),
  'fileHistory',(SELECT count(*) FROM site_private.s49_file_revisions),
  'fileMetadata',(SELECT count(*) FROM site_private.s49_files),
  'fileReceipts',(SELECT count(*) FROM site_private.s49_file_receipts),
  'publication',(SELECT count(*) FROM site_data.site_publications WHERE state<>'unpublished'),
  'outbox',(SELECT count(*) FROM site_private.publication_outbox));`;

export async function runHistory(ctx) {
  const {a,b,origin,mf,sql,obs,rest,take,mark,phase,witness,stageDir,availablePort,stop,start,
    freeze,checkDenial,remaining=false,runBrowserChecks} = ctx;

  async function send(owner, path, {body, scope = owner?.scope, write = false} = {}) {
    take('textHTTP', ...(write ? ['workerSaves','allSaveEntrances'] : []));
    const result = await mf.dispatchFetch(origin + path, {
      method:body ? 'POST' : 'GET', redirect:'manual',
      headers:{
        ...(owner ? {Cookie:owner.cookie,[workspaceScopeHeader]:scope} : {}),
        ...(body ? {Origin:origin,'Content-Type':'application/json'} : {}),
      },
      ...(body ? {body:JSON.stringify(body)} : {}),
    });
    assert.equal(result.headers.get('cache-control'),'private, no-store',path);
    assert.equal(result.headers.get('cloudflare-cdn-cache-control'),'no-store',path);
    assert.equal(result.headers.getSetCookie().length,0,path);
    if(result.ok && path.startsWith(historyPath)) assert.equal(result.headers.get(workspaceScopeHeader),scope);
    const bodyText=await result.text();
    return {status:result.status,value:bodyText?JSON.parse(bodyText):{}};
  }

  async function read(owner, view, filters) {
    const result = await send(owner,historyRequest(view,filters));
    assert.equal(result.status,200,view+' '+JSON.stringify(diagnostic(result)));
    return result;
  }

  function readOriginal(owner, {requestId,digest,basis,section}) {
    return send(owner,resumeTextPath + (section==='introduction' ? '/introduction-receipt' : '/operation'), {
      body:{siteId:owner.site,section,requestId,digest,expectedRevision:basis},
    });
  }

  function independentlyCommitted(owner,{requestId,digest,basis,section}) {
    return obs(section==='introduction' ? `SELECT to_json(EXISTS(SELECT FROM site_private.operation_requests
      WHERE site_id='${owner.site}' AND request_id='${requestId}' AND payload_digest='${digest}' AND basis_draft_revision=${basis}
      AND actor_auth_user_id='${owner.uid}' AND actor_session_id='${owner.sid}' AND operation='save_text_draft' AND state='succeeded'));`
      : `SELECT to_json(EXISTS(SELECT FROM site_private.resume_text_receipts
      WHERE site_id='${owner.site}' AND section='projects' AND request_id='${requestId}' AND digest='${digest}'
      AND actor_uid='${owner.uid}' AND actor_sid='${owner.sid}' AND basis_revision=${basis}));`);
  }

  async function save(owner, section, body, expected = 200, introAttempt) {
    const intro = section === 'introduction';
    const requestId = intro ? body.command.request_id : body.requestId;
    const basis = intro ? body.command.expected_draft_revision : body.expectedRevision;
    const digest = intro ? await introAttempt.digest : await textCommandDigest(body);
    const original = {requestId,basis,digest,section,actor:owner.name};
    witness.saves.push({...original,state:'pending'});
    let result, revision;
    try {
      result = await send(owner,intro ? introductionPath : resumeTextPath+'/save',{body,write:true});
      if(result.status===200){
        revision = intro ? (await parseSaveReceipt(result.value,introAttempt))?.revision : result.value.snapshot?.revision;
        assert.equal(result.value.requestId,requestId);
        assert.equal(result.value.digest,digest);
        assert.equal(result.value.state,'saved');
        assert.ok(Number.isSafeInteger(revision));
      } else if(result.status >= 500) throw Error('SAVE_REPLY_UNCERTAIN');
    } catch(error) {
      freeze();
      phase('history-reconciliation');
      let lookup,committed;
      try { lookup=await readOriginal(owner,original); } catch { /* PostgreSQL still supplies an independent observation. */ }
      try { committed=independentlyCommitted(owner,original); } catch { /* An unobserved write stays UNKNOWN. */ }
      witness.saves.push({...original,state:lookup?.value.state==='saved'&&committed?'reconciled':'UNKNOWN',
        observedStatus:result?.status,originalStatus:lookup?.status,independentlyCommitted:committed,error:error.name});
      throw Error('UNEXPECTED_SAVE_REPLY_STOPPED',{cause:error});
    }
    witness.saves.push({...original,state:result.status===200?'confirmed':'rejected',status:result.status,revision});
    assert.equal(result.status,expected,JSON.stringify(diagnostic(result)));
    if(expected===409) assert.equal(result.value.code,'REQUEST_CONFLICT');
    return {result,original,revision};
  }

  function qualify(owner) {
    take('historyGrants');
    sql(`INSERT INTO site_private.s410_history_grants(site_id,owner_uid,owner_sid,business_grant_id,opened_at,expires_at)
      SELECT '${owner.site}','${owner.uid}','${owner.sid}','${owner.grant}',clock_timestamp(),clock_timestamp()+interval '22 minutes';`);
  }

  async function withExpiredHistory(owner, check) {
    const validity = obs(`SELECT jsonb_build_object('openedAt',opened_at,'expiresAt',expires_at)
      FROM site_private.s410_history_grants WHERE owner_sid='${owner.sid}';`);
    sql(`UPDATE site_private.s410_history_grants SET opened_at=clock_timestamp()-interval '1 minute',
      expires_at=clock_timestamp()-interval '1 second' WHERE owner_sid='${owner.sid}';`);
    try {return await check();}
    finally {
      sql(`UPDATE site_private.s410_history_grants SET opened_at='${validity.openedAt}',expires_at='${validity.expiresAt}'
        WHERE owner_sid='${owner.sid}';`);
    }
  }

  phase('S4.10-real-saves-and-audit');
  const initial = await send(a,introductionPath);
  assert.equal(initial.status,200);
  assert.equal(initial.value.revision,0);
  const intro = prepareIntroduction(initial.value,{zh,en},randomUUID());
  const first = await save(a,'introduction',intro.body,200,intro);
  assert.equal(first.revision,1);
  assert.deepEqual(introductionText(first.result.value.draft),{zh,en});
  const closed = await send(a,historyRequest('activity'));
  assert.equal(closed.status,503);
  sql('UPDATE site_private.s410_history_runtime SET read_enabled=true;');
  const noQualification = await send(a,historyRequest('activity'));
  assert.equal(noQualification.status,403);
  qualify(a);
  qualify(b);
  mark('text succeeds while history is closed; separate qualification is mandatory',{closed:closed.status,noQualification:noQualification.status});

  const bobInitial = await send(b,introductionPath);
  assert.equal(bobInitial.status,200);
  const bobIntro = prepareIntroduction(bobInitial.value,{zh:'乙站独立真实介绍',en:'Bob only persisted introduction'},randomUUID());
  assert.equal((await save(b,'introduction',bobIntro.body,200,bobIntro)).revision,1);
  assert.equal(independentlyCommitted(a,first.original),true);
  if(!remaining){
    const duplicate = await save(a,'introduction',intro.body,200,intro);
    assert.deepEqual(duplicate.result,first.result);
    const noop = prepareIntroduction(first.result.value.draft,{zh,en},randomUUID());
    const unchanged = await save(a,'introduction',noop.body,200,noop);
    assert.equal(unchanged.revision,1);
    assert.equal(unchanged.result.value.changed,false);
    assert.equal((await readOriginal(a,first.original)).value.requestId,first.original.requestId);
    assert.equal(independentlyCommitted(a,unchanged.original),true);
  }

  const {firstProject,secondProject,addedProject,projectRows} = projectHistoryFixture();
  const projectReceipts = [];
  const command = (revision,entries) => textCommand({siteId:a.site,section:'projects',requestId:randomUUID(),
    expectedRevision:revision,content:{entries}});
  for(const [index,entries] of projectRows.entries()){
    const persisted = await save(a,'projects',command(index,entries));
    assert.equal(persisted.revision,index+1);
    assert.equal(independentlyCommitted(a,persisted.original),true);
    // Every commit is checked independently. One project HTTP replay proves
    // the route while two original-key requests remain reserved for UNKNOWN.
    if(index===2){
      const replied = await readOriginal(a,persisted.original);
      assert.deepEqual(diagnostic(replied),[200,undefined]);
      assert.deepEqual(replied,persisted.result);
    }
    projectReceipts.push(persisted.original.requestId);
  }
  const beforeCas = obs(persistState);
  if(!remaining){
    await save(a,'projects',command(1,[firstProject]),409);
    assert.deepEqual(obs(persistState),beforeCas);
  }
  assert.deepEqual([beforeCas.introduction,beforeCas.projectHistory,beforeCas.projectReceipts],[2,3,3]);
  const exactRevisions = obs(`SELECT jsonb_agg(jsonb_build_object('number',revision,'request',request_id,'at',occurred_at,'content',content)
    ORDER BY revision) FROM site_private.resume_text_revisions WHERE site_id='${a.site}' AND section='projects';`);
  assert.deepEqual(exactRevisions.map(x=>x.content.entries),projectRows);
  assert.deepEqual(exactRevisions.map(x=>x.request),projectReceipts);
  mark(remaining?'five fresh real fixtures and independent original-key receipts':
    'real bilingual saves, immutable project revisions and original-key receipts; replay, no-op and CAS verified',
    {revisionCounts:beforeCas,projectRevisions:exactRevisions.map(({number,request,at})=>({number,request,at}))});

  phase('S4.10-metadata-fixture-and-queries');
  const fixtures = fixtureFiles(sql,a,firstProject.id);
  const persisted = obs(persistState);
  assert.deepEqual([persisted.fileHistory,persisted.fileMetadata,persisted.fileReceipts,persisted.publication,persisted.outbox],[6,5,0,0,0]);
  const refs = obs(`SELECT jsonb_agg(jsonb_build_object('slot',r.slot,'version',f.object_version,'name',f.display_name,'at',a.occurred_at)
    ORDER BY r.revision) FROM site_private.s49_file_revisions r JOIN site_private.s49_file_audit a USING(site_id,revision,request_id)
    LEFT JOIN site_private.s49_files f USING(site_id,asset_id) WHERE r.site_id='${a.site}';`);
  assert.deepEqual(refs.map(({slot,version,name})=>[slot,version,name]),fixtures.map(f=>[f.slot,f.version??null,f.name??null]));
  const earlier = await read(a,'version/files:4');
  const replaced = await read(a,'version/files:5');
  const removed = await read(a,'version/files:6');
  assert.equal(earlier.value.content.files.find(x=>x.slot==='avatar').version,fixtures[0].version);
  assert.equal(replaced.value.content.files.find(x=>x.slot==='avatar').version,fixtures[4].version);
  assert.deepEqual(removed.value.content.files.map(f=>f.slot),['pdf-en','pdf-zh','project:'+firstProject.id]);
  assert.equal(earlier.value.content.files.length,4);
  assert.deepEqual(earlier.value.current,removed.value.content);
  const metadata = JSON.stringify(earlier.value);
  for(const fixture of fixtures.filter(f=>f.asset)) for(const privateValue of [fixture.asset,fixture.native,fixture.upload])
    assert.ok(!metadata.includes(privateValue));
  const fileChanges=compareHistory(earlier.value.content,replaced.value.content);
  assert.deepEqual(fileChanges,[{kind:'file',field:'avatar',before:fixtures[0].name+' · '+fixtures[0].version,
    after:fixtures[4].name+' · '+fixtures[4].version}]);
  assert.deepEqual(compareHistory(replaced.value.content,removed.value.content),
    [{kind:'file',field:'avatar',before:fixtures[4].name+' · '+fixtures[4].version,after:undefined}]);
  mark('historical avatar difference and removal preserve project and both PDFs from PostgreSQL metadata fixtures',
    {metadataFixtures:true,storageObjects:0,fileBytesRead:0,referenceHistory:refs});

  const activity = await read(a,'activity');
  assert.deepEqual(ids(activity),['projects:3','projects:2','projects:1','introduction:1','files:6','files:5']);
  assert.ok(activity.value.next);
  const page2 = await read(a,'activity',{cursor:activity.value.next});
  assert.deepEqual(ids(page2),['files:4','files:3','files:2','files:1']);
  assert.equal(page2.value.next,null);
  assert.equal(page2.value.items[1].at,page2.value.items[2].at);
  if(!remaining){
    assert.deepEqual(ids(await read(a,'activity',{section:'files',action:'assign',search:'文件引用',from:'2026-11-27',through:'2026-11-27'})),
      ['files:3','files:2','files:1']);
    assert.deepEqual(ids(await read(a,'activity',{section:'files',from:'2026-11-28',through:'2026-11-28'})),['files:6','files:5','files:4']);
    assert.deepEqual(ids(await read(a,'activity',{search:'项目经历',action:'save'})),['projects:3','projects:2','projects:1']);
    assert.deepEqual((await read(a,'activity',{search:'nothing matches'})).value,{items:[],next:null});
    for(const filters of [{page:'-1'},{limit:'9999'},{cursor:'invalid'},{cursor:activity.value.next,section:'files'},
      {from:'2026-11-28',through:'2026-11-27'},{search:'x'.repeat(81)}]){
      assert.equal((await send(a,historyRequest('activity',filters))).status,400);
    }
    mark('stable tied UTC timestamps, ordering, two cursor pages, combined filters, empty and malformed inputs',
      {pages:[ids(activity),ids(page2)],tiedAt:page2.value.items[1].at,databaseSnapshotClaim:false});
  }
  assert.deepEqual(ids(await read(b,'activity')),['introduction:1']);
  assert.deepEqual((await read(b,'activity',{section:'projects',search:'项目经历'})).value,{items:[],next:null});

  const versions = await read(a,'versions',{section:'projects'});
  assert.deepEqual(ids(versions),['projects:3','projects:2','projects:1']);
  const one = await read(a,'version/projects:1');
  const two = await read(a,'version/projects:2');
  const three = await read(a,'version/projects:3');
  verifyProjectHistory([one.value,two.value,three.value],exactRevisions,{firstProject,secondProject,addedProject,projectRows});
  mark('historical-to-historical and current differences identify bilingual fields by stable project UUID',
    {projectIds:projectRows.map(entries=>entries.map(row=>row.id))});

  phase('S4.10-authorization');
  // An unexpected allow in this phase must prevent consumption of a backup run.
  witness.securityStop = true;
  const own = await read(b,'version/introduction:1');
  assert.equal(own.value.content.groups[0].items[0].fields.find(f=>f.locale==='en').value,'Bob only persisted introduction');
  assert.ok(!JSON.stringify(own.value).includes(en));
  assert.equal((await send(undefined,historyRequest('activity'))).status,401);
  assert.deepEqual(diagnostic(await send(b,historyRequest('activity'),{scope:a.scope})),[409,'WORKSPACE_CHANGED']);
  for(const version of ['projects:3','files:6']){
    const rejected = await send(b,historyRequest('version/'+version));
    assert.equal(rejected.status,403);
    assert.ok(!JSON.stringify(rejected.value).includes('alice'));
  }
  for(const role of ['anon','authenticated','authenticator','service_role'])
    checkDenial('supabase_admin',`SET SESSION AUTHORIZATION ${role}; SELECT site_api.s410_read_history('activity','{}');`);
  for(const relation of ['site_private.resume_text_revisions','site_private.s49_file_revisions','site_private.s410_history_grants','site_data.draft_revisions']){
    checkDenial('supabase_admin',`SET SESSION AUTHORIZATION authenticated; SELECT 1 FROM ${relation} LIMIT 1;`);
    assert.equal(obs(`SELECT to_json(NOT (
      has_table_privilege('authenticated','${relation}','INSERT') OR has_table_privilege('authenticated','${relation}','UPDATE')
      OR has_table_privilege('authenticated','${relation}','DELETE')));`),true);
  }
  if(remaining){
    checkDenial('supabase_admin','SET SESSION AUTHORIZATION authenticated; UPDATE site_private.resume_text_revisions SET revision=revision WHERE false;',{readOnly:false});
    checkDenial('supabase_admin','SET SESSION AUTHORIZATION authenticated; DELETE FROM site_private.s49_file_revisions WHERE false;',{readOnly:false});
  }
  mark('anonymous, wrong workspace, other-site activity, revision and file reference and direct database roles denied',
    {directRoleSqlstate:'42501',cacheControl:'private, no-store'});

  let expiredHistory;
  await withExpiredHistory(b,async()=>{
    expiredHistory = await rest('s410_read_history',{view_key:'activity',args:{}},b.token);
    assert.deepEqual(diagnostic(expiredHistory),[403,'42501']);
    assert.equal((await send(b,historyRequest('activity'))).status,403);
    assert.equal((await send(b,introductionPath)).status,200);
  });
  await read(b,'activity');

  const sessionDeadline = obs(`SELECT to_json(not_after) FROM auth.sessions WHERE id='${b.sid}';`);
  sql(`UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 minute' WHERE id='${b.sid}';`);
  const expiredSession = await rest('s410_read_history',{view_key:'activity',args:{}},b.token);
  assert.deepEqual(diagnostic(expiredSession),[403,'42501']);
  const ownerExpired = await send(b,historyRequest('activity'));
  assert.ok([401,403].includes(ownerExpired.status));
  assert.deepEqual(obs(`SELECT jsonb_build_object(
    'sessionExpired',s.not_after<=clock_timestamp(),'parentLive',g.revoked_at IS NULL AND g.expires_at>clock_timestamp(),
    'historyLive',h.revoked_at IS NULL AND h.expires_at>clock_timestamp())
    FROM auth.sessions s JOIN site_private.business_session_grants g ON s.id=g.auth_session_id
    JOIN site_private.s410_history_grants h ON h.business_grant_id=g.id WHERE s.id='${b.sid}';`),
    {sessionExpired:true,parentLive:true,historyLive:true});
  sql(`UPDATE auth.sessions SET not_after='${sessionDeadline}' WHERE id='${b.sid}';`);
  await read(b,'activity');
  assert.deepEqual(obs(persistState),persisted);
  mark('history entitlement expiry and GoTrue expiry independently denied for the same signed credentials',
    {nativeHistoryExpiry:diagnostic(expiredHistory),nativeSessionExpiry:diagnostic(expiredSession),
      ownerSessionExpiry:ownerExpired.status,unauthorizedBusinessSideEffects:0});

  witness.securityStop = false;
  phase('S4.10-browser');
  if(runBrowserChecks)await runBrowserChecks({a,b,withExpiredHistory});
  else await performBrowsers();
  async function performBrowsers() {
    const evidence = join(stageDir,'screenshots');
    mkdirSync(evidence,{mode:0o700});
    const port = await availablePort();
    const safariDriver = 'http://127.0.0.1:'+port;
    const safari = start('/usr/bin/safaridriver',['-p',String(port)],{});
    const browserFailures = [];
    try {
      let listening = false;
      for(let attempt=0;attempt<50&&!listening;attempt++){
        try {
          const response = await fetch(safariDriver+'/status',{signal:AbortSignal.timeout(500)});
          listening = response.ok;
        } catch { /* Retry while the dedicated loopback driver starts. */ }
        if(!listening) await wait(100);
      }
      for(const kind of ['chrome','safari']){
        witness.currentBrowser=kind;
        let browser;
        try {
          if(kind==='safari')assert.equal(listening,true,'SAFARI_DRIVER_UNAVAILABLE');
          browser = await openS49Browser({kind,origin,evidence,safariDriver});
          await browserFlow(browser,kind,a,b,{withDeniedHistory:check=>withExpiredHistory(b,check)});
          mark(kind+' real authenticated history, diffs and retained editor draft',{browser:browser.native.info});
        } catch(error) {
          const source = error?.stack?.match(/history-acceptance\.mjs:\d+:\d+/)?.[0];
          browserFailures.push({kind,source,message:error.message.slice(0,250)});
          delete witness.currentBrowser;
    witness.browserFailures=browserFailures;
        } finally {
          await browser?.close();
        }
      }
    } finally {
      await stop(safari);
      witness.safariDriverClosed = await localSocketClosed({host:'127.0.0.1',port});
      assert.equal(witness.safariDriverClosed,true);
    }
    delete witness.currentBrowser;
    witness.browserFailures=browserFailures;
  }
  assert.deepEqual(obs(persistState),persisted);
  if(!(witness.browserFailures??[]).length)assert.ok((witness.browserHttp??[]).some(row=>row.route==='site_data'&&row.status===200&&row.noStore));

  phase('S4.10-history-only-and-emergency-close');
  witness.securityStop = true;
  sql(`UPDATE site_private.text_publication_runtime SET write_enabled=false;
    UPDATE site_private.resume_text_runtime SET enabled=false;`);
  await read(b,'activity');
  assert.equal((await send(b,projectPath)).status,503);
  assert.deepEqual(obs(`SELECT jsonb_build_object('textClosed',(SELECT NOT enabled FROM site_private.resume_text_runtime),
    'writeClosed',(SELECT NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled FROM site_private.text_publication_runtime),
    'fileClosed',(SELECT NOT enabled FROM site_private.s49_asset_runtime));`),
    {textClosed:true,writeClosed:true,fileClosed:true});
  assert.equal((await send(b,'/api/files')).status,404);
  if(remaining){
    const command=textCommand({siteId:b.site,section:'projects',requestId:randomUUID(),expectedRevision:0,content:{entries:[]}});
    const denied=await send(b,resumeTextPath+'/save',{body:command,write:true});
    assert.deepEqual(diagnostic(denied),[503,'NOT_CONFIGURED']);
    const native=witness.upstream.at(-1);
    assert.deepEqual([native?.rpc,native?.requestId,native?.status,native?.code],['save_resume_text',command.requestId,503,'PT503']);
    assert.equal(independentlyCommitted(b,{requestId:command.requestId,section:'projects',basis:0,digest:await textCommandDigest(command)}),false);
    mark('history-only reader denied a text save in native PostgreSQL',{sqlstate:native.code,receipt:false});
  }
  assert.deepEqual(obs(persistState),persisted);
  mark('history-only window preserves read while text and files stay closed');
  const closeHistory='BEGIN; SELECT pg_advisory_xact_lock(3410,1); UPDATE site_private.s410_history_runtime SET read_enabled=false; COMMIT;';
  if(remaining){
    sql(closeHistory);
    assert.deepEqual(diagnostic(await send(b,historyRequest('activity'))),[503,'NOT_CONFIGURED']);
    assert.deepEqual(diagnostic(await rest('s410_read_history',{view_key:'activity',args:{}},b.token)),[503,'PT503']);
    sql('UPDATE site_private.s410_history_runtime SET read_enabled=true;');
    await read(b,'activity');
    mark('emergency closure rejected a still-qualified Owner through Worker and native RPC');
  }
  sql(`UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout' WHERE id='${b.grant}';`);
  const revoked = await rest('s410_read_history',{view_key:'activity',args:{}},b.token);
  assert.deepEqual(diagnostic(revoked),[403,'42501']);
  assert.equal((await send(b,historyRequest('activity'))).status,403);
  assert.deepEqual(obs(`SELECT jsonb_build_object(
    'sessionLive',s.not_after>clock_timestamp(),'parentRevoked',g.revoked_at IS NOT NULL,
    'historyLive',h.revoked_at IS NULL AND h.expires_at>clock_timestamp())
    FROM auth.sessions s JOIN site_private.business_session_grants g ON s.id=g.auth_session_id
    JOIN site_private.s410_history_grants h ON h.business_grant_id=g.id WHERE s.id='${b.sid}';`),
    {sessionLive:true,parentRevoked:true,historyLive:true});
  assert.deepEqual(obs(persistState),persisted);
  assert.equal(revoked.reusedSocket,true,'NATIVE_WARM_CONNECTION_REQUIRED');
  mark('current Session and history entitlement do not survive parent revocation',
    {nativeRevocation:diagnostic(revoked),warmPostgrestSocket:revoked.reusedSocket,unauthorizedBusinessSideEffects:0});
  sql(closeHistory);
  assert.deepEqual(diagnostic(await rest('s410_read_history',{view_key:'activity',args:{}},b.token)),[503,'PT503']);
  mark('emergency closure denies new native history reads');
  witness.securityStop=false;
  assert.equal((witness.browserFailures??[]).length,0,'REAL_BROWSER_CHECK_FAILED');
}

export async function browserFlow(browser, kind, alice, bob, {evidencePrefix = 'real', withDeniedHistory}) {
  const {native,exec,ready,fill} = browser;
  const screenshot = name => browser.screenshot(evidencePrefix+'-'+name);
  const historyLink = '.dashboard-sidebar .dashboard-nav-item[href="/dashboard/history"]';
  const editorLink = '.dashboard-sidebar .dashboard-nav-item[href="/dashboard/editor#introduction"]';
  const draftField = '.editor-introduction textarea[data-edit-locale="zh"]';
  const draftText = '只在浏览器编辑的未保存草稿';
  const activate = async selector => {
    await ready('return !!document.querySelector(arguments[0])',selector);
    await native.pointerClick(selector);
  };
  const rows = async count => ready('return document.querySelectorAll(".history-row").length===arguments[0]&&!document.querySelector(".history-workspace [aria-busy=true]")',count);
  const select = async (selector,value) => {
    await ready('return [...(document.querySelector(arguments[0])?.options??[])].some(o=>o.value===arguments[1])',selector,value);
    await exec('const select=document.querySelector(arguments[0]);select.value=arguments[1];select.dispatchEvent(new Event("change",{bubbles:true}));',
      selector,value);
  };
  await native.setCookies(alice.cookies);
  await native.navigate('/dashboard/editor#introduction');
  await ready('return document.querySelector(arguments[0])?.value===arguments[1]',draftField,zh);
  await fill(draftField,draftText);
  await ready('return !!document.querySelector(".dashboard-sidebar [data-unsaved-dot]")');
  await activate(historyLink);
  await rows(6);
  assert.equal(await exec('return document.querySelector(".history-tabs button[aria-selected=true]").textContent.trim()'),'活动记录');
  assert.equal(await exec('return document.querySelector(".history-note")?.textContent.includes("示例数据")??false'),false);
  await screenshot('activity-zh');
  await activate('.history-pagination button:last-child');
  await rows(4);
  await activate('.history-pagination button:first-child');
  await fill('.history-filters input[type=search]','不匹配的搜索词');
  await activate('.history-filters button');
  await ready('return document.querySelector(".history-status")?.textContent.includes("暂无符合条件的活动")');
  await fill('.history-filters input[type=search]','项目经历');
  await activate('.history-filters button');
  await rows(3);
  const latestActivity = '.history-list > li:first-child > .history-row';
  await activate(latestActivity);
  await ready('return document.querySelector(".history-dialog[open]")?.textContent.includes("项目经历")');
  assert.equal(await exec('return document.activeElement===document.querySelector(".history-dialog header button")'),true);
  await screenshot('activity-detail');
  await native.escape();
  await ready('return document.activeElement===document.querySelector(arguments[0])',latestActivity);
  await activate('.history-tabs button:nth-child(2)');
  await select('.history-filters select','projects');
  await activate('.history-filters button');
  await rows(3);
  await activate('.history-list > li:last-child > .history-row');
  await ready('return !!document.querySelector(".history-dialog[open] select")');
  await select('.history-dialog select','projects:2');
  await ready('return document.querySelector(".history-changes")?.textContent.includes("Renamed project")');
  await screenshot('compare-zh');
  await select('.history-dialog select','current');
  await ready('return document.querySelector(".history-changes")?.textContent.includes("Added project")');
  await native.escape();
  await ready('return !document.querySelector(".history-dialog[open]")');
  await select('.history-filters select','files');
  await activate('.history-filters button');
  await rows(6);
  await activate('.history-list > li:nth-child(2) > .history-row');
  await ready('return document.querySelector(".history-dialog[open]")?.textContent.includes("alice-after.png")');
  await screenshot('file-reference-metadata');
  await native.escape();
  await activate(editorLink);
  await ready('return document.querySelector(arguments[0])?.value===arguments[1]',draftField,draftText);
  await activate(historyLink);
  await rows(6);
  await native.viewport({width:390,height:844});
  await ready('return innerWidth<=400');
  assert.ok(await exec('return document.documentElement.scrollWidth<=innerWidth+1'));
  const navToggle = '.dashboard-menu-toggle';
  await activate(navToggle);
  await ready(`const menu=document.querySelector("#dashboard-mobile-navigation");return !menu?.hidden
    && menu.querySelector('a[href="/dashboard/history"]')?.getBoundingClientRect().width>0`);
  await screenshot('mobile-menu');
  await native.escape();
  await ready('return document.querySelector("#dashboard-mobile-navigation")?.hidden&&document.activeElement===document.querySelector(arguments[0])',navToggle);
  if(kind==='chrome'){
    assert.ok(await exec(`const button=[...document.querySelectorAll('.dashboard-header button')].find(item=>item.textContent.trim()==='English');
      if(!button)return false;button.click();return true;`));
    await ready('return document.querySelector(".history-workspace h1")?.textContent==="History"');
    await screenshot('history-en-narrow');
    return;
  }
  await native.viewport({width:1440,height:940});

  // Log out of Alice before installing Bob's independently issued session.
  assert.equal(await exec(`void fetch('/api/account/logout',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})
    .then(response=>{if(response.ok)location.assign('/login');});return true;`),true);
  await ready('return location.pathname==="/login"');
  await native.navigate('/dashboard/history');
  await ready('return location.pathname==="/login"');
  await native.setCookies(bob.cookies);
  await native.navigate('/dashboard/history');
  await rows(1);
  assert.ok(await exec('return document.querySelector(".history-row")?.textContent.includes("个人介绍")'));
  await activate('.history-row');
  await ready('return document.querySelector(".history-dialog[open]")?.textContent.includes("个人介绍")');
  await activate('.history-dialog[open] > button');
  await ready('return document.querySelector(".history-dialog[open]")?.textContent.includes("Bob")');
  assert.equal(await exec('return document.querySelector(".history-dialog[open]").textContent.includes(arguments[0])',zh),false);
  await screenshot('bob-after-logout');
  await native.escape();
  await withDeniedHistory(async()=>{
    await native.reload();
    await ready('return document.querySelector(".history-status")?.textContent.includes("当前会话没有权限")');
    assert.equal(await exec('return document.querySelectorAll(".history-row").length'),0);
    assert.equal(await exec('return [...document.querySelectorAll(".history-note")].some(node=>node.textContent.includes("示例数据"))'),false);
    await screenshot('bob-history-denied');
  });
}
