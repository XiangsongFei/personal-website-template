import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {configuration,TARGET} from '../lib/config.ts';
import {STAGING_CANDIDATE as target} from '../lib/staging-candidate.ts';
import {introductionPath,prepareIntroduction,workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {draftRecoveryPath} from '../lib/editor/draft-recovery.ts';
import {emptyTextContent,resumeTextPath,textCommand,textCommandDigest} from '../lib/editor/resume-text.ts';
import {ownerSetupPath,setupFingerprint} from '../lib/site/owner-setup-contract.ts';
import {publicationPath} from '../lib/publication/model.ts';
import {createOwnerRpc} from '../lib/business/owner-rpc.node.mjs';
import {createOwnerQualificationIngressServer} from '../lib/business/owner-qualification-ingress.node.mjs';
import {TEST_OTP,TEST_PASSWORD} from './auth-fixture.mjs';
import {candidateBindings,stagingCandidateFixture} from './fixtures/staging-candidate.mjs';

function newBrowser(mf){
  const jar=new Map();
  let scope;
  const cookies=()=>[...jar].map(([name,value])=>name+'='+value).join('; ');
  async function visit(path,method='GET',body,overrides={}){
    const headers={Cookie:cookies(),...(scope?{[workspaceScopeHeader]:scope}:{}),
      ...(method==='POST'?{Origin:target.origin,'Content-Type':'application/json'}:{}),...overrides};
    const response=await mf.dispatchFetch(target.origin+path,{
      method,headers,redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),
    });
    for(const line of response.headers.getSetCookie()){
      assert.match(line,/; Secure; HttpOnly; SameSite=Lax/);
      assert.doesNotMatch(line,/Domain=/i);
      const pair=line.split(';')[0];
      const delimiter=pair.indexOf('=');
      if(/Max-Age=0(?:;|$)/.test(line))jar.delete(pair.slice(0,delimiter));
      else jar.set(pair.slice(0,delimiter),pair.slice(delimiter+1));
    }
    return response;
  }
  const post=(path,body)=>visit(path,'POST',body);
  async function login(email){
    const response=await post('/api/account/login',{email,password:TEST_PASSWORD});
    assert.equal(response.status,200);
    assert.equal((await response.json()).next,'/account');
    const workspace=await visit('/dashboard/editor','HEAD');
    assert.equal(workspace.status,200);
    scope=workspace.headers.get(workspaceScopeHeader);
    assert.match(scope,/^[a-f0-9]{64}$/);
  }
  return {visit,post,login,cookies,get scope(){return scope;}};
}

function overlapDigests(t,matches){
  const digest=crypto.subtle.digest.bind(crypto.subtle);
  const ready=Promise.withResolvers();
  let arrivals=0;
  let timeout;
  t.after(()=>clearTimeout(timeout));
  t.mock.method(crypto.subtle,'digest',async (algorithm,input)=>{
    if(matches(new TextDecoder().decode(input))){
      arrivals++;
      if(arrivals===1)timeout=setTimeout(()=>ready.reject(Error('expected two overlapping fixture requests')),2500);
      if(arrivals===2){
        clearTimeout(timeout);
        ready.resolve();
      }
      await ready.promise;
    }
    return digest(algorithm,input);
  });
}

test('Staging startup requires the pinned synthetic identity tuple and all dedicated bindings',()=>{
  const binding={fetch(){throw Error('configuration must not call a binding');}};
  const env={...candidateBindings,USERS_STAGING_AUTH:binding,USERS_STAGING_QUALIFICATION:binding,
    USERS_STAGING_SITE_SETUP:binding,USERS_STAGING_DRAFT_TEXT:binding};
  assert.equal(configuration(env).project,target.project);
  for(const edits of [
    {USERS_APP_ORIGIN:'https://admin.example-cv.com'},
    {USERS_SUPABASE_URL:`https://${TARGET}.supabase.co`},
    {USERS_PUBLISHABLE_KEY:'sb_publishable_OTHER'},
    {USERS_STAGING_AUTH:undefined},
    {USERS_STAGING_QUALIFICATION:undefined},
    {USERS_STAGING_SITE_SETUP:undefined},
    {USERS_STAGING_DRAFT_TEXT:undefined},
  ])assert.throws(()=>configuration({...env,...edits}),/configuration_denied/);
});

