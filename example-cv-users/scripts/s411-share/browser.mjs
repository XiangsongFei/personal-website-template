import assert from 'node:assert/strict';
import {join} from 'node:path';
import {lstatSync,readFileSync,unlinkSync} from 'node:fs';
import {openS49Browser} from '../s49/browser.mjs';
import {freeLocalPort,startS49Child,stopS49Child,localSocketClosed} from '../s49/native-services.mjs';
import {setTimeout as wait} from 'node:timers/promises';
import {recipientSharePath,shareTokenPattern,tokenDigest} from '../../lib/pdf-share/contract.ts';
import {assetId} from '../../lib/assets/contract.ts';
import {hash} from './scenarios.mjs';

const panel='.pdf-share-owner';
const documentPanel='.pdf-share-receiver';
const dialog='dialog[open]';
const canvas='return [...document.querySelectorAll("dialog[open] canvas")].some(c=>!c.hidden&&c.width>0&&c.height>0);';
const fileRow=`
  return [...document.querySelectorAll(arguments[0]+" li")]
    .filter(e=>e.querySelector('strong')?.textContent.startsWith(arguments[1])&&
      (!arguments[2]||e.textContent.includes(arguments[2])))
    .flatMap(e=>[...e.querySelectorAll('button')])
    .find(b=>b.textContent.trim()===arguments[3]&&!b.disabled&&b.getClientRects().length);
`;

async function button(browser,label,scope='body'){
  await browser.ready('return [...(document.querySelector(arguments[0])?.querySelectorAll("button")??[])].some(e=>e.textContent.trim()===arguments[1]&&!e.disabled&&e.getClientRects().length);',scope,label);
  await browser.exec(`for(const e of document.querySelectorAll('[data-driver-button]')) delete e.dataset.driverButton;
    [...document.querySelector(arguments[0]).querySelectorAll('button')]
      .find(e=>e.textContent.trim()===arguments[1]&&!e.disabled&&e.getClientRects().length).dataset.driverButton='1';`,scope,label);
  await browser.native.pointerClick('[data-driver-button]');
}

async function rowButton(browser,caption,name,marker){
  await browser.ready('return Boolean((function(){'+fileRow+'}).apply(null,arguments));',panel,name,marker,caption);
  await browser.exec(`for(const e of document.querySelectorAll('[data-driver-button]')) delete e.dataset.driverButton;
    (function(){${fileRow}}).apply(null,arguments).dataset.driverButton='1';`,panel,name,marker,caption);
  await browser.native.pointerClick('[data-driver-button]');
}

async function setField(browser,selector,value){
  await browser.ready('return !!document.querySelector(arguments[0]);',selector);
  await browser.exec(`
    const e=document.querySelector(arguments[0]);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,arguments[1]);
    e.dispatchEvent(new Event('input',{bubbles:true}));
    e.dispatchEvent(new Event('change',{bubbles:true}));`,selector,value);
}

async function copyChrome(browser,link){
  await browser.exec('void navigator.clipboard.readText().catch(()=>{}).finally(()=>{window.shareClipboardReady=true});');
  await button(browser,'复制链接',dialog);
  await browser.ready('return document.querySelector(arguments[0]).textContent.includes("已复制");',dialog);
  await browser.exec('void navigator.clipboard.readText().then(value=>{window.copiedShare=value;});');
  await browser.ready('return typeof window.copiedShare==="string";');
  assert.ok(await browser.exec(`const same=window.copiedShare===arguments[0];
    delete window.copiedShare; void navigator.clipboard.writeText('');return same;`,link),'actual Chrome clipboard copy');
}

async function safariDownloadedBlob(browser,name){
  await browser.exec(`
    const original=URL.createObjectURL,click=HTMLAnchorElement.prototype.click;
    URL.createObjectURL=function(bytes){
      const address=original.call(this,bytes);
      if(bytes instanceof Blob&&bytes.type==='application/pdf'){
        window.acceptedBlob={size:bytes.size,digest:bytes.arrayBuffer().then(data=>crypto.subtle.digest('SHA-256',data))
          .then(hash=>[...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join(''))};
      }
      return address;
    };
    HTMLAnchorElement.prototype.click=function(){
      if(!this.href.startsWith('blob:')||!window.acceptedBlob)return click.call(this);
      const name=this.download,size=window.acceptedBlob.size;
      void window.acceptedBlob.digest.then(sha256=>{window.downloadedShare={name,sha256,bytes:size};});
      URL.createObjectURL=original;HTMLAnchorElement.prototype.click=click;
    };
  `);
  await button(browser,'Download PDF',documentPanel);
  await browser.ready('return window.downloadedShare?.name===arguments[0];',name);
  return browser.exec(`const result=window.downloadedShare;delete window.acceptedBlob;delete window.downloadedShare;return result;`);
}

