// New V69 + previously approved J5 composition delta only.
// Run explicitly on the disposable local Docker PG17.12 fixture (network=none)
// and Miniflare in-memory R2. No remote handles, credentials, or API calls.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join,extname} from 'node:path';
import {registerHooks} from 'node:module';
import {decodeJwt} from 'jose';
import {productionFixture} from './s5-production-db.mjs';
import {generalInstall,privateControl} from '../scripts/s5/general-install.mjs';
import {p74Install,p74Control} from '../scripts/s5/p74-install.mjs';
import {p75Install,p75Control} from '../scripts/s5/p75-install.mjs';
import {p76Install,p76Control} from '../scripts/s5/p76-install.mjs';
import {localSignedReader,protectSyntheticSessions} from './fixtures/s5-p74-reader.mjs';
import {projection} from './fixtures/s5-visitor.mjs';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from './auth-fixture.mjs';
import {runtime} from './runtime.mjs';
import {TARGET} from '../lib/config.ts';
const hook=registerHooks({resolve(name,context,next){
  return next(context.parentURL?.startsWith(new URL('../lib/',import.meta.url).href)&&name.startsWith('.')&&!extname(name)?name+'.ts':name,context);
}});
const {privateOwner}=await import('../lib/site/private-owner.ts').finally(()=>hook.deregister());
import {emptyTextContent,textCommand} from '../lib/editor/resume-text.ts';
import {workspaceScopeHeader as scopeKey} from '../lib/editor/introduction-dto.ts';

const hash=x=>createHash('sha256').update(x).digest('hex');
const fixed=(file,sha)=>{const data=readFileSync(file);assert.equal(hash(data),sha,file+' digest');return data};
const inputRoot=process.env.ECV_J5_COMPOSITION_INPUTS;
assert.ok(inputRoot,'Explicit sealed input directory required');
const input=(name,sha)=>fixed(join(inputRoot,name),sha);
const src=(name,sha)=>fixed('supabase/candidates/v58-owner-files/'+name,sha).toString('utf8');
const approved=(name,sha)=>input('j5-approved/'+name,sha).toString('utf8');
const oldFileObjects=src('file-objects.closed.sql','3d6b015cb242312d7d1edca9043b70a614a8232cc6d594b03284d9e9837960c9');
const dispatcher=src('dispatcher-file-cases.sql','97be0a333dd8812004b4304adbaad069f5141272d00b7ba41f8e329efe087957');
const columns=approved('retention-columns-and-trigger.sql','2b637f10bee7b2e638a2b781e8b6621050f57db0265078b58af678425e2a1522');
const helper=approved('retention-writer-helper.sql','4f1b9cae57c0199a1d051460fb16d6bc99a011d2dccc484a11556679669396d1');
const reads=approved('replace-file-reads.sql','21d7edd5b91c216d04f33f61f1fe283c46954ff51f33a89fbf53b8bea92fe6e4');
const png=input('fixtures/avatar-v1.png','ce3ebbe83868cd78e0ae81281615cc3c5365014cf4e8911eacc109d5a3423fe4');
const png2=input('fixtures/avatar-v2.png','85d43ab5d10e53d130bc2b8f13ab6632b01d777f102474a8cac96bd2af2026ec');
const pdf=input('fixtures/pdf-zh-v1.pdf','69958dc601e746788b1927f43a77f4d203d9b406ab052502ff77ac898ba74e6a');
const origin='https://admin.example-cv.com',endpoint='https://'+TARGET+'.supabase.co',r2name='USERS_PRIVATE_FILE_R2';
const rpc=(f,u,view_key,command=null,target=u.target)=>f.call(u,'s5_release',{target,view_key,command});
const deny=(op,code='42501')=>assert.rejects(op,{code});
const props=()=>({contact:false,email:false,links:false});
const selectFingerprint=async f=>f.sql("SELECT private_enabled,publish_enabled,visitor_enabled,path_ready,first_enabled,rename_enabled,publication_history_enabled FROM cv_product_private.s5_policy");
const closedFiles=async f=>f.sql('SELECT enabled,history_enabled FROM cv_v41_files.runtime');
const ensureLocal=`DO $$ BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>current_user OR
    current_setting('server_version_num')<>'170012' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR
    current_setting('listen_addresses')<>'127.0.0.1' OR
    NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl AND client_dn='/CN=postgres') OR
    to_regclass('cv_product_private.s5_test_sessions') IS NULL THEN RAISE insufficient_privilege; END IF;
END $$;`;

