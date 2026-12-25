// Run this evidence helper from example-cv-users. It creates, tests and
// removes only its own fresh networkless database via the project harness.
import {readFileSync} from 'node:fs';
import {randomBytes,randomUUID,createHmac} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';

const {startPostgres}=await import(pathToFileURL(resolve('scripts/s5/local-postgres.mjs')));
const {jsonSQL}=await import(pathToFileURL(resolve('scripts/s5/postgres-repository.mjs')));
const file=path=>readFileSync(new URL('../../supabase/candidates/s5-managed/'+path,import.meta.url),'utf8');
import {prepareManagedFixture,installManaged,activateManaged} from '../fixtures/s5-managed/install.mjs';
const sqlText=str=>"convert_from(decode('"+Buffer.from(str).toString('hex')+"','hex'),'UTF8')";
const utc=()=>Math.floor(Date.now()/1000);
const secret=randomBytes(32).toString('hex');
const sign=payload=>createHmac('sha256',secret).update(payload).digest('hex');
const createClaims=()=>({iss:'https://users.auth.example.invalid/auth/v1',aud:'authenticated',role:'authenticated',
  sub:randomUUID(),session_id:randomUUID(),iat:utc(),exp:utc()+3600,is_anonymous:false,
  amr:[{method:'password',timestamp:utc()-1}]});

test('signed S5 gateway / PostgreSQL 17.12',{timeout:120000},async t=>{
  const db=await startPostgres();
  t.after(()=>db.close());
  await prepareManagedFixture(db);
  await installManaged(db);
  const a=createClaims(),b=createClaims();
  const register=c=>db.sql("SELECT cv_product_private.s5_test_session('"+c.sub+"','"+c.session_id+"',true)",'s5_identity');
  const site=await register(a),other=await register(b);
  assert.notEqual(site,other);
  const signed=(patch={})=>JSON.stringify({v:1,project:'isolated-users',uid:a.sub,sid:a.session_id,iat:a.iat,at:utc(),
    nonce:randomUUID(),op:'s5_release',args:{target:site,view_key:'details',command:null},...patch});
  const visitor=(patch={})=>JSON.stringify({v:1,project:'isolated-users',at:utc(),nonce:randomUUID(),
    op:'s5_public',args:{hostname:'north.sites.example.test'},...patch});
  const restricted=(role,claims,query,method='POST')=>{
    assert.ok(['anon','authenticated'].includes(role)&&['GET','POST'].includes(method));
    assert.ok(!JSON.stringify(claims).includes("'"));
    return db.sql("BEGIN; SET LOCAL ROLE "+role+"; SET LOCAL request.method='"+method+
      "'; SET LOCAL request.jwt.claims='"+JSON.stringify(claims)+"'; "+query+"; COMMIT;",'authenticator');
  };
  async function call(payload,{proof=sign(payload),role='authenticated',claims=role==='anon'?{role:'anon'}:a,
    rpc=role==='anon'?'ecv_s5_public_v1':'ecv_s5_text_v1',method='POST'}={}){
    assert.ok(['ecv_s5_text_v1','ecv_s5_public_v1'].includes(rpc));
    return JSON.parse(await restricted(role,claims,'SELECT public.'+rpc+'('+sqlText(payload)+','+sqlText(proof)+')',method));
  }
  const reject=(p,code='42501')=>assert.rejects(p,{code});
  await t.test('anonymous and owner clients have no grants on base relations and native RPCs',async()=>{
    for(const role of ['anon','authenticated']){
      for(const query of [
        'SELECT count(*) FROM cv_product_gate.signing_key',
        'SELECT count(*) FROM cv_product_gate.seen',
        'SELECT count(*) FROM cv_s5_gate.binding',
        'SELECT count(*) FROM cv_product_private.revisions',
        'SELECT count(*) FROM cv_product_private.s5_events',
        "SELECT cv_product_api.s5_release(NULL,'status',NULL)",
        "SELECT cv_product_api.s5_public('north.sites.example.test')",
      ])await reject(restricted(role,{},query));
    }
    await reject(call(signed(),{role:'anon',rpc:'ecv_s5_text_v1'}));
    await reject(call(visitor(),{rpc:'ecv_s5_public_v1'}));
  });
  await t.test('missing key and closed gate each refuse new operations',async()=>{
    await reject(call(signed()));
    await db.sql('INSERT INTO cv_product_gate.signing_key VALUES(true,'+sqlText(secret)+')');
    await reject(call(signed()),'PT503');
    await reject(call(visitor(),{role:'anon'}),'PT503');
    await activateManaged(db);
  });
  await t.test('authenticated release and appearance via distinct signed operations',async()=>{
    const status=await call(signed());
    assert.equal(status.status.siteId,site);
    assert.equal(status.status.revision,0);
    assert.equal(status.status.snapshotId,null);
    const options=await call(signed({op:'s5_appearance',args:{target:site,action:'read',command:null}}));
    assert.deepEqual(options,{siteId:site,revision:0,appearance:null});
    await reject(call(signed({args:{target:other,view_key:'details',command:null}})));
  });
  await t.test('method, origin binding, authentication and proof failures are denied',async()=>{
    await reject(call(signed(),{method:'GET'}));
    await reject(call(signed(),{proof:randomBytes(32).toString('hex')}));
    for(const patch of [{project:'wrong'},{uid:b.sub},{sid:b.session_id},{iat:a.iat+1},{at:utc()-100},
      {at:utc()+120},{unexpected:true},{op:'other'}])await reject(call(signed(patch)));
    for(const patch of [{iss:'https://wrong.invalid'},{role:'anon'},{aud:'anon'},{exp:utc()-1},{client_id:'unexpected'},
      {amr:[]},{amr:[...a.amr,{method:'recovery',timestamp:a.iat}]},{is_anonymous:true}]){
      await reject(call(signed(),{claims:{...a,...patch}}));
    }
    await reject(call(signed().replace('{"v":1','{"v":1,"v":1')));
  });
  await t.test('nonce replay, including simultaneous dispatch, is rejected',async()=>{
    const same=signed();
    const outcomes=await Promise.allSettled([call(same),call(same)]);
    assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(outcomes.find(x=>x.status==='rejected')?.reason.code,'42501');
    await reject(call(same));
    await reject(call(visitor({nonce:JSON.parse(same).nonce}),{role:'anon'}));
  });
  await t.test('visitor can only request the signed projection and receives a real miss',async()=>{
    await reject(call(visitor(),{role:'anon'}),'PT404');
    await reject(call(signed(),{role:'anon'}));
    await reject(call(visitor()));
    await reject(call(visitor({uid:a.sub}),{role:'anon'}));
    await reject(call(visitor(),{role:'anon',proof:randomBytes(32).toString('hex')}));
  });
  await t.test('native session revocation blocks fresh correctly signed owner requests',async()=>{
    await db.sql("SELECT cv_product_private.s5_test_session('"+a.sub+"','"+a.session_id+"',false)",'s5_identity');
    await reject(call(signed()));
  });
});

