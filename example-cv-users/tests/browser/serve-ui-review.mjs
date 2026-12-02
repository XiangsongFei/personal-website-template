// Browser review uses the actual Worker build with in-memory test services.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {openS49Browser} from '../../scripts/s49/browser.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {fixturePdf,fixturePng,privateAssetsFixture} from '../fixtures/private-assets.mjs';
import {introductionRuntime} from '../fixtures/introduction-rpc.mjs';
import {aiFixture} from '../fixtures/ai-assistant.mjs';
import {TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {runtime} from '../runtime.mjs';

const [state='normal',artifact='dist',flag]=process.argv.slice(2);
assert.ok(['normal','native','restored'].includes(state)&&[undefined,'--check'].includes(flag));
const directory=resolve(artifact);
const root=mkdtempSync(join(tmpdir(),'example-cv-ui-review-'));
const email='user-a@example.invalid';
let browser,server,fixture;
const closeSignal=new AbortController();
for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>closeSignal.abort());
try{
  server=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},
    recordHttp(){},recordDispatched(){},makeRuntime({bindings}){
      const localOrigin=bindings.USERS_APP_ORIGIN;
      const referenceOrigin=state==='normal'?'https://admin.example-cv.com':localOrigin;
      const pending=state==='normal'?aiFixture({origin:referenceOrigin,production:true,artifact:directory}):
        introductionRuntime({origin:localOrigin,receiptRecovery:true,combinedText:true,
          privateAssets:privateAssetsFixture,makeRuntime:options=>runtime({...options,https:false},directory)});
      return {ready:pending.then(value=>{fixture=value;return value.mf.ready;}),dispose:async()=>{await (await pending).mf.dispose();},
        async dispatchFetch(target,init){
          const url=new URL(target),headers=new Headers(init.headers);
          if(headers.get('origin')===url.origin)headers.set('origin',referenceOrigin);
          return (await pending).mf.dispatchFetch(referenceOrigin+url.pathname+url.search,{...init,headers});
        }};
    }});
  browser=await openS49Browser({kind:'chrome',origin:server.origin,headed:flag!=='--check'});
  await browser.login({email,password:TEST_PASSWORD});
  await browser.native.navigate('/dashboard/files');
  if(state==='normal'){
    await browser.attach('选择头像',fixturePng,'Synthetic portrait.png','image/png');
    await browser.attach('选择文件',await fixturePdf(),'Synthetic résumé.pdf','application/pdf','pdf-zh');
  }else{
    await browser.attach('上传头像',fixturePng,'Synthetic portrait.png','image/png','avatar');
    await browser.selectFile('Synthetic portrait.png','avatar');
    await browser.attach('上传文件',await fixturePdf(),'Synthetic résumé.pdf','application/pdf','pdf-zh');
    await browser.selectFile('Synthetic résumé.pdf','pdf-zh');
    await browser.ready('return document.querySelector(\'[data-media-slot="pdf-zh"]\')?.dataset.assetId;');
    if(state==='restored'){
      fixture.assetFixture.controls.readOnly=true;
      await browser.native.reload();
      await browser.ready('return /只读|read-only/.test(document.querySelector(".media-native-note")?.textContent??"");');
    }
  }
  await browser.ready('return document.querySelectorAll(".media-directory .media-file-list li").length===2;');
  console.log(JSON.stringify({state,origin:server.origin,synthetic:true,data:'in-memory',expiresInMinutes:flag==='--check'?0:20}));
  if(flag!=='--check'){
    await wait(20*60_000,undefined,{signal:closeSignal.signal}).catch(error=>{if(error.name!=='AbortError')throw error;});
  }
}finally{
  try{await browser?.close();}
  finally{try{if(server)assert.ok(await server.close());}
  finally{rmSync(root,{recursive:true});}}
}