test('Staging candidate runs the normal private workflow through the built Worker and verified receivers',async t=>{
  const f=await stagingCandidateFixture();
  t.after(()=>f.mf.dispose());
  const alice=newBrowser(f.mf),bob=newBrowser(f.mf);
  const aliceEmail='staging-alice@example.invalid';
  const anon=await alice.visit('/dashboard');
  assert.equal(anon.headers.get('location'),'/login');

  const registered=await alice.post('/api/account/register',{email:aliceEmail,password:TEST_PASSWORD,confirmPassword:TEST_PASSWORD});
  assert.equal(registered.status,200);
  assert.equal((await registered.json()).next,'/verify-email');
  const unconfirmed=await alice.post('/api/account/login',{email:aliceEmail,password:TEST_PASSWORD});
  assert.equal(unconfirmed.ok,false);
  assert.equal(f.events.workspaces,0);
  const verification=await alice.post('/api/account/verify-email',{email:aliceEmail,token:TEST_OTP});
  assert.equal(verification.status,200);
  const verified=await verification.json();
  assert.equal(verified.next,'/login');
  assert.equal(f.events.registered,0);
  await alice.login(aliceEmail);
  assert.deepEqual([f.events.registered,f.events.applied,f.events.workspaces],[1,1,1]);
  const website=await alice.visit('/dashboard/website');
  assert.equal(website.status,200);
  assert.match(await website.text(),/私人工作区已就绪/);

  const siteId=f.sites.get(verified.user.id);
  assert.ok(siteId);
  const setup={name:'合成 Staging 简历',slug:'staging-resume',contentLanguage:'en',requestId:randomUUID()};
  const created=await alice.post(ownerSetupPath,setup);
  assert.equal(created.status,200);
  assert.deepEqual(await created.json(),{state:'created',siteId,requestId:setup.requestId});
  const setupReceipt=await alice.post(ownerSetupPath+'/receipt',{requestId:setup.requestId,fingerprint:await setupFingerprint(setup)});
  assert.deepEqual(await setupReceipt.json(),{state:'created',siteId,requestId:setup.requestId});
  assert.equal(f.events.activations,1);

  const bilingual={zh:'合成环境的工作简介',en:'A synthetic staging introduction'};
  const current=await (await alice.visit(introductionPath)).json();
  const intro=prepareIntroduction(current,bilingual,randomUUID());
  const savedIntro=await alice.post(introductionPath,intro.body);
  assert.equal(savedIntro.status,200);
  assert.deepEqual((await savedIntro.json()).draft.record.translations,bilingual);

  const profile=emptyTextContent('profile');
  profile.translations.zh.name='合成甲';
  profile.translations.en.name='Synthetic Alice';
  const command=textCommand({siteId,section:'profile',requestId:randomUUID(),expectedRevision:0,content:profile});
  f.text.controls.lost=true;
  assert.equal((await alice.post(resumeTextPath+'/save',command)).status,503);
  const {content:_,...basis}=command;
  const receipt=await alice.post(resumeTextPath+'/operation',{...basis,digest:await textCommandDigest(command)});
  assert.equal(receipt.status,200);
  assert.deepEqual((await receipt.json()).snapshot.content,profile);
  assert.equal(f.text.writes,1);
  assert.deepEqual((await (await alice.visit(resumeTextPath+'/profile')).json()).content,profile);
  assert.match(await (await alice.visit('/dashboard/website')).text(),/合成 Staging 简历/);

  const previous={cookie:alice.cookies(),scope:alice.scope};
  assert.equal((await alice.post('/api/account/logout',{})).status,200);
  assert.equal((await alice.visit('/dashboard/editor','HEAD',undefined,{Cookie:previous.cookie})).headers.get('location'),'/login');
  await alice.login(aliceEmail);
  assert.notEqual(alice.scope,previous.scope);
  assert.equal(f.events.workspaces,1);
  assert.deepEqual((await (await alice.visit(introductionPath)).json()).record.translations,bilingual);
  assert.deepEqual((await (await alice.visit(resumeTextPath+'/profile')).json()).content,profile);
  assert.equal(f.drafts.get(verified.user.id).publication.state,'unpublished');

  await bob.login('user-b@example.invalid');
  const other=await (await bob.visit(resumeTextPath+'/profile')).json();
  assert.notEqual(other.siteId,siteId);
  assert.deepEqual(other.content,emptyTextContent('profile'));
  assert.equal((await bob.visit(resumeTextPath+'/profile','GET',undefined,{[workspaceScopeHeader]:alice.scope})).status,409);
  assert.equal((await bob.post(resumeTextPath+'/save',command)).status,403);
  assert.equal(f.text.writes,1);
  assert.deepEqual(f.events.external,[]);
  assert.deepEqual(f.errors,[]);
});

test('Staging fixture initializes one workspace across overlapping first logins',async t=>{
  const f=await stagingCandidateFixture();
  t.after(()=>f.mf.dispose());
  const first=newBrowser(f.mf),second=newBrowser(f.mf);
  overlapDigests(t,value=>value==='{"schema_version":1,"entries":[]}');
  await Promise.all([first.login('user-a@example.invalid'),second.login('user-a@example.invalid')]);

  const siteId=f.sites.get(f.auth.ids.A);
  assert.equal(f.events.workspaces,1);
  assert.equal(f.drafts.get(f.auth.ids.A).site_id,siteId);
  for(const browser of [first,second]){
    const response=await browser.visit(resumeTextPath+'/profile');
    assert.equal(response.status,200);
    assert.equal((await response.json()).siteId,siteId);
  }
});

