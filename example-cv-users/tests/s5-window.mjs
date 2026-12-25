// Only local PG 17.12 via the socket-only project helper. No user records,
// secrets or raw requests are printed. The admin fixture creates principals.
// All publication and visitor operations go through signed invokers.
import {readFileSync} from 'node:fs';
import {randomBytes,randomUUID,createHmac} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
const fromWorkspace=path=>import(pathToFileURL(resolve(path)));
const {startPostgres}=await fromWorkspace('scripts/s5/local-postgres.mjs');
const {jsonSQL}=await fromWorkspace('scripts/s5/postgres-repository.mjs');
const {prepareManagedFixture,activateManaged}=await fromWorkspace('tests/fixtures/s5-managed/install.mjs');
const {sampleText}=await fromWorkspace('scripts/s47/full-text.mjs');
const {textSections}=await fromWorkspace('lib/editor/resume-text.ts');
const candidate=name=>readFileSync('supabase/candidates/s5-managed/'+name,'utf8');
const utc=()=>Math.floor(Date.now()/1000);
const rawText=str=>"convert_from(decode('"+Buffer.from(str).toString('hex')+"','hex'),'UTF8')";
const denied=(pending,code='42501')=>assert.rejects(pending,{code});
const key=randomBytes(32).toString('hex');
const signed=body=>createHmac('sha256',key).update(body).digest('hex');
const claims=(uid=randomUUID(),pwd=utc())=>({sub:uid,session_id:randomUUID(),iss:'https://users.auth.example.invalid/auth/v1',
 aud:'authenticated',role:'authenticated',is_anonymous:false,iat:utc(),exp:utc()+7200,amr:[{method:'password',timestamp:pwd}]});

async function start(t){
 const db=await startPostgres();
 t.after(()=>db.close());
 await prepareManagedFixture(db,key);
 await db.sql(candidate('01-managed-release.sql'));
 await db.sql(candidate('02-managed-gate.sql'));
 async function register(c){
   const site=await db.sql("SELECT cv_product_private.s5_test_session('"+c.sub+"','"+c.session_id+"',true)",'s5_identity');
   return {c,site};
 }
 async function call(who,view='details',command=null,target=who?.site,hostname='north.sites.example.test'){
   const p=JSON.stringify({v:1,project:'isolated-users',at:utc(),nonce:randomUUID(),...(who?{
     op:'s5_release',uid:who.c.sub,sid:who.c.session_id,iat:who.c.iat,args:{target,view_key:view,command}
   }:{op:'s5_public',args:{hostname}})});
   const role=who?'authenticated':'anon';
   const fn=who?'ecv_s5_text_v1':'ecv_s5_public_v1';
   return JSON.parse(await db.sql("BEGIN; SET LOCAL ROLE "+role+"; SET LOCAL request.method='POST'; SET LOCAL request.jwt.claims='"+
      JSON.stringify(who?.c??{role})+"'; SELECT public."+fn+'('+rawText(p)+','+rawText(signed(p))+'); COMMIT;','authenticator'));
 }
 async function publish(who,slug,name){
    const content=sampleText('profile');
    content.translations.en.name=name;
    const cmd={siteId:who.site,section:'profile',requestId:randomUUID(),expectedRevision:0,content};
    const saved=await db.sql("BEGIN; SET LOCAL request.jwt.claims='"+JSON.stringify(who.c)+"'; SELECT cv_product_api.save_resume_text("+
      jsonSQL(cmd)+","+rawText(JSON.stringify(cmd))+"); COMMIT;",'s5_gateway');
    assert.equal(JSON.parse(saved).state,'saved');
    const basis={introduction:0,sections:Object.fromEntries(textSections.map(s=>[s,Number(s==='profile')]))};
    const review=await call(who,'review',{slug,contact:false,email:false,links:false,revision:0,basis});
    const result=await call(who,'submit',{action:'publish',publicationRevision:0,requestId:randomUUID(),sourceVersionId:review.versionId});
    assert.equal(result.receipt.pointer.revision,1);
 }
 async function open(a,b,{minutes=90,deadline=Date.now()+7200000}={}){
   const set="SET ecv.s5_target='isolated-managed-window'; SET ecv.s5_uid_a='"+a.c.sub+"'; SET ecv.s5_uid_b='"+b.c.sub+
    "'; SET ecv.s5_site_a='"+a.site+"'; SET ecv.s5_site_b='"+b.site+"'; SET ecv.s5_minutes='"+minutes+
    "'; SET ecv.s5_deadline='"+new Date(deadline).toISOString()+"';\n";
   const output=await db.sql(set+candidate('04-window.sql'));
   assert.match(output,/^t\|.+\|t$/);
   const rows=await db.sql("SELECT extract(epoch FROM closes_at-opened_at)::int FROM cv_product_private.s5_runtime");
   assert.equal(Number(rows),minutes*60);
 }
 return {db,register,call,publish,open,stop:()=>db.sql(candidate('03-stop.sql')),check:()=>db.sql(candidate('05-check.sql'))};
}