test('saved drafts to owner review to protected publication and revocation',{timeout:60000},async t=>{
  const {sampleText}=await import(pathToFileURL(resolve('scripts/s47/full-text.mjs')));
  const {textSections}=await import(pathToFileURL(resolve('lib/editor/resume-text.ts')));
  const db=await startPostgres();
  t.after(()=>db.close());
  await prepareManagedFixture(db,secret);
  await installManaged(db);
  await activateManaged(db);
  const c=createClaims();
  const siteId=await db.sql("SELECT cv_product_private.s5_test_session('"+c.sub+"','"+c.session_id+"',true)",'s5_identity');
  for(const section of ['profile','links','contact']){
    const command={siteId,section,requestId:randomUUID(),expectedRevision:0,content:sampleText(section)};
    const result=await db.sql("BEGIN; SET LOCAL request.jwt.claims='"+JSON.stringify(c)+"'; SELECT cv_product_api.save_resume_text("+
      jsonSQL(command)+","+sqlText(JSON.stringify(command))+"); COMMIT;",'s5_gateway');
    assert.equal(JSON.parse(result).state,'saved');
  }
  const send=async(view,command)=>{
    const pub=view==='visitor';
    const role=pub?'anon':'authenticated';
    const name=pub?'ecv_s5_public_v1':'ecv_s5_text_v1';
    const envelope={v:1,project:'isolated-users',at:utc(),nonce:randomUUID(),...(pub?{
      op:'s5_public',args:{hostname:'north.sites.example.test'}
    }:{op:'s5_release',uid:c.sub,sid:c.session_id,iat:c.iat,args:{target:siteId,view_key:view,command}})};
    const p=JSON.stringify(envelope);
    const result=await db.sql('BEGIN; SET LOCAL ROLE '+role+"; SET LOCAL request.method='POST'; SET LOCAL request.jwt.claims='"+
      JSON.stringify(pub?{role}:c)+"'; SELECT public."+name+'('+sqlText(p)+','+sqlText(sign(p))+'); COMMIT;','authenticator');
    return JSON.parse(result);
  };
  const basis={introduction:0,sections:Object.fromEntries(textSections.map(s=>[s,Number(['profile','contact','links'].includes(s))]))};
  const review=await send('review',{slug:'north',contact:false,email:false,links:false,revision:0,basis});
  assert.equal(review.origin,'https://north.sites.example.test');
  await assert.rejects(send('visitor'),{code:'PT404'});
  const cmd={action:'publish',publicationRevision:0,requestId:randomUUID(),sourceVersionId:review.versionId};
  const answer=await send('submit',cmd);
  assert.equal(answer.state,'confirmed');
  const page=await send('visitor');
  assert.equal(page.snapshot.material.sections.profile.translations.en.name,'Synthetic Alice');
  assert.equal(page.snapshot.material.sections.links,null);
  assert.equal(page.snapshot.material.sections.contact,null);
  assert.doesNotMatch(JSON.stringify(page),/public-resume|欢迎联系|github\.com/);
  await db.restart();
  assert.deepEqual(await send('visitor'),page);
  assert.deepEqual(await send('receipt',cmd),answer);
  const off=await send('submit',{action:'withdraw',publicationRevision:1,requestId:randomUUID(),sourceVersionId:null});
  assert.equal(off.receipt.pointer.snapshotId,null);
  await assert.rejects(send('visitor'),{code:'PT404'});
  assert.deepEqual(await send('receipt',cmd),answer);
  await db.sql(file('03-stop.sql'));
  await assert.rejects(send('visitor'),{code:'PT503'});
  await assert.rejects(send('details',null),{code:'PT503'});
});