test('Staging setup distinguishes an unknown request from a conflicting receipt on the same key',async t=>{
  const f=await stagingCandidateFixture();
  t.after(()=>f.mf.dispose());
  const alice=newBrowser(f.mf);
  await alice.login('user-a@example.invalid');
  const setup={name:'工作区',slug:'my-workspace',contentLanguage:'zh',requestId:randomUUID()};
  const {requestId}=setup;
  const fingerprint=await setupFingerprint(setup);
  const changed=await setupFingerprint({...setup,contentLanguage:'en'});
  const receipt=(id,digest)=>alice.post(ownerSetupPath+'/receipt',{requestId:id,fingerprint:digest});
  const created={state:'created',siteId:f.sites.get(f.auth.ids.A),requestId};

  const first=await alice.post(ownerSetupPath,setup);
  assert.equal(first.status,200);
  assert.deepEqual(await first.json(),created);
  const unknown=await receipt(randomUUID(),fingerprint);
  assert.equal(unknown.status,503);
  assert.deepEqual(await unknown.json(),{state:'unknown'});
  const conflict=await receipt(requestId,changed);
  assert.equal(conflict.status,409);
  assert.deepEqual(await conflict.json(),{state:'conflict'});
  const replay=await alice.post(ownerSetupPath,setup);
  assert.equal(replay.status,200);
  assert.deepEqual(await replay.json(),created);
  const original=await receipt(requestId,fingerprint);
  assert.equal(original.status,200);
  assert.deepEqual(await original.json(),created);
  assert.equal(f.events.activations,1);
  assert.deepEqual(f.errors,[]);
});

test('Staging fixture activates once across overlapping setup requests and preserves the winning receipt',async t=>{
  const f=await stagingCandidateFixture();
  t.after(()=>f.mf.dispose());
  const alice=newBrowser(f.mf);
  await alice.login('user-a@example.invalid');
  const siteId=f.sites.get(f.auth.ids.A);
  const commands=['first','second'].map(name=>({name,slug:`staging-${name}`,contentLanguage:'en',requestId:randomUUID()}));
  overlapDigests(t,value=>value.startsWith('ecv.owner_setup.v1\n'));
  const results=await Promise.all(commands.map(command=>alice.post(ownerSetupPath,command)));

  assert.deepEqual(results.map(response=>response.status).sort(),[200,409]);
  const winner=results.findIndex(response=>response.ok);
  const {requestId}=commands[winner];
  const created={state:'created',siteId,requestId};
  assert.deepEqual(await results[winner].json(),created);
  const receipt=await alice.post(ownerSetupPath+'/receipt',{requestId,fingerprint:await setupFingerprint(commands[winner])});
  assert.equal(receipt.status,200);
  assert.deepEqual(await receipt.json(),created);
  assert.equal(f.events.activations,1);
});

test('Staging candidate rejects a wrong project before contacting Auth and leaves other workflows closed',async t=>{
  const wrong=await stagingCandidateFixture({bindings:{USERS_PROJECT_REF:TARGET}});
  t.after(()=>wrong.mf.dispose());
  const login=await newBrowser(wrong.mf).post('/api/account/login',{email:'user-a@example.invalid',password:TEST_PASSWORD});
  assert.equal(login.status,503);
  assert.deepEqual(wrong.auth.events,[]);
  assert.deepEqual(wrong.events.external,[]);

  const unexpected=()=>{throw Error('closed function was reached');};
  const f=await stagingCandidateFixture({bindings:{USERS_PUBLICATION_MODE:'candidate',
    USERS_TEXT_RECOVERY_KEY:'a'.repeat(64),USERS_OWNER_QUALIFICATION_ACTIVITY_MODE:'owner-r3-v1'},
    serviceBindings:{USERS_PUBLICATION_RPC:unexpected}});
  t.after(()=>f.mf.dispose());
  const alice=newBrowser(f.mf);
  await alice.login('user-a@example.invalid');
  assert.equal((await alice.visit(publicationPath)).status,404);
  assert.equal((await alice.post(draftRecoveryPath,{})).status,404);
  assert.equal((await alice.post('/api/sites/owner-qualification/activity',{})).status,404);
  assert.equal((await alice.post('/api/account/recovery-otp-send',{email:'user-a@example.invalid'})).status,404);
  assert.deepEqual(f.events.external,[]);

  const rpc=createOwnerRpc({origin:target.setup,stagingCandidate:true});
  await assert.rejects(rpc.start({}),/NOT_CONFIGURED/);
  assert.throws(()=>createOwnerQualificationIngressServer({stagingCandidate:true}),/NOT_CONFIGURED/);
});
