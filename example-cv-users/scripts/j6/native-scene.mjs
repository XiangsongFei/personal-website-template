import assert from 'node:assert/strict';
import {existsSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createJ6AFoundation,installJ6ReleaseQualification} from './native-foundation.mjs';
import {j6aNativeTarget,j6aSceneId} from './native-target.mjs';
import {createJ6ASourceQualification,j6aSourcePostgrestFunctions} from '../j4/source-qualification.mjs';
import {runtime} from '../../tests/runtime.mjs';
import {issuer,literal} from '../j1-a/sql.mjs';
import {portClosed,unixRpc} from '../j1-a/target.mjs';
import {bindJ6NativeReleaseWrites} from './native-release-writes.mjs';
import {bindJ6ReleaseOwnerReads,openJ6AnonymousProjection} from './native-release-reads.mjs';
import {openJ6NativePublicIngress} from './native-public-addresses.mjs';
import {j6ReleaseWindowSql} from './release-window.mjs';
import {performJ6BrowserRelease} from '../../tests/fixtures/j6-native-browser.mjs';
import {openS49UsersWorker} from '../s49/users-worker.mjs';
import {j5PrivateWindowSql} from '../j5/private-window.mjs';
import {j5PublishedOwnerFixture} from '../../tests/fixtures/j5-published-owner.mjs';
import {createJ6Meter} from './scene-budget.mjs';
import {openJ6Journal} from './scene-evidence.mjs';

