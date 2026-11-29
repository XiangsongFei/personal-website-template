import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {introductionRuntime} from '../fixtures/introduction-rpc.mjs';
import {privateAssetsFixture} from '../fixtures/private-assets.mjs';
import {TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {runtime as createWorker} from '../runtime.mjs';
import {modeledJointBrowserHttp} from '../../scripts/s49/budget.mjs';
import {s49BindingManifest} from '../../scripts/s49/binding-manifest.mjs';
import {openS49Browser} from '../../scripts/s49/browser.mjs';
import {setupJointPortrait,editProjectsWithImage,verifyJointPreviewChrome,verifyJointPreviewSafari} from '../../scripts/s49/joint-preview-browser.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';

const evidence=process.env.S49_EVIDENCE;
if(evidence)mkdirSync(evidence,{recursive:true,mode:0o700});
const textRpc=[];
const runtime=await introductionRuntime({receiptRecovery:true,combinedText:true,batchedPreview:true,
  onRpc:name=>textRpc.push(name),makeRuntime:options=>options,
  privateAssets:({textFixture,...options})=>privateAssetsFixture({...options,projectIdsFor:textFixture.projectIds})});
let chrome,safari,worker,closed,loginProtected,throughProjects;
function measuredBrowserTraffic(){
  const hits=Object.groupBy(runtime.assetFixture.hits,({method,path})=>
    path.endsWith('/content')?'content':method==='GET'?'catalog':path.endsWith('/reference')?'reference':'upload');
  return {workerHttp:observed.length,auth:runtime.auth.events.length,textRpc:textRpc.length,
    assets:Object.fromEntries(Object.entries(hits).map(([key,values])=>[key,values.length]))};
}
const observed=[];
const root=mkdtempSync(join(realpathSync(tmpdir()),'ecv-s49-joint-rehearsal-'));
try{
  worker=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},
    recordHttp:entry=>observed.push(entry),recordDispatched(){},authorizeTextRpc(){},
    makeRuntime:options=>createWorker({...runtime.mf,bindings:{...runtime.mf.bindings,USERS_APP_ORIGIN:options.bindings.USERS_APP_ORIGIN}}),
  });
  const {origin}=worker;
  chrome=await openS49Browser({kind:'chrome',origin,evidence});
  await chrome.login({email:'user-a@example.invalid',password:TEST_PASSWORD});
  await chrome.ready('return !!document.querySelector(".dashboard")');
  loginProtected=observed.length+runtime.auth.events.length;
  const site=runtime.assetFixture.sites.get(runtime.auth.ids.A);
  const projects=await editProjectsWithImage(chrome,({projects,image})=>{
    assert.deepEqual(runtime.textFixture.projectIds(site.siteId),projects);
    if(image)return {asset:site.references['project:'+projects.at(-1)],revision:site.revision};
  });
  await setupJointPortrait(chrome);
  throughProjects=modeledJointBrowserHttp(measuredBrowserTraffic());
  safari=await openS49Browser({kind:'safari',origin,evidence});
  await safari.native.setCookies((await chrome.native.cookies()).filter(cookie=>cookie.name.startsWith('__Host-ecv-users-session')));
  await verifyJointPreviewSafari(safari,projects);
  await verifyJointPreviewChrome(chrome,projects);
  assert.equal(site.references.avatar,undefined);
}finally{
  try{await safari?.close();}
  finally{
    try{await chrome?.close();}
    finally{
      closed=await worker?.close();
      rmSync(root,{recursive:true,force:true});
    }
  }
}
assert.ok(closed);
assert.ok(!observed.some(row=>row.route==='local_failure'));
const measured=measuredBrowserTraffic();
const result={mode:'synthetic',jointDriver:'PASS',chrome:chrome.native.info,safari:safari.native.info,
  ...measured,batchedCollections:textRpc.filter(name=>name==='read_resume_text_preview').length,loginProtected,
  previewProtected:modeledJointBrowserHttp(measured)-throughProjects,
  loopbackListenerClosed:true,binding:s49BindingManifest()};
if(evidence)writeFileSync(join(evidence,'receipt.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify(result));
