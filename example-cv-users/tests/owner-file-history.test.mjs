import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {fileHistoryRequest,resolveFileHistory,readFileSlotSnapshot} from '../lib/assets/owner-file-history.ts';
import {readOwnerReferenceCall,readOwnerReferenceReply} from '../lib/assets/owner-reference-contract.ts';
import {readOwnerFileHistory} from '../lib/history/owner-file-history-client.ts';
import {readPinnedHistoryFile} from '../lib/history/pinned-file.mjs';
import {managedTransport,managedOrigin} from '../lib/site/managed-product.ts';
import {TARGET} from '../lib/config.ts';
const id=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const A=id(1),B=id(2),siteA=id(6),siteB=id(7);
const v1=Uint8Array.of(1,2,3),v2=Uint8Array.of(9,8,7);
const digest=b=>createHash('sha256').update(b).digest('hex');
const makeFile=(i,bytes,slot='avatar',kind='avatar')=>({slot,assetId:id(100+i),
 nativeVersion:id(200+i),objectVersion:id(300+i),size:bytes.length,sha256:digest(bytes),kind,
 displayName:'fixture-'+i+(kind.startsWith('pdf')?'.pdf':'.png')});
const version=(site,revision,files)=>({siteId:site,revision,files});
const scopeA='synthetic-password-session-a',scopeB='synthetic-password-session-b';
const signal=()=>new AbortController().signal;
const response=(data,scope)=>Response.json(data,{headers:{'X-Workspace-Draft-Scope':scope}});
const fileResponse=(bytes,file,scope)=>new Response(bytes,{headers:{'content-type':file.kind.startsWith('pdf')?'application/pdf':'image/png','x-workspace-draft-scope':scope,
 'x-asset-native-version':file.nativeVersion,'x-asset-object-version':file.objectVersion}});