async function safariDownload(browser,file,directory,{signal,requireDisk=false,onDisk,afterSave,expectLocalDownloadPrompt=false}){
  if(!directory)return {data:await safariDownloadedBlob(browser,file.name),osSaveObserved:false,
    reason:'dedicated Safari download directory not configured'};
  const name=file.name;
  assert.match(name,/^[\p{L}\p{N} ._-]+[.]pdf$/u);
  const path=join(directory,name);
  function fileStatus(){
    try{
      const st=lstatSync(path);
      assert.ok(st.isFile()&&!st.isSymbolicLink()&&st.uid===process.getuid());
      return st;
    }catch(error){if(error.code==='ENOENT')return null;throw error;}
  }
  assert.equal(fileStatus(),null,'dedicated download filename must be unused');
  try{
    await button(browser,'Download PDF',documentPanel);
    for(let attempt=0;attempt<40;attempt++){
      if(fileStatus()?.size===file.bytes.length){
        const contents=readFileSync(path);
        const sha256=hash(contents);
        assert.equal(sha256,file.sha256,'Safari disk file differs from pinned Storage bytes');
        const data={name,bytes:contents.length,sha256};
        onDisk?.(data);
        if(afterSave){
          await afterSave();
          assert.deepEqual(readFileSync(path),contents,'A valid system copy remains after revocation');
        }
        return {data,osSaveObserved:true};
      }
      if(expectLocalDownloadPrompt){
        try{await browser.exec('return true;');}
        catch(error){
          if(!error.message.includes('"error":"unexpected alert open"'))throw error;
          await browser.native.acceptLocalDownloadPrompt();
        }
      }
      await wait(250,undefined,{signal});
    }
    assert.equal(requireDisk,false,'Safari produced no file in the dedicated location');
    return {data:await safariDownloadedBlob(browser,name),osSaveObserved:false,reason:'Safari produced no file in the dedicated location'};
  }finally{if(fileStatus())unlinkSync(path);}
}