export async function compositionFixture(t,paired=false,policy){
 const f=await productionFixture(t,{closedObjects:oldFileObjects,dispatcher});
 // Existing production roles are simulated in isolated PG; postgres here is
 // intentionally NOSUPERUSER/NOBYPASSRLS. Fixture owner policies are local
 // only to enable synthetic assertions/control and never part of a release.
 await f.sql(`BEGIN; SET LOCAL search_path=pg_catalog;${ensureLocal}
 CREATE POLICY local_fixture_runtime ON cv_v41_files.runtime TO postgres USING(singleton) WITH CHECK(singleton);
 CREATE POLICY local_fixture_assets ON cv_v41_files.assets TO postgres USING(true) WITH CHECK(true);
 CREATE POLICY local_fixture_slots ON cv_v41_files.slot_versions TO postgres USING(true) WITH CHECK(true);
 ALTER TABLE cv_v41_files.runtime ADD COLUMN history_enabled boolean NOT NULL DEFAULT false;
 ${columns}
 GRANT ecv_product_writer TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
 GRANT CREATE ON SCHEMA cv_v41_files TO ecv_product_writer;
 SET LOCAL ROLE ecv_product_writer;
 ${helper}
 ${reads}
 RESET ROLE;
 REVOKE CREATE ON SCHEMA cv_v41_files FROM ecv_product_writer;
 REVOKE ecv_product_writer FROM postgres GRANTED BY postgres RESTRICT;
 COMMIT;`);
 assert.equal(await closedFiles(f),'f|f');
 assert.equal(await f.sql("SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='cv_product_gate.dispatch(text,text)'::regprocedure"),'73f6efd7a7168c0aa277c1966d5d5c51d7f056061bd3d781512d524b8cf41744');
 assert.equal(await f.sql("SELECT (SELECT count(*) FROM cv_v41_files.assets),(SELECT count(*) FROM cv_v41_files.slot_versions)"),'0|0');
 // Reconstruct S5 gates in historical order (no production SQL entry script).
 await f.sql(f.install);
 await f.sql(generalInstall(f.actorHash));await f.sql(privateControl('enable-private'));
 await f.sql(projection);await protectSyntheticSessions(f);await f.sql(p74Install(f.actorHash));
 const {read}=await localSignedReader(t,f);
 const control=op=>f.sql(p74Control(op));
 await control('visitor-on');await control('publish-on');await control('path-on');
 await f.sql(p75Install(f.actorHash));await f.sql(p75Control('on'));
 await f.sql(p76Install(f.actorHash));await f.sql(p76Control(true));
 assert.equal(await closedFiles(f),'f|f');
 assert.equal(await selectFingerprint(f),'t|t|t|t|t|t|t');
 const auth=await realAuthority({url:endpoint});const registered=new Map(),ops=[],errors=[];
 const bindings={USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_SUPABASE_URL:endpoint,USERS_APP_ORIGIN:origin,
  USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_PRODUCT_TEXT_MODE:'account-text-managed-v1',
  USERS_PRODUCT_RPC_SECRET:f.secret,USERS_PRIVATE_TEXT_HISTORY:'private-text-v1',USERS_AI_MODE:'account-text-meter-v1',
  USERS_AI_AUDIENCE:'all',USERS_AI_INLINE_FAST:'on',USERS_OWNER_AI_OPENAI_KEY:'sk-proj-SYNTHETIC_ONLY_DO_NOT_CALL',
  USERS_S5_SITE_MODE:'workspace-v1',USERS_S5_PUBLISH_MODE:'self-publish-v1',
  USERS_OWNER_FILE_MANAGED_MODE:'v41-native-r2-v1'};
 // Exactly two bindings beyond the live baseline, neither file history nor
 // public file/share capabilities. Miniflare does not contact remote R2.
 const exactPair={...bindings,USERS_PRIVATE_FILE_R2:{get(){},put(){}}};
 assert.ok(privateOwner(exactPair)?.selfPublish);
 for(const invalid of [
  {...bindings}, {...exactPair,USERS_OWNER_FILE_MANAGED_MODE:'other'},
  {...exactPair,USERS_PRIVATE_FILE_R2:{get(){}}}, {...exactPair,USERS_J5_METADATA_MODE:'managed-history-v1'},
  {...exactPair,USERS_OWNER_FILE_CATALOG_MODE:'owner-read-v1'}, {...exactPair,USERS_S5_OWNER_PIN:'a'.repeat(64)}
 ])assert.equal(privateOwner(invalid),undefined);
 const previousBindings={...bindings};delete previousBindings.USERS_OWNER_FILE_MANAGED_MODE;
 assert.ok(privateOwner(previousBindings)?.selfPublish);
 const ordinary=process.env.ECV_FILE_TEST==='ordinary'&&paired;
 const worker=runtime({...(ordinary&&policy?{serviceBindings:{ECV_IMAGE_POLICY:async request=>{
  const {site,revision,slot,current,decision}=await request.json();
  const catalog={siteId:site,revision,projectIds:slot==='avatar'?[]:[slot.slice(8)],references:{[slot]:current},
    files:current?[{id:current,state:'ready',kind:slot==='avatar'?'avatar':'image'}]:[]};
  if(decision!==null)policy.decide(catalog,slot,current,decision);
  return Response.json(policy.read(catalog,slot));
 }}}:{}),bindings:paired?{...bindings,...(ordinary?{ECV_FILE_WORKSPACE:'owner-recruit-v1'}:{ECV_TEST_PAIR:'local-p325'}),USERS_RECRUITMENT_STAGES:'8,9,10,11,12,13'}:bindings,r2Buckets:{[r2name]:'ecv-local-v69-composition'},outboundService:async req=>{
  const url=new URL(req.url);assert.equal(url.origin,endpoint,'all external network denied; only in-process synthetic auth/db');
  if(url.pathname.startsWith('/auth/v1/')){
    const who=auth.principal(req),result=await auth.fetch(req);
    if(result.ok&&url.pathname==='/auth/v1/token'){
      const {access_token}=await result.clone().json(),claims=decodeJwt(access_token);
      const fixture=await f.register(claims.sub,claims.session_id);
      registered.set(claims.sub,{...fixture,claims});
    }
    if(result.ok&&url.pathname==='/auth/v1/logout'&&who)await f.sql(`SELECT cv_product_private.s5_test_session('${who.id}','${who.sid}',false)`,'s5_identity');
    return result;
  }
  const principal=auth.principal(req);if(!principal)return Response.json({code:'42501'},{status:403});
  const isProduct=url.pathname==='/rest/v1/rpc/ecv_account_text_v1';
  const isRecruitment=paired&&url.pathname==='/rest/v1/rpc/ecv_recruitment_v1';
  assert.ok(isProduct||url.pathname==='/rest/v1/rpc/ecv_s5_owner_v1'||isRecruitment);
  const wire=await req.json(),claims=decodeJwt(req.headers.get('authorization').slice(7)),p=JSON.parse(wire.payload);
  assert.equal(p.uid,claims.sub);assert.equal(p.sid,claims.session_id);
  if(isRecruitment){
   assert.equal(p.op,'recruitment_v1');
   const op=p.args.op;
   if(op==='modules')return Response.json({stages:[8,9,10,11,12,13],duty:null,unread:0});
   if(op==='self')return Response.json({state:'not_joined',draft:null,approved:null,revision:0,details:null,sources:null,changed:[],contact:false,disclosure:null,website:null,updated:null,approvedRevision:null});
   if(op==='organizations')return Response.json([{org:'00000000-0000-4000-8000-000000000001',name:'Synthetic Studio',revision:1,role:'hr',state:'approved',profile:{},expires:new Date(Date.now()+86400000).toISOString()}]);
   if(op==='jobs'||op==='tasks')return Response.json([]);
   throw Error('Unexpected synthetic recruitment read '+op);
  }
  ops.push({op:p.op,action:p.args.action??null,requestId:p.args.requestId??p.args.args?.requestId??null});
  try{return Response.json(await f.send(claims,wire,isProduct));}
  catch(error){const status=({42501:403,22023:400,PT409:409,PT404:404,PT429:429,PT503:503})[error.code];if(!status)errors.push({code:error.code??'unknown',op:p.op});return Response.json({code:status?error.code:'UNKNOWN'},{status:status??503});}
 }});
 t.after(()=>worker.dispose());await worker.ready;
 const enableOrdinary=()=>f.sql(`BEGIN; SET LOCAL search_path=pg_catalog; ${ensureLocal} UPDATE ONLY cv_v41_files.runtime SET enabled=true WHERE singleton AND NOT enabled AND NOT history_enabled; COMMIT;`);
 return {f,worker,auth,registered,errors,ops,read,control,enableOrdinary,png,pdf};
}