const server=(site,files)=>async rev=>resolveFileHistory(rev,async()=>({siteId:site,revision:files.length}),async n=>version(site,n,files[n-1]));
test('B04: after PNG and PDF v2, the history client requests exact v1 and verifies original bytes',async()=>{
 for(const [slot,kind] of [['avatar','avatar'],['pdf-zh','pdf-zh']]){
   const old=makeFile(1,v1,slot,kind),current=makeFile(2,v2,slot,kind);
   const history=await readOwnerFileHistory(1,scopeA,signal(),async (url,options)=>{
     assert.equal(options.headers['X-Workspace-Draft-Scope'],scopeA);
     return response(await server(siteA,[[old],[current]])(fileHistoryRequest(url)),scopeA);
   });
   const file=history.content.files[0];
   assert.deepEqual(file.pin,{assetId:old.assetId,objectVersion:old.objectVersion,size:old.size,sha256:old.sha256});
   const bytes=await readPinnedHistoryFile(file,{scope:scopeA,fetch:async (url,options)=>{
     assert.equal(url,'/api/files/'+old.assetId+'/content');
     assert.equal(options.headers['x-asset-expected-native-version'],old.nativeVersion);
     assert.equal(options.headers['x-asset-expected-object-version'],old.objectVersion);
     return fileResponse(v1,old,scopeA);
   }});
   assert.deepEqual(new Uint8Array(await bytes.arrayBuffer()),v1);
   await assert.rejects(readPinnedHistoryFile(file,{scope:scopeA,fetch:async()=>fileResponse(v2,current,scopeA)}),/HISTORY_FILE_UNAVAILABLE/);
   await assert.rejects(readPinnedHistoryFile(file,{scope:scopeA,fetch:async()=>fileResponse(v2,old,scopeA)}),/HISTORY_FILE_UNAVAILABLE/);
 }
});
test('wrong Site, revision, duplicate slot, invalid pins or unexpected fields fail closed',async()=>{
 const old=makeFile(1,v1), valid=version(siteA,1,[old]);
 for(const row of [{...valid,siteId:siteB},{...valid,revision:2},{...valid,files:[old,old]},
   {...valid,files:[{...old,objectVersion:null}]},{...valid,files:[{...old,size:65537}]},
   {...valid,files:[{...old,kind:'pdf-zh'}]},{...valid,files:[{...old,path:'should-never-be-returned'}]}]){
   assert.throws(()=>readFileSlotSnapshot(row,1,siteA),err=>[400,503].includes(err.status));
 }
 const rev2=()=>Promise.resolve({siteId:siteA,revision:2,files:[makeFile(2,v2)]});
 await assert.rejects(resolveFileHistory(1,async()=>({siteId:siteA,revision:2}),rev2),err=>err.status===503);
});
test('A and B have independent revision numbers; foreign scope and foreign file read are rejected',async()=>{
 const old=makeFile(1,v1),other=makeFile(6,v2);
 const a=await readOwnerFileHistory(1,scopeA,signal(),async()=>response(await server(siteA,[[old]])(1),scopeA));
 const b=await readOwnerFileHistory(1,scopeB,signal(),async()=>response(await server(siteB,[[other]])(1),scopeB));
 assert.notEqual(a.content.files[0].pin.assetId,b.content.files[0].pin.assetId);
 await assert.rejects(readOwnerFileHistory(1,scopeB,signal(),async()=>response(await server(siteA,[[old]])(1),scopeA)));
 await assert.rejects(readPinnedHistoryFile(a.content.files[0],{scope:scopeB,fetch:async()=>new Response(null,{status:404})}));
});
test('empty, removed, latest and exact selections have separate semantics; no malformed paths',async()=>{
 let calls=0;
 const empty=await resolveFileHistory('latest',async()=>({siteId:siteA,revision:0}),async()=>{calls++;});
 assert.equal(calls,0);assert.equal(empty.revision,0);
 assert.deepEqual((await server(siteA,[[makeFile(1,v1)],[]])('latest')).files,[]);
 await assert.rejects(server(siteA,[[makeFile(1,v1)]])(2),err=>err.status===404);
 for(const x of ['0','01','1/','%31','-1','9007199254740992','1.0'])assert.equal(fileHistoryRequest('/api/files/history/'+x),undefined);
 const ac=new AbortController();ac.abort();
 await assert.rejects(readOwnerFileHistory(1,scopeA,ac.signal,async()=>assert.fail('aborted read reached network')));
});
test('two authenticated sessions use existing signed Owner dispatcher, no production history policy or unsigned fallback',async()=>{
 const token=(uid,sid)=>['e30',Buffer.from(JSON.stringify({sub:uid,session_id:sid,iat:20,iss:managedOrigin+'/auth/v1',
   aud:'authenticated',role:'authenticated'})).toString('base64url'),'signature'].join('.');
 let calls=0;
 const previous=globalThis.fetch;
 globalThis.fetch=async (url,init)=>{
   calls++; assert.equal(url,managedOrigin+'/rest/v1/rpc/ecv_account_text_v1');
   const {payload,proof}=JSON.parse(init.body);
   assert.match(proof,/^[a-f0-9]{64}$/);
   const q=JSON.parse(payload);
   assert.deepEqual(q.args,{action:'history',args:{revision:1}});assert.equal(q.op,'owner_file_reference');
   assert.equal(q.project,TARGET);assert.equal(q.sid,q.uid===A?id(20):id(21));
   return Response.json(q.uid===A?version(siteA,1,[makeFile(1,v1)]):version(siteB,1,[]));
 };
 try{
   const routine=managedOrigin+'/rpc/owner_file_reference';
   const request=(who,sid,args={action:'history',args:{revision:1}})=>({method:'POST',signal:signal(),redirect:'manual',
     headers:{Authorization:'Bearer '+token(who,sid),'content-type':'application/json'},body:JSON.stringify(args)});
   const off=managedTransport('sb_publishable_fixture','a'.repeat(64),{ownerFiles:true});
   assert.equal((await off.fetch(routine,request(A,id(20)))).status,503);assert.equal(calls,0);
   const managed=managedTransport('sb_publishable_fixture','a'.repeat(64),{ownerFiles:true,ownerFileHistory:true});
   assert.equal((await (await managed.fetch(routine,request(A,id(20)))).json()).files[0].assetId,id(101));
   assert.equal((await (await managed.fetch(routine,request(B,id(21)))).json()).siteId,siteB);
   assert.equal((await managed.fetch(routine,request(A,id(20),{action:'history',args:{revision:1,siteId:siteB}}))).status,503);
   assert.equal(calls,2);
 }finally{globalThis.fetch=previous;}
 const call=readOwnerReferenceCall({action:'history',args:{revision:1}});
 assert.throws(()=>readOwnerReferenceReply(version(siteA,2,[]),call));
});
test('actual history page keeps J5/production gate and uses established file view, separate from samples',async()=>{
 const [page,workspace,component,worker,prior,files]=await Promise.all(['app/dashboard/history/page.tsx',
  'app/_components/history-workspace.tsx','app/_components/owner-file-history.tsx','worker/index.ts',
  'lib/site/draft-metadata-server.ts','lib/assets/server.ts'].map(p=>readFile(new URL('../'+p,import.meta.url),'utf8')));
 assert.match(page,/siteVersions=\{context.draftMetadata\}/);
 assert.match(page,/privateFileVersions=\{!tab&&context.ownerFileHistory\?<OwnerFileHistory/);
 assert.match(workspace,/tab==='versions'&&!publicationOnly&&!accountEnded&&privateFileVersions/);
 assert.match(component,/NamedHistoryFileScope.Provider value=\{scope\}/);
 assert.match(component,/<ContentView key=\{result.revision\} content=\{result.content\}/);
 assert.match(component,/<HistorySamples.Provider value=\{false\}><NamedHistoryFileScope.Provider/);
 assert.doesNotMatch(component,/historyExample|sampleMedia/);
 assert.match(worker,/pagePath==='\/dashboard\/history'&&!!user\?\.passwordPurpose&&ownerFileHistoryEnabled/);
 assert.match(prior,/env.USERS_MODE==='production'&&env.USERS_PROJECT_REF===TARGET&&env.USERS_J5_METADATA_MODE==='owner-v1'/);
 assert.doesNotMatch(prior,/ownerFileHistory|USERS_PRIVATE_FILE_R2|USERS_OWNER_FILE_MANAGED_MODE/);
 assert.match(files,/return nativeOwnerFilesEnabled\(env\)&&fileHistoryModeEnabled\(env\)/);
 assert.match(files,/USERS_J5_METADATA_MODE==='managed-history-v1'/);
 assert.match(files,/USERS_OWNER_DRAFT_METADATA_RPC===undefined&&env.USERS_J5_METADATA_RPC===undefined/);
 assert.match(files,/return draftMetadataEnabled\(env\)/);
});