export async function openShareBrowserSuite({origin,recipientOrigin,chromeOwner,root,output,screenshots,cleanupTasks,signal,save,commands,accountSwitch,safariDownloadDirectory,finalEvidence=false,networkAudit,recordToken,playwrightModule,localDownloadPrompt=false}){
  const port=await freeLocalPort();
  const safariDriver='http://127.0.0.1:'+port;
  const driver=startS49Child('/usr/bin/safaridriver',['--port',String(port)],
    {cwd:root,env:{PATH:'/usr/bin:/bin'},path:join(output,'safaridriver.log')});
  cleanupTasks.push(async()=>{
    await stopS49Child(driver);
    assert.ok(await localSocketClosed({host:'127.0.0.1',port}));
    save('safariListenerClosed',true);
  });
  for(let i=0;i<50&&await localSocketClosed({host:'127.0.0.1',port});i++)await wait(100,undefined,{signal});
  assert.equal(await localSocketClosed({host:'127.0.0.1',port}),false,'native Safari driver ready');
  const versions=chromeOwner?{chrome:chromeOwner.native.info}:{};
  async function readObservedCommand(after,match){
    for(let i=0;i<100;i++){
      const result=commands.slice(after).find(row=>match(row.command));
      if(result)return result;
      await wait(100,undefined,{signal});
    }
    throw Error('BROWSER_SHARE_COMMAND_NOT_OBSERVED');
  }
  async function inBrowser(kind,asOwner,callback){
    if(asOwner)assert.ok(chromeOwner,'Share Owner browser is required');
    if(kind==='chrome'&&asOwner)return callback(chromeOwner);
    const browser=await openS49Browser({kind,origin:asOwner?origin:recipientOrigin,evidence:screenshots,safariDriver,networkAudit,playwrightModule,expectLocalDownloadPrompt:kind==='safari'&&localDownloadPrompt});
    versions[kind]=browser.native.info;
    try{
      if(asOwner){
        await browser.native.viewport({width:390,height:840});
        await browser.native.setCookies(await chromeOwner.native.cookies());
        await browser.exec("localStorage.setItem('example-cv-users:locale','en');");
      }else{
        await browser.native.viewport({width:390,height:840});
        assert.deepEqual(await browser.native.cookies(),[],'anonymous browser context');
      }
      const result=await callback(browser);
      save('browserVersions',versions);
      return result;
    }finally{await browser.close();}
  }
  return {
    create(kind,file,choice){
      return inBrowser(kind,true,async browser=>{
        const en=kind==='safari';
        await browser.native.navigate('/dashboard/shares?asset='+file.id);
        await browser.ready('return document.querySelector(".pdf-share-selection")?.textContent.includes(arguments[0]);',file.name);
        await button(browser,en?'New share':'创建分享',panel);
        assert.equal(await browser.exec('return document.querySelector("#share-file")?.value;'),file.id);
        if(choice.calendar){
          const end=new Date(Date.now()+48*3600_000);
          const value=end.toISOString().slice(0,16);
          await button(browser,en?'Specific date and time':'指定日期和时间',dialog);
          await button(browser,'UTC',dialog);
          await setField(browser,dialog+' input[type=datetime-local]',value);
        }else if(choice.days)await button(browser,en?choice.days+(choice.days===1?' day':' days'):choice.days+' 天',dialog);
        else {
          await button(browser,en?'Custom duration':'自定义时长',dialog);
          await setField(browser,dialog+' input[type=number]',String(choice.minutes/60));
        }
        await setField(browser,dialog+' input[maxlength="120"]',choice.memo);
        await browser.screenshot('owner-expiry');
        const after=commands.length;
        await button(browser,en?'Create share':'确认创建',dialog);
        const {command,payload,status,cache}=await readObservedCommand(after,input=>input.action==='create'&&input.assetId===file.id);
        assert.equal(status,200,'browser create '+kind+' '+JSON.stringify(command.expiry));
        assert.equal(command.assetId,file.id);
        assert.equal(command.version,file.nativeVersion);
        await browser.ready('return Boolean(document.querySelector(".pdf-share-copy")?.value);');
        const link=await browser.exec('return document.querySelector(".pdf-share-copy").value;');
        const url=new URL(link);
        assert.equal(url.origin,recipientOrigin);
        assert.equal(url.pathname,recipientSharePath);
        const token=url.hash.slice(1);
        assert.ok(shareTokenPattern.test(token));
        assert.equal(await tokenDigest(token),command.digest);
        recordToken?.(token);
        if(kind==='chrome')await copyChrome(browser,link);
        await button(browser,en?'Done':'完成',dialog);
        return {actor:file.actor,file,token,input:command,response:{status,headers:{'cache-control':cache},json:()=>payload}};
      });
    },
    async replaceReference(kind,file){
      return inBrowser(kind,true,async browser=>{
        await browser.native.navigate('/dashboard/files');
        await browser.selectFile(file.name,file.kind);
        const selected='return [...document.querySelectorAll("[data-media-slot]")].some(slot=>slot.dataset.mediaSlot===arguments[0]&&slot.dataset.assetId===arguments[1]);';
        await browser.ready(selected,file.kind,file.id);
        await browser.native.reload();
        await browser.ready(selected,file.kind,file.id);
      });
    },
    receive(kind,link,{locale,previewOnly=false,revoke}){
      return inBrowser(kind,false,async browser=>{
        await browser.native.navigate(recipientSharePath+'#'+link.token);
        await browser.ready('return document.querySelector(".pdf-share-document strong")?.textContent===arguments[0];',link.file.name);
        const secrets=await browser.exec(`
          const key=arguments[0];
          return {fragment:location.hash,privateUI:!!document.querySelector('.dashboard,.auth-screen,iframe,embed,object'),
            storage:[...Object.values(localStorage),...Object.values(sessionStorage)].some(v=>v.includes(key)),
            external:performance.getEntriesByType('resource').some(e=>new URL(e.name).origin!==location.origin&&!e.name.startsWith('blob:')),
            referrer:document.referrer,reportedResource:performance.getEntriesByType('resource').some(e=>e.name.includes(key)),
            serviceWorker:!!navigator.serviceWorker?.controller};`,link.token);
        assert.deepEqual(secrets,{fragment:'',privateUI:false,storage:false,external:false,referrer:'',reportedResource:false,serviceWorker:false});
        save(kind+'RecipientPrivacy',secrets);
        const en=locale==='en';
        await button(browser,en?'English':'中文',documentPanel);
        await button(browser,en?'View PDF':'查看 PDF',documentPanel);
        await browser.ready(canvas);
        await browser.screenshot(link.file.kind+'-recipient-pdf');
        await browser.native.escape();
        await browser.ready('return !document.querySelector("dialog[open]");');
        if(previewOnly)return;
        if(kind==='safari'){
          let retryDenied;
          const checkRevocation=revoke?async()=>{
            await revoke();
            await button(browser,'Download PDF',documentPanel);
            await browser.ready('return !document.querySelector(".pdf-share-document")&&!document.querySelector("dialog[open]");');
            retryDenied=true;
            await browser.screenshot('download-after-revocation');
          }:undefined;
          const {data,osSaveObserved,reason}=await safariDownload(browser,link.file,safariDownloadDirectory,
            {signal,requireDisk:finalEvidence,expectLocalDownloadPrompt:localDownloadPrompt,afterSave:finalEvidence?checkRevocation:undefined,
              onDisk:finalEvidence?proof=>save('safariDiskSave',proof):undefined});
          if(!finalEvidence)await checkRevocation?.();
          save('safariDownloadBoundary',{serverBytes:true,downloadBlob:true,osSaveObserved,...(reason?{reason}:{}),
            ...(retryDenied?{retryDenied}:{}),...(finalEvidence?{testCopyRemoved:true,...(retryDenied?{copyRetainedAfterRevoke:true}:{})}:{}),
            name:data.name,bytes:data.bytes,sha256:data.sha256});
          return data;
        }
        const data=await browser.native.privateDownload(en?'Shared résumé':'分享的简历',undefined,en?'Download PDF':'下载 PDF',documentPanel);
        const observed={name:data.name,sha256:hash(data.bytes),bytes:data.bytes.length};
        await browser.native.reload();
        await browser.ready('return !document.querySelector(".pdf-share-document")&&location.hash==="";');
        return observed;
      });
    },
    revoke(kind,link){
      return inBrowser(kind,true,async browser=>{
        const en=kind==='safari';
        await browser.native.navigate('/dashboard/shares');
        const label=en?'Revoke':'撤销';
        await rowButton(browser,label,link.file.name,link.share.memo);
        const after=commands.length;
        await button(browser,en?'Revoke share':'确认撤销',dialog);
        const {command,payload,status}=await readObservedCommand(after,input=>input.action==='revoke'&&input.shareId===link.share.shareId);
        assert.deepEqual([status,command.action,command.shareId,payload.state,payload.changed],
          [200,'revoke',link.share.shareId,'committed',true]);
        await browser.ready('return [...document.querySelectorAll(".pdf-share-list li")].some(row=>row.textContent.includes(arguments[0])&&row.querySelector("[data-state=revoked]"));',link.share.memo);
        assert.ok(await browser.exec('return !document.querySelector(".pdf-share-copy");'),'no active token in screenshot');
        await browser.screenshot('owner-revoked');
        return {...payload.share,revokeKey:command.key};
      });
    },
    revoked(kind,link){
      return inBrowser(kind,false,async browser=>{
        await browser.native.navigate(recipientSharePath+'#'+link.token);
        await browser.ready(`return document.querySelector(arguments[0])?.textContent.includes('此分享已过期或被撤销。')||
          document.querySelector(arguments[0])?.textContent.includes('This share has expired or been revoked.');`,documentPanel);
        assert.equal(await browser.exec('return location.hash;'),'');
        save(kind+'RecipientRevoked',{denied:true,fragmentCleared:true});
        await browser.screenshot('recipient-revoked');
      });
    },
    history(kind='chrome'){
      return inBrowser(kind,true,async browser=>{
        await browser.native.navigate('/dashboard/history');
        await browser.ready(`return /创建简历分享|Created résumé share/i.test(document.body.textContent)&&
          /撤销简历分享|Revoked résumé share/i.test(document.body.textContent);`);
        await browser.screenshot('share-history');
      });
    },
    async prepareAccountSwitch(fileName,{key,fingerprint},{includeSafari=false}={}){
      assert.ok(assetId(key)&&/^[0-9a-f]{64}$/.test(fingerprint));
      assert.match(accountSwitch.scope,/^[0-9a-f]{64}$/);
      const shareNav='.dashboard-sidebar a[href="/dashboard/shares"]';
      await chromeOwner.native.pointerClick(shareNav);
      await chromeOwner.ready('return document.querySelector(".pdf-share-owner")?.textContent.includes(arguments[0]);',fileName);
      const pending='ecv:pdf-share-pending:'+accountSwitch.scope;
      // Seed the same non-secret reconciliation metadata shape the live
      // component stores. This checks cleanup, independently of unknown writes.
      await chromeOwner.exec('sessionStorage.setItem(arguments[0],arguments[1]);',pending,JSON.stringify({key,fingerprint}));
      assert.ok(await chromeOwner.exec('return sessionStorage.getItem(arguments[0])!==null;',pending));
      let lateReply;
      if(includeSafari){
        lateReply=await chromeOwner.native.holdFirstReply('/api/resume-shares');
        cleanupTasks.push(lateReply.release);
        await chromeOwner.native.reload();
        const status=await Promise.race([
          lateReply.upstream,wait(10000,null,{signal}),
        ]);
        assert.equal(status,200,'prior Owner catalog response was held before account switch');
      }
      let safari;
      if(includeSafari){
        safari=await openS49Browser({kind:'safari',origin,evidence:screenshots,safariDriver});
        let closed=false;
        cleanupTasks.push(async()=>{if(!closed){closed=true;await safari.close();}});
        await safari.native.setCookies(await chromeOwner.native.cookies());
        await safari.native.navigate('/dashboard/shares');
        await safari.ready('return document.querySelector(".pdf-share-owner")?.textContent.includes(arguments[0]);',fileName);
        await safari.exec('sessionStorage.setItem(arguments[0],arguments[1]);',pending,JSON.stringify({key,fingerprint}));
        await safari.native.navigate('/account');
        await safari.ready('return !!document.querySelector(".account-email");');
      }
      return async ()=>{
        const settings=await chromeOwner.native.openTab('/account');
        try{
          await settings.waitFor('.account-email');
          const signOut=async()=>{
            await settings.click('.account-security button:has-text("退出登录")');
            await settings.waitFor('.account-form');
          };
          await Promise.all([signOut(),...(safari?[(async()=>{
            await button(safari,'退出登录','.account-security');
            await safari.ready('return location.pathname==="/login"&&!!document.querySelector(".account-form");');
          })()]:[])]);
          await chromeOwner.ready(`
            const [name,pending]=arguments;
            return !document.body.textContent.includes(name)&&!document.querySelector(".pdf-share-copy")&&
              sessionStorage.getItem(pending)===null;`,fileName,pending);
          const cookies=await chromeOwner.native.cookies();
          assert.ok(!cookies.some(({name})=>name.startsWith('__Host-ecv-users-session')),'old account cookies cleared');
          await accountSwitch.permit('chrome');
          await chromeOwner.login(accountSwitch.bob);
          assert.ok(await chromeOwner.exec(`
            const email=arguments[0];
            return fetch('/api/account/session',{cache:'no-store'}).then(async response=>{
              return response.ok && (await response.json()).user?.email===email;
            });`,accountSwitch.bob.email),'fresh account identity');
          await chromeOwner.native.pointerClick(shareNav);
          await chromeOwner.ready('return document.querySelector(".pdf-share-owner")?.textContent.includes("无法完成操作");');
          if(lateReply){
            lateReply.release();
            await Promise.race([lateReply.settled,wait(4000,undefined,{signal}).then(()=>{throw Error('HELD_CATALOG_NOT_SETTLED');})]);
          }
          assert.ok(await chromeOwner.exec(`
            const [name,pending]=arguments;
            return !document.body.textContent.includes(name)&&!document.querySelector(".pdf-share-copy")&&
              !document.querySelector("dialog[open]")&&sessionStorage.getItem(pending)===null;`,fileName,pending));
          await chromeOwner.screenshot('account-switch-cleared');
          if(safari){
            await accountSwitch.permit('safari');
            await safari.login(accountSwitch.bob);
            await safari.native.navigate('/account');
            await safari.ready('return document.querySelector(".account-email")?.textContent===arguments[0];',accountSwitch.bob.email);
            await safari.native.navigate('/dashboard/shares');
            await safari.ready('return document.querySelector(".pdf-share-owner")?.textContent.includes("无法完成操作");');
            assert.ok(await safari.exec(`
              const [name,pending]=arguments;
              return !document.body.textContent.includes(name)&&!document.querySelector(".pdf-share-copy,dialog[open]")&&
                sessionStorage.getItem(pending)===null;`,fileName,pending));
            await safari.screenshot('account-switch-cleared');
          }
          return {crossTabLogout:true,oldPrivateViewCleared:true,oldPendingMetadataCleared:true,
            bobSignedIn:true,newSessionDidNotInheritShareGrant:true,
            ...(safari?{safariAccountSwitch:true,heldOldCatalogDidNotReplaceNewView:true}:{})};
        }finally{await settings.close();}
      };
    },
  };
}