export async function runJ6Scene({run,directory,inputs,build,mode,artifact,tools,stock,candidateBase,browser,signal}){
  const owned=j6aNativeTarget(run);
  assert.equal(inputs.run,run,'J6_A_SCENE_INPUTS');
  const id=label=>j6aSceneId(run,label);
  const {sections}=inputs;
  const meter=createJ6Meter({signal});
  const charge=meter.take;
  const {record,close:closeJournal}=openJ6Journal(directory,run);
  const foundation=createJ6AFoundation({run,config:{text:join(candidateBase,'J1/01-text-publication.sql'),
    outbox:join(candidateBase,'J2/02-text-outbox.sql')},tools,stock,charge,signal,
    record:row=>{if(row.releaseClosed)record('installation',row);}});
  let source,worker,installed,window,ingress,anonymous,ownerReads,releaseWrites,gateway,opened=false,done=false;
  const proofs=[];
  const cleanup={};
  let failure;
  const attempt=async(name,action)=>{
    try{cleanup[name]=await action();}
    catch{cleanup[name]=false;}
  };
  record('build',{build,mode});
  try{
    installed=await foundation.install();
    const targetSql=body=>installed.target.queryDatabase(installed.database,body,'supabase_admin');
    const sql=body=>{charge({sql:1});return targetSql(body).trim();};
    const fixture=j5PublishedOwnerFixture({run,identity:installed.identity,sql:targetSql,charge,
      persist:event=>record('draft',event),releasePreparation:true});
    fixture.install();
    source=createJ6ASourceQualification({run,foundation:installed,tools,siteKeys:inputs.source.siteKeys,runInputs:inputs.source,
      postgrestFunctions:j6aSourcePostgrestFunctions+1,developmentBaseline:true,deferHistory:true,
      take:charge,freeze:meter.freeze,signal,persist(row){proofs.push(row);}});
    const {auth,accounts,publicKey}=await source.start();
    const origin=owned.workerOrigin;
    worker=runtime({bindings:{USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',USERS_SUPABASE_URL:new URL(issuer).origin,USERS_PUBLISHABLE_KEY:auth.publishableKey,USERS_APP_ORIGIN:origin,USERS_CURRENT_PASSWORD_POLICY:'ON',
      USERS_INTRODUCTION_MODE:'synthetic',USERS_J6_OWNER_MODE:'candidate',USERS_PUBLICATION_PUBLIC_MODE:'j6-candidate',USERS_J5_METADATA_MODE:'candidate'},
      serviceBindings:{USERS_INTRODUCTION_RPC:req=>ownerReads(req),USERS_J5_METADATA_RPC:req=>ownerReads(req),
        USERS_J6_OWNER_RPC:async req=>(await req.clone().json()).view_key==='status'?ownerReads(req):releaseWrites.fetch(req),
        USERS_J6_PUBLIC_RELEASE:req=>anonymous.fetch(req)},outboundService:req=>auth.fromWorker(req)},artifact);
    const loginCookies={};
    for(const slot of ['alice','bob']){
      const {email,password}=accounts[slot]; charge({worker:1});
      const response=await worker.dispatchFetch(origin+'/api/account/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email,password})});
      assert.equal(response.status,200,'J6_A_REAL_OWNER_LOGIN_'+slot);
      loginCookies[slot]=response.headers.getSetCookie().filter(value=>value.startsWith('__Host-ecv-users-session')).map(value=>value.split(';',1)[0]).join('; ');
      await response.body?.cancel();
    }
    const qualified=await source.qualify(inputs.source.sourceRunId);
    assert.deepEqual(qualified.owners.map(owner=>owner.uid),['alice','bob'].map(slot=>inputs.source.accounts[slot].uid));
    assert.equal(proofs.find(row=>row.observed).observed.gatesClosed,true);
    charge({rpc:1}); const denied=await unixRpc(qualified.socketPath,'j6_owner_release',{target:qualified.owners[0].siteId,view_key:'status',command:null},qualified.ownerTokens[0],'site_api');
    assert.deepEqual([denied.status,denied.body.code],[403,'42501']);
    const alice={...qualified.owners[0],token:qualified.ownerTokens[0]};
    const draftWindow=j5PrivateWindowSql({run,identity:installed.identity},qualified,{releasePreparation:true,durationSeconds:100});
    const publisher=fixture.connect(alice,qualified.socketPath);
    const draft=async(native,action,command=null)=>{
      charge({rpc:1,...(['create','save'].includes(action)?{nativeWrites:1}:action==='receipt'?{keyReads:1}:{})});
      const reply=await unixRpc(qualified.socketPath,'j5_private_workspace',{rpc_key:native,target:alice.siteId,action,command},alice.token,
        'site_api',undefined,2_001_024);
      assert.equal(reply.status,200,JSON.stringify({stage:action,status:reply.status,code:reply.body?.code,message:reply.body?.message}));
      return reply.body;
    };
    const versionRpc='j5_owner_site_version';
    const readDraft=()=>draft(versionRpc,'current');
    const [introduction1,introduction2,privateIntroduction]=inputs.introductions;
    const saveVersion=async(label)=>{
      const {basis}=await readDraft();
      const command={requestId:id(label),name:label,expected:basis};
      record('version',{state:'dispatching',requestId:command.requestId});
      const created=await draft(versionRpc,'create',command);
      assert.equal(created.state,'confirmed');
      const receipt=await draft(versionRpc,'receipt',command);
      assert.deepEqual(receipt,created);
      charge({keyReads:1});
      const persisted=sql(`SELECT EXISTS(SELECT FROM site_private.j5_site_versions
        WHERE (site_id,request_id,version_id,actor_uid,actor_sid)=(${[alice.siteId,command.requestId,created.versionId,alice.uid,alice.sid].map(literal).join(',')})
         AND request_digest=encode(extensions.digest(convert_to((${literal(JSON.stringify(command))}::jsonb)::text,'UTF8'),'sha256'),'hex'));`);
      assert.equal(persisted,'t');
      record('version',{state:'persisted',requestId:command.requestId,versionId:created.versionId});
      return created.versionId;
    };
    let v1,v2,draftOpened=false,historyArmed=false;
    try{
      await source.armHistory();historyArmed=true;
      draftOpened=true;sql(draftWindow.open);publisher.open();
      const initial=await readDraft();
      await publisher.introduction(initial,introduction1);
      for(const [section,content] of Object.entries(sections))await publisher.section(section,initial.basis.sections[section],content);
      v1=await saveVersion('first-version');
      await publisher.introduction(await readDraft(),introduction2);
      const change={requestId:id('hide-projects'),expectedRevision:0,appearance:inputs.appearance};
      record('appearance',{state:'dispatching',requestId:change.requestId});
      const changed=await draft('j5_owner_appearance','save',change);
      assert.equal(changed.state,'saved');
      charge({keyReads:1});
      assert.equal(sql(`SELECT EXISTS(SELECT FROM site_private.j5_appearance_revisions r
        WHERE (r.site_id,r.actor_uid,r.actor_sid,r.request_id,r.revision)=
          (${[alice.siteId,alice.uid,alice.sid,change.requestId].map(literal).join(',')},1)
          AND r.request_digest=encode(extensions.digest(convert_to((${literal(JSON.stringify(change))}::jsonb)::text,'UTF8'),'sha256'),'hex'));`),'t');
      record('appearance',{state:'persisted',requestId:change.requestId});
      v2=await saveVersion('second-version');
      await publisher.introduction(await readDraft(),privateIntroduction);
    }catch(error){meter.freeze();throw error;}
    finally{
      try{publisher.close();}
      finally{
        try{if(draftOpened){sql(draftWindow.close);assert.equal(sql(draftWindow.observeClosed),'t');}}
        finally{if(historyArmed)await source.retireJ6DraftHistory();}
      }
    }
    installJ6ReleaseQualification({run,foundation:installed,charge,record:row=>record('qualification-sql',row)});
    await source.reloadJ6Release();
    window=j6ReleaseWindowSql({run,identity:installed.identity},qualified);
    assert.equal(sql(window.observeClosed),'t');
    for(const mutation of ["DELETE FROM site_private.resume_text_runtime;",
      "UPDATE site_data.site_domains SET state='disabled' WHERE hostname_normalized="+literal(window.addresses[0].hostname)+";"]){
      assert.equal(sql(window.observeClosed.replace('BEGIN READ ONLY;','BEGIN;\n'+mutation)),'f');
    }
    record('closure-guards',{singletonMissingDenied:true,unexpectedDomainStateDenied:true});
    charge({publicationGrants:2});
    opened=true;
    sql(window.open);
    charge({rpc:1}); const status=await unixRpc(qualified.socketPath,'j6_owner_release',{target:qualified.owners[0].siteId,view_key:'status',command:null},qualified.ownerTokens[0],'site_api');
    assert.equal(status.status,200,JSON.stringify({status:status.status,code:status.body?.code,message:status.body?.message}));
    assert.deepEqual(status.body,{siteId:qualified.owners[0].siteId,revision:0,snapshotId:null,sourceVersionId:null,
      verifiedOrigin:'https://'+window.addresses[0].hostname});
    charge({rpc:1}); const deniedCross=await unixRpc(qualified.socketPath,'j6_owner_release',{target:qualified.owners[0].siteId,view_key:'status',command:null},qualified.ownerTokens[1],'site_api');
    assert.deepEqual([deniedCross.status,deniedCross.body.code],[403,'42501']);
    record('isolation',{closedOwnerDenied:true,crossTenantOwnerDenied:true});
    charge({rpc:1});
    const site=await unixRpc(qualified.socketPath,'j6_release_site',{target:qualified.owners[0].siteId},qualified.ownerTokens[0],'site_api');
    assert.equal(site.status,200,JSON.stringify({status:site.status,code:site.body?.code,message:site.body?.message}));
    assert.equal(site.body.site.id,qualified.owners[0].siteId);
    ownerReads=bindJ6ReleaseOwnerReads({run,socketPath:qualified.socketPath,owners:qualified.owners.map((owner,index)=>({...owner,token:qualified.ownerTokens[index]})),jwk:publicKey,take:charge});
    anonymous=await openJ6AnonymousProjection({run,foundation:installed,postgrest:tools.rest,addresses:window.addresses,take:charge,signal});
    ingress=await openJ6NativePublicIngress({run,identity:installed.identity,owners:window.addresses,observe:sql,root:owned.root,
      take:()=>charge({tls:1}),record:()=>{},dispatch:async(url,init)=>{
        charge({worker:1}); return worker.dispatchFetch(url,init);
      }});
    const send=(path,options)=>{charge({worker:1});return worker.dispatchFetch(origin+path,{redirect:'manual',...options});};
    const shell=await send('/dashboard/history',{method:'HEAD',headers:{Cookie:loginCookies.alice}});
    assert.equal(shell.status,200,'J6_WORKER_SHELL');
    const scope=shell.headers.get('x-workspace-draft-scope');
    assert.match(scope,/^[a-f0-9]{64}$/);
    const protectedReply=await send('/api/sites/publication/releases',{headers:{Cookie:loginCookies.alice,'X-Workspace-Draft-Scope':scope}});
    assert.equal(protectedReply.status,200,JSON.stringify({status:protectedReply.status,body:await protectedReply.clone().json()}));
    assert.deepEqual(await protectedReply.json(),status.body);
    assert.match(protectedReply.headers.get('cache-control'),/no-store/);
    const publicResult=await ingress.read(window.addresses[0].hostname);
    assert.equal(publicResult.status,404);
    assert.match(publicResult.headers.get('cache-control'),/no-store/);
    const different=await ingress.read(window.addresses[0].hostname,{headers:{Host:window.addresses[1].hostname}});
    assert.equal(different.status,421);
    record('ingress',{notPublished:404,hostMismatch:421,noStore:true});
    const requestHeaders={Cookie:loginCookies.alice,'X-Workspace-Draft-Scope':scope};
    const listed=await send('/api/site-versions',{headers:requestHeaders});
    assert.equal(listed.status,200,JSON.stringify({siteVersions:listed.status,code:(await listed.clone().json())?.code}));
    assert.deepEqual((await listed.json()).items.map(row=>row.id),[v2,v1]);
    const commands=[
      ['publish','initial-publication',0,v1],['publish','updated-publication',1,v2],
      ['withdraw','withdraw-publication',2,null],['publish','restore-publication',3,v1],
    ];
    assert.deepEqual(commands.map(([action,key,revision])=>({action,key,revision})),inputs.operations);
    const releaseCommands=commands.map(([action,key,publicationRevision,sourceVersionId])=>({action,requestId:id(key),publicationRevision,sourceVersionId}));
    const browserRevisions=new Set([0,2]),observedKeys=new Map();
    releaseWrites=bindJ6NativeReleaseWrites({run,socketPath:qualified.socketPath,
      owners:qualified.owners.map((owner,index)=>({...owner,token:qualified.ownerTokens[index]})),jwk:publicKey,
      plan:releaseCommands.map(command=>({siteId:alice.siteId,
        command:browserRevisions.has(command.publicationRevision)?{...command,requestId:null}:command})),take:charge,
      record(event){record('worker-write',event);if(event.state==='persisted')observedKeys.set(event.revision,event.requestId);},
      reconcile(evidence,receipt){
        charge({keyReads:1});
        const planned=releaseCommands.find(row=>row.publicationRevision===evidence.revision);
        const command={...planned,requestId:evidence.requestId};
        const canonical=`jsonb_build_object('operation','j6-public-release-v1','siteId',${literal(alice.siteId)},
          'owner',${literal(alice.uid)},'session',${literal(alice.sid)},'command',${literal(JSON.stringify(command))}::jsonb)::text`;
        return sql(`SELECT EXISTS(SELECT FROM site_private.operation_requests r
          JOIN site_private.publication_revisions p ON (p.site_id,p.operation_id)=(r.site_id,r.id)
          JOIN site_private.publication_outbox o ON (o.site_id,o.operation_id,o.publication_revision)=(r.site_id,r.id,p.publication_revision)
          WHERE (r.site_id,r.actor_auth_user_id,r.actor_session_id,r.request_id,r.payload_digest,p.publication_revision)=
            (${[alice.siteId,alice.uid,alice.sid,command.requestId,receipt.digest].map(literal).join(',')},${command.publicationRevision+1})
            AND r.state='succeeded' AND r.canonical_request=${canonical} AND r.payload_digest=
            encode(extensions.digest(convert_to(${canonical},'UTF8'),'sha256'),'hex'));`)==='t';
      }});
    const sendWorker=(view,command)=>send('/api/sites/publication/releases'+(view==='receipt'?'/receipt':''),{
      method:'POST',headers:{...requestHeaders,origin,'Content-Type':'application/json'},body:JSON.stringify({siteId:alice.siteId,...command})});
    const screenshots=join(directory,run+'-screenshots');
    mkdirSync(screenshots,{mode:0o700});
    gateway=await openS49UsersWorker({root:owned.root,auth,listenPort:Number(new URL(origin).port),makeRuntime:()=>worker,
      budget:{http(){}},recordHttp(){},recordDispatched(){},
      async dispatch(request,forward){charge({worker:1,browser:1});const response=await forward();
        const path=new URL(request.url).pathname;
        if(path==='/api/sites/publication/releases'||path==='/api/site-versions'){
          const body=await response.clone().json().catch(()=>null);
          record('browser-http',{path,method:request.method,status:response.status,code:body?.code??null});
        }
        return response;}});
    assert.equal(gateway.origin,origin);
    const publish=async(action,key,revision,sourceVersionId)=>{
      const command={action,requestId:id(key),publicationRevision:revision,sourceVersionId};
      const send=async view=>{
        const response=await sendWorker(view,command);
        return {status:response.status,body:await response.json()};
      };
      const kind=key==='initial-publication'?'chrome':key==='withdraw-publication'?'safari':null;
      if(kind){
        const proof=await performJ6BrowserRelease({kind,origin,root:owned.root,evidence:screenshots,browserBinding:browser,
          cookie:loginCookies.alice,command});
        const requestId=observedKeys.get(revision);
        assert.match(requestId,/^[a-f0-9-]{36}$/,'J6_BROWSER_PERSISTED_KEY');
        command.requestId=requestId;
        record('browser',{...proof,requestId});
      }
      const reply=await send(kind?'receipt':'submit');
      assert.equal(reply.status,200,JSON.stringify({stage:action,status:reply.status,code:reply.body?.code,message:reply.body?.message}));
      assert.equal(reply.body.state,'confirmed');
      assert.equal(reply.body.receipt.requestId,command.requestId);
      assert.equal(reply.body.receipt.pointer.revision,revision+1);
      assert.deepEqual(await send('receipt'),reply);
      assert.deepEqual(await send('submit'),reply);
      charge({keyReads:1});
      const persisted=sql(`SELECT EXISTS(SELECT FROM site_private.operation_requests r
        JOIN site_private.publication_revisions p ON (p.site_id,p.operation_id)=(r.site_id,r.id)
        JOIN site_private.publication_outbox o ON (o.site_id,o.operation_id,o.publication_revision)=(r.site_id,r.id,p.publication_revision)
        WHERE (r.site_id,r.actor_auth_user_id,r.actor_session_id,r.request_id,r.payload_digest,p.publication_revision)=
          (${[alice.siteId,alice.uid,alice.sid,command.requestId,reply.body.receipt.digest].map(literal).join(',')},${revision+1})
          AND r.state='succeeded');`);
      assert.equal(persisted,'t');
      record('release',{state:'persisted',requestId:command.requestId,revision:revision+1});
      return reply.body.receipt.pointer;
    };
    const publicBody=async(hostname,expected)=>{
      const result=await ingress.read(hostname);
      assert.equal(result.status,expected);
      assert.match(result.headers.get('cache-control'),/no-store/);
      return expected===200?result.json():null;
    };
    const [aliceHost,bobHost]=window.addresses.map(row=>row.hostname);
    const first=await publish('publish','initial-publication',0,v1);
    const original=await publicBody(aliceHost,200);
    assert.deepEqual(original.sections.introduction,introduction1);
    assert.equal(Object.keys(original.sections).length,10);
    assert.equal(original.sections.projects[0].methods.zh[0],'中文方法');
    await publicBody(bobHost,404);
    const second=await publish('publish','updated-publication',1,v2);
    assert.notEqual(second.snapshotId,first.snapshotId);
    const current=await publicBody(aliceHost,200);
    assert.deepEqual(current.sections.introduction,introduction2);
    assert.equal(Object.hasOwn(current.sections,'projects'),false);
    assert.equal(Object.keys(current.sections).length,9);
    assert.equal((await publish('withdraw','withdraw-publication',2,null)).snapshotId,null);
    await publicBody(aliceHost,404);
    assert.equal((await publish('publish','restore-publication',3,v1)).snapshotId,first.snapshotId);
    const recovered=await publicBody(aliceHost,200);
    assert.deepEqual(recovered.sections,original.sections);
    assert.equal(recovered.publicationRevision,4);
    assert.equal(sql("SELECT count(*) FROM site_private.j6_release_material;"),'2');
    assert.deepEqual(releaseWrites.pending(),[]);
    releaseWrites.freeze();
    signal?.throwIfAborted();
    record('result',{lifecycleRevisions:4,immutablePublicVersions:2,allTenColumns:true,foreignSiteAbsent:true,
      privateDraftNeverPublished:true,hiddenProjects:true});
    done=true;
  }catch(error){
    failure=error;
  }finally{
    meter.freeze();
    releaseWrites?.freeze();
    await attempt('publicIngress',()=>ingress?ingress.close().then(()=>true):true);
    await attempt('anonymous',()=>anonymous?anonymous.close().then(()=>true):true);
    await attempt('worker',async()=>{if(gateway)return gateway.close();await worker?.dispose();return true;});
    await attempt('release',()=>{
      if(!opened)return true;
      charge({sql:2,safetyMutations:1});
      installed.target.queryDatabase(installed.database,window.close,'supabase_admin');
      return installed.target.queryDatabase(installed.database,window.observeClosed,'supabase_admin').trim()==='t';
    });
    await attempt('source',()=>source?source.close():true);
    await attempt('foundation',()=>foundation.close(done&&Object.values(cleanup).every(Boolean)));
    await attempt('listeners',async()=>(await Promise.all([owned.workerPort,owned.authPort].map(portClosed))).every(Boolean));
    const targetRemoved=!existsSync(owned.root);
    try{
      const verified=Object.values(cleanup).every(Boolean)&&cleanup.foundation?.verified===true;
      record('retirement',{verified,targetRemoved,checks:cleanup,usage:meter.snapshot()});
      if(!failure)assert.ok(done&&verified&&targetRemoved&&!signal?.aborted,'J6_A_SCENE_INCOMPLETE');
    }finally{closeJournal();}
  }
  if(failure)throw failure;
}