test('V69-J5 composition: ordinary files alongside S5 current release, history closed',async t=>{
 const {f,worker,auth,registered,errors,ops,read,enableOrdinary}=await compositionFixture(t);
 async function login(name,id){
  const response=await worker.dispatchFetch(origin+'/api/account/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({email:'user-'+name+'@example.invalid',password:TEST_PASSWORD})});
  assert.equal(response.status,200);const cookie=response.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  const page=await worker.dispatchFetch(origin+'/dashboard/files',{method:'HEAD',headers:{Cookie:cookie},redirect:'manual'});
  assert.equal(page.status,200);const scope=page.headers.get(scopeKey);assert.match(scope,/^[a-f0-9]{64}$/);
  return {...registered.get(id),cookie,scope};
 }
 const a=await login('a',auth.ids.A),b=await login('b',auth.ids.B);assert.notEqual(a.target,b.target);assert.notEqual(a.scope,b.scope);
 const send=(who,path,options={})=>worker.dispatchFetch(origin+path,{...options,headers:{Cookie:who.cookie,[scopeKey]:who.scope,...options.headers}});
 const list=async who=>{const r=await send(who,'/api/files');assert.equal(r.status,200,await r.clone().text());assert.match(r.headers.get('Cache-Control'),/no-store/);return r.json()};
 const sha=hash;
 const upload=async(kind,bytes,name,requestId=randomUUID())=>{
  const r=await send(a,'/api/files/upload',{method:'POST',body:bytes,headers:{Origin:origin,'Content-Type':kind==='avatar'?'image/png':'application/pdf','x-asset-kind':kind,'x-asset-request-id':requestId,'x-request-id':requestId,'x-asset-name':name}});
  assert.equal(r.status,200,await r.clone().text());const row=await r.json();assert.equal(row.state,'ready');
  const phases=ops.filter(o=>o.op==='owner_internal_r2_receipt'&&o.requestId===requestId).map(o=>o.action);
  assert.deepEqual(phases,['reserve','seal']);return {...row,digest:sha(bytes),bytes};
 };
 const content=(who,asset,headers={})=>send(who,'/api/files/'+asset.assetId+'/content',{headers:{'x-asset-expected-sha256':asset.digest,...headers}});
 const exactRead=async whoAsset=>{const r=await content(a,whoAsset);assert.equal(r.status,200,await r.clone().text());assert.match(r.headers.get('Cache-Control'),/no-store/);assert.deepEqual(Buffer.from(await r.arrayBuffer()),Buffer.from(whoAsset.bytes));};
 const ref=(slot,assetId,revision,who=a)=>send(who,'/api/files/reference',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({requestId:randomUUID(),expectedRevision:revision,slot,assetId})});
 const saved=async()=>{
  const c=emptyTextContent('profile');c.translations.en.name='Synthetic Atlas';
  const i=textCommand({siteId:a.target,section:'profile',content:c,expectedRevision:0,requestId:randomUUID()});
  return f.call(a,'save_resume_text',{input:i,canonical:JSON.stringify(i)},true);
 };
 await t.test('1: current S5 release and publication history coexist with both file gates closed',async()=>{
  assert.equal((await send(a,'/api/files')).status,503);
  assert.equal((await send(a,'/api/files/history/latest')).status,404);
  const liveStatus=await send(a,'/api/sites/publication/releases');assert.equal(liveStatus.status,200,'S5 must remain admitted with both native file bindings');
  assert.equal((await send(a,'/api/appearance')).status,200);
  assert.equal((await saved()).snapshot.revision,1);
  await rpc(f,a,'reserve',{slug:'atlas'});
  const source=await rpc(f,a,'source'),basis={introduction:source.introduction.draft_revision,sections:Object.fromEntries(source.sections.map(x=>[x.section,x.revision]))};
  const review=await rpc(f,a,'review',{slug:'atlas',revision:0,basis,...props(),purpose:'public-link-noindex-v1'});
  const cmd={action:'publish',requestId:randomUUID(),sourceVersionId:review.versionId,publicationRevision:review.revision,confirmation:{version:review.versionId,accept:true,languages:['zh','en'],...props(),notice:'public-link-noindex-v1',slug:'atlas',routeState:review.routeState}};
  assert.equal((await rpc(f,a,'submit',cmd)).receipt.pointer.revision,1);
  assert.equal((await read('atlas','https://sites.example-cv.com/atlas')).publicationRevision,1);
 });
 const before=await rpc(f,a,'history-list',{tab:'versions',before:null});
 assert.equal(before.items.length,1);const publicBefore=await read('atlas','https://sites.example-cv.com/atlas');
 let publicAfter=publicBefore;
 // Only local disposable fixture is opened; production gates are not touched.
 await enableOrdinary();
 await t.test('Reject malformed or mislabeled native files before any reservation',async()=>{
  const cases=[
   ['avatar',Buffer.alloc(0),'empty.png'],
   ['avatar',Buffer.alloc(65537),'large.png'],
   ['pdf-zh',Buffer.alloc(5*1024*1024+1),'large.pdf'],
   ['avatar',Buffer.from('not PNG'),'bad.png'],
   ['pdf-zh',Buffer.from('not PDF'),'bad.pdf'],
   ['avatar',pdf,'wrong.png'],['pdf-zh',png,'wrong.pdf'],
   ['avatar',png,'swapped.pdf'],['pdf-zh',pdf,'swapped.png'],['avatar',png,'avatar.png.exe'],
  ];
  const statuses=[];
  for(const [kind,body,name] of cases){
   const requestId=randomUUID();
   const r=await send(a,'/api/files/upload',{method:'POST',body,headers:{Origin:origin,
    'Content-Type':kind==='avatar'?'image/png':'application/pdf','x-asset-kind':kind,
    'x-request-id':requestId,'x-asset-name':name}});
   statuses.push([name,r.status,ops.some(o=>o.op==='owner_internal_r2_receipt'&&o.requestId===requestId)]);
   await r.arrayBuffer();
  }
  assert.deepEqual(statuses.filter(([,status,reserved])=>![400,413].includes(status)||reserved),[]);
  assert.equal((await list(a)).files.length,0);
 });
 let ordinary,other,newer;
 await t.test('2: current Worker signed reserve/conditional R2 PUT/GET/seal of PNG and PDF',async()=>{
  assert.equal(await closedFiles(f),'t|f');assert.equal(await selectFingerprint(f),'t|t|t|t|t|t|t');
  const dashboard=await send(a,'/dashboard');assert.equal(dashboard.status,200);assert.match(await dashboard.text(),/\/dashboard\/files/);
  const page=await send(a,'/dashboard/files');assert.equal(page.status,200);assert.match(await page.text(),/文件管理|File management/);
  assert.equal((await send(a,'/dashboard/shares')).status,404);
  assert.equal((await send(a,'/api/sites/publication/releases')).status,200);
  assert.equal((await send(a,'/api/appearance')).status,200);
  const c=await list(a);assert.deepEqual(c.capabilities,{png:true,pdf:true,reference:true});
  const key=randomUUID();
  ordinary=await upload('avatar',png,'syn-composition.png',key);
  assert.deepEqual(await upload('avatar',png,'syn-composition.png',key),ordinary);
  const receipt=await send(a,'/api/files/operations/'+key);
  assert.equal(receipt.status,200);
  assert.equal((await receipt.json()).assetId,ordinary.assetId);
  other=await upload('pdf-zh',pdf,'syn-composition.PDF');
  await exactRead(ordinary);await exactRead(other);
  assert.equal(await f.sql('SELECT count(*) FROM cv_v41_files.assets WHERE ordinary_source=\'owner-upload\' AND ordinary_native_version=native_version AND ordinary_object_version=object_version AND ready_at IS NOT NULL'),'2');
 });
 await t.test('3: ordinary detach/read/re-associate and replacement preserve both original byte versions',async()=>{
  let r=await ref('avatar',ordinary.assetId,0);assert.equal(r.status,200,await r.clone().text());
  assert.equal((await ref('avatar',null,0)).status,409,'stale revision must be rejected');
  r=await ref('avatar',null,1);assert.equal(r.status,200,await r.clone().text());
  assert.ok((await list(a)).files.some(x=>x.id===ordinary.assetId));await exactRead(ordinary);
  r=await ref('avatar',ordinary.assetId,2);assert.equal(r.status,200,await r.clone().text());
  newer=await upload('avatar',png2,'syn-composition-v2.png');r=await ref('avatar',newer.assetId,3);assert.equal(r.status,200,await r.clone().text());
  await exactRead(ordinary);await exactRead(newer);
 });
 await t.test('4: historical-only synthetic native object absent from ordinary directory, unpinned and history path',async()=>{
  // Exact formerly associated, now unlinked synthetic sample only. This
  // mirrors the qualification negative case and must never touch real data.
  await f.sql(`BEGIN; SET LOCAL search_path=pg_catalog; ${ensureLocal}
   DO $$BEGIN
    UPDATE cv_v41_files.assets SET ordinary_source=NULL,ordinary_object_version=NULL,ordinary_native_version=NULL
    WHERE id='${ordinary.assetId}' AND owner_id='${a.claims.sub}' AND site_id='${a.target}'
      AND ordinary_source='owner-upload' AND digest='${ordinary.digest}' AND native_version IS NOT NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'synthetic qualification fixture missing'; END IF;
   END$$; COMMIT;`);
  const c=await list(a);assert.ok(!c.files.some(x=>x.id===ordinary.assetId));assert.ok(c.files.some(x=>x.id===newer.assetId));
  assert.equal((await content(a,ordinary)).status,404);
  assert.equal((await send(a,'/api/files/history/1')).status,404);
  const [nativeVersion,objectVersion]=(await f.sql(`SELECT native_version,object_version FROM cv_v41_files.assets WHERE id='${ordinary.assetId}'`)).split('|');
  assert.match(nativeVersion,/^[0-9a-f-]{36}$/);assert.match(objectVersion,/^[0-9a-f-]{36}$/);
  const pinned=await content(a,ordinary,{'x-asset-expected-native-version':nativeVersion,'x-asset-expected-object-version':objectVersion});assert.equal(pinned.status,404);
  assert.equal((await ref('avatar',ordinary.assetId,4)).status,404);
  await exactRead(newer);
 });
 await t.test('5: cross Owner, workspace scope and expired session rejection; visitor and history unchanged',async()=>{
  assert.equal((await content(b,newer)).status,404);
  assert.equal((await content(a,newer,{[scopeKey]:b.scope})).status,409);
  assert.equal((await ref('avatar',newer.assetId,0,b)).status,404);
  assert.deepEqual(await rpc(f,a,'history-list',{tab:'versions',before:null}),before);
  const committed=await send(a,'/api/sites/publication/releases/history',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({action:'history-list',command:{tab:'versions',before:null}})});
  assert.equal(committed.status,200,await committed.clone().text());assert.equal((await committed.json()).items.length,1);
  assert.deepEqual(await read('atlas','https://sites.example-cv.com/atlas'),publicBefore);
  assert.equal((await f.call(a,'owner_ai_admission',{action:'resolve',args:{requestId:randomUUID(),fingerprint:'a'.repeat(64)}},true)).state,'unknown');
  const updateContent=emptyTextContent('profile');updateContent.translations.en.name='Synthetic Atlas Updated';
  const input=textCommand({siteId:a.target,section:'profile',content:updateContent,expectedRevision:1,requestId:randomUUID()});
  assert.equal((await f.call(a,'save_resume_text',{input,canonical:JSON.stringify(input)},true)).snapshot.revision,2);
  const source=await rpc(f,a,'source'),basis={introduction:source.introduction.draft_revision,sections:Object.fromEntries(source.sections.map(x=>[x.section,x.revision]))};
  const review=await rpc(f,a,'review',{slug:'atlas',revision:1,basis,...props(),purpose:'public-link-noindex-v1'});
  const out=await send(a,'/api/sites/publication/releases',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({siteId:a.target,action:'publish',requestId:randomUUID(),sourceVersionId:review.versionId,publicationRevision:review.revision,confirmation:{version:review.versionId,accept:true,languages:['zh','en'],...props(),notice:'public-link-noindex-v1',slug:'atlas',routeState:review.routeState}})});
  assert.equal(out.status,200,await out.clone().text());
  publicAfter=await read('atlas','https://sites.example-cv.com/atlas');
  assert.equal(publicAfter.publicationRevision,2);assert.deepEqual(publicAfter.references,[]);
  for(const asset of [ordinary,other,newer])assert.ok(!JSON.stringify(publicAfter).includes(asset.assetId),'private file ID leaked');
  auth.expireSession(a.claims.session_id);await f.sql(`SELECT cv_product_private.s5_test_session('${a.claims.sub}','${a.claims.session_id}',false)`,'s5_identity');
  const expired=await content(a,newer);assert.ok([401,403,409].includes(expired.status));
  assert.deepEqual(errors,[]);
  await deny(f.sql(p74Control('publish-on')));await deny(f.sql(p75Control('on')));await deny(f.sql(p76Control(true)));
 });
 await t.test('6: ordinary file-only stop does not disable published website or AI; both closed afterwards',async()=>{
  await f.sql(`BEGIN; SET LOCAL search_path=pg_catalog; ${ensureLocal} SELECT pg_advisory_xact_lock(3303,5); UPDATE ONLY cv_v41_files.runtime SET enabled=false,history_enabled=false WHERE singleton; COMMIT;`);
  assert.equal(await closedFiles(f),'f|f');assert.equal(await selectFingerprint(f),'t|t|t|t|t|t|t');
  assert.deepEqual(await read('atlas','https://sites.example-cv.com/atlas'),publicAfter);
  assert.equal((await send(b,'/api/files')).status,503);
  assert.equal(await f.sql("SELECT enabled FROM cv_product_private.ai_runtime WHERE singleton"),'t');
  assert.equal(await f.sql("SELECT NOT pg_has_role('postgres','ecv_product_writer','SET') AND NOT pg_has_role('postgres','ecv_product_request','SET') AND NOT pg_has_role('postgres','ecv_product_r2_receipt','SET')"),'t');
 });
});