test('two-account one-shot window, signed owner and visitor scope, expiry boundary and explicit stop',{timeout:80000},async t=>{
 const {db,register,call,publish,open,stop,check}=await start(t);
 const first=await register(claims()),second=await register(claims());
 await denied(call(first),'PT503');
 await denied(call(null),'PT503');
 await denied(open(first,first),'22023');
 await denied(open(first,second,{minutes:91}),'22023');
 await denied(open(first,second,{minutes:0}),'22023');
 await denied(open(first,second,{deadline:Date.now()+46000000}),'22023');
 await denied(open(first,second,{deadline:Date.now()+30000}),'22023');
 await denied(open({...first,site:second.site},{...second,site:first.site}));
 assert.equal(await db.sql('SELECT enabled FROM cv_product_private.s5_runtime'),'f');
 await open(first,second);
 await denied(open(first,second));
 await denied(call(first)); // before activation, including refresh of the same session
 await wait(1050);
 const oldRefresh={site:first.site,c:{...first.c,iat:utc(),amr:[...first.c.amr,{method:'token_refresh',timestamp:utc()}]}};
 await denied(call(oldRefresh));
 const a=await register(claims(first.c.sub)),b=await register(claims(second.c.sub)),c=await register(claims());
 assert.equal(a.site,first.site);
 assert.equal(b.site,second.site);
 assert.equal((await call(a)).status.siteId,a.site);
 assert.equal((await call(b)).status.siteId,b.site);
 await denied(call(a,'source',null,b.site));
 await denied(call(c,'source'));
 await denied(call(c,'details',null,b.site));
 await publish(a,'north','First');
 await publish(b,'south','Second');
 const page=await call(null);
 assert.equal(page.snapshot.material.sections.profile.translations.en.name,'First');
 assert.equal((await call(null,null,null,null,'south.sites.example.test')).snapshot.material.sections.profile.translations.en.name,'Second');
 assert.match(await check(),/\|f\|t\|0\|t$/);
 await db.restart();
 assert.deepEqual(await call(null),page);
 await denied(call(oldRefresh));
 await denied(call(c));
 await stop();
 await denied(call(null),'PT503');
 await denied(call(a,'source'),'PT503');
 await denied(call(b),'PT503');
 await denied(open(first,second));
 assert.match(await check(),/\|t\|f\|0\|t$/);
 assert.equal(await db.sql('SELECT count(*) FROM cv_product_private.s5_events'),'2');
});

test('legacy isolated socket fixture still supports its local-only activation',{timeout:25000},async t=>{
 const {db,register,call,stop}=await start(t);
 await activateManaged(db);
 const a=await register(claims());
 assert.equal((await call(a)).status.siteId,a.site);
 await stop();
 await denied(call(a),'PT503');
});

test('natural expiration denies both surfaces without operator action',{timeout:95000},async t=>{
 const {db,register,call,publish,open,stop,check}=await start(t);
 const a=await register(claims()),b=await register(claims());
 await open(a,b,{minutes:1});
 await wait(1100);
 const live=await register(claims(a.c.sub));
 await publish(live,'north','Expires');
 assert.equal((await call(null)).publicationRevision,1);
 const remaining=Number(await db.sql('SELECT ceil(extract(epoch FROM closes_at-clock_timestamp())*1000) FROM cv_product_private.s5_runtime'));
 assert.ok(remaining>0&&remaining<60000);
 await wait(remaining+300);
 await denied(call(null),'PT503');
 await denied(call(live),'PT503');
 assert.match(await check(),/\|f\|f\|0\|t$/);
 await denied(open(a,b));
 await stop();
 assert.match(await check(),/\|t\|f\|0\|t$/);
});
