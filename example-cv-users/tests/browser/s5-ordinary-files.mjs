// Explicit local acceptance only. Reuses the sealed synthetic inputs and the
// disposable PG17.12 + Miniflare fixture. Chrome never forwards a request.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {resumeTextPath} from '../../lib/editor/resume-text.ts';
import {sampleText} from '../../scripts/s47/full-text.mjs';
import {derivativeStore,visitor}from '../../lib/assets/derivatives.node.mjs';
import {expectedAssetSha256Header}from '../../lib/assets/contract.ts';
import {imagePolicy} from '../../lib/assets/image-policy.node.mjs';
import {imageGrants} from '../../lib/assets/image-grants.mjs';
import {compositionFixture} from '../v69-j5-composition.mjs';
import {fill,reserve,profile} from './s5-general.mjs';
import {origin,button,editor,loginWorkspace} from '../fixtures/s5-general.mjs';

test('Ordinary files on S5: Chrome, synthetic login, receipt recovery, previews and logout',
  {timeout:180000},async t=>{
  const ordinary=process.env.ECV_FILE_TEST==='ordinary';
  const internal=ordinary?imagePolicy(':memory:'):null;
  if(internal)t.after(()=>internal.close());
  let siteId,publicationVersion=0;
  const policy=internal?{...internal,projection:()=>internal.projected(siteId,publicationVersion)}:imageGrants();
  const {worker,enableOrdinary,png,pdf,errors,f,read}=await compositionFixture(t,ordinary||process.env.ECV_P325==='paired',policy);
  const {chromium}=await import(pathToFileURL(process.env.S5_PLAYWRIGHT_MODULE).href);
  const browser=await chromium.launch({channel:'chrome'});
  t.diagnostic('Chrome '+browser.version());
  const directory=process.env.S5_EVIDENCE;
  assert.ok(directory);
  const paired=ordinary||process.env.ECV_P325==='paired';
  const uploads=[],reads=[],bad=[];
  let loseReply=false,lookup=0;
  try{
    const c=await browser.newContext({serviceWorkers:'block',locale:'zh-CN',
      viewport:{width:1440,height:960},acceptDownloads:true});
    c.setDefaultTimeout(15000);
    await c.route('**/*',async route=>{
      const r=route.request(),url=new URL(r.url());
      if(url.origin!==origin){bad.push('unexpected origin');return route.abort();}
      try{
        const headers=await r.allHeaders();
        delete headers['accept-encoding'];
        const privateCatalog=async()=>{
          const h=new Headers(headers);h.delete('content-length');h.delete('content-type');
          const res=await worker.dispatchFetch(origin+'/api/files',{headers:h});
          assert.equal(res.status,200);
          return res.json();
        };
        if(!ordinary&&paired&&url.pathname==='/api/image-consent'){
          const cat=await privateCatalog();
          const {slot,asset,grant}=r.method()==='POST'?r.postDataJSON():{slot:url.searchParams.get('slot')};
          if(r.method()==='POST'){
            assert.equal(headers.origin,origin);
            assert.equal(typeof grant,'boolean');policy.decide(cat,slot,asset,grant);
          }
          return route.fulfill({json:policy.read(cat,slot),headers:{'cache-control':'no-store'}});
        }
        const response=await worker.dispatchFetch(r.url(),{method:r.method(),headers,
          body:r.postDataBuffer()??undefined,redirect:'manual'});
        if(url.pathname==='/api/image-consent')t.diagnostic('Worker consent '+response.status);
        const h=Object.fromEntries(response.headers);
        delete h['content-length'];delete h['content-encoding'];
        if(response.headers.has('set-cookie'))h['set-cookie']=response.headers.getSetCookie().join('\n');
        const body=Buffer.from(await response.arrayBuffer());
        if(paired&&url.pathname==='/api/sites/publication/releases'&&r.method()==='POST'&&response.ok){
          const cmd=r.postDataJSON(),data=JSON.parse(body);
          if(data.state==='confirmed'&&cmd.requestId===data.receipt.requestId){
            if(ordinary)publicationVersion=data.receipt.pointer.revision;
            else policy.confirmed(await privateCatalog(),data.receipt,cmd.action);
          }
        }
        if(!ordinary&&paired&&url.pathname==='/api/sites/history/private-text-v1'&&r.method()==='POST'&&response.ok&&r.postDataJSON().operation==='restore')policy.restore();
        if(url.pathname==='/api/files/upload'){
          uploads.push(response.status);
          if(loseReply){
            loseReply=false;
            assert.equal(response.status,200);
            return route.abort('connectionfailed');
          }
        }
        if(url.pathname.startsWith('/api/files/operations/'))lookup++;
        if(url.pathname.endsWith('/content')&&response.status===200)reads.push(body);
        return route.fulfill({status:response.status,headers:h,body});
      }catch(e){bad.push(e.name);return route.abort();}
    });
    const p=await c.newPage();
    p.on('pageerror',e=>bad.push(e.name));
    const shot=name=>p.screenshot({path:join(directory,'files-'+name+'.png'),fullPage:true});
    try{
      const a=await loginWorkspace(c,p,'a');
      await p.locator('a[href="/dashboard/website"]:visible').first().waitFor();
      await enableOrdinary();
      if(ordinary){
        const cat=(await a.api('/api/files')).body;siteId=cat.siteId;
        t.diagnostic('ordinary capabilities '+JSON.stringify(cat.capabilities));
        const state=await a.api('/api/image-consent?slot=avatar',undefined,null);
        t.diagnostic('initial consent '+state.code+' '+JSON.stringify(state.body));
        assert.equal(state.code,200);assert.equal(cat.capabilities.imageConsent,true);
      }
      await p.locator('a[href="/dashboard/files"]:visible').first().click();
      await p.getByText('选择头像、简历或项目图片后，文件会显示在这里。').waitFor();
      await shot('empty');
      if(paired){
       await p.goto(origin+'/dashboard/recruitment');
       await p.locator('[data-choice=skills-react]').waitFor();
       await shot('career');
       await p.goto(origin+'/dashboard/enterprise');
       await p.getByText('Synthetic Studio',{exact:true}).first().waitFor();
       await shot('enterprise');
       await p.goto(origin+'/dashboard/files');
       await p.locator('[data-media-slot=avatar]').waitFor();
      }
      const slot=id=>p.locator('[data-media-slot="'+id+'"]');
      const pick=(id,buffer,name,mimeType)=>slot(id).locator('input[type=file]').setInputFiles({buffer,name,mimeType});
      const notice=p.locator('.private-assets-notice [role=status]');
      const waitNotice=text=>notice.filter({hasText:text}).waitFor();
      await pick('avatar',Buffer.alloc(0),'empty.png','image/png');
      await waitNotice('文件操作失败');
      assert.equal(uploads.length,0);
      await shot('error');
      await pick('avatar',png,'synthetic-avatar.png','image/png');
      await waitNotice('正在提交文件操作');
      await shot('submitting');
      const library=p.locator('.media-file-list');
      await library.getByText('synthetic-avatar.png').waitFor();
      await waitNotice('文件已进入私人素材库');
      await slot('avatar').locator('.media-library-trigger').click();
      await p.locator('dialog[open] .media-library-item').click();
      const assigned=slot('avatar').locator('img');
      await assigned.waitFor();
      await button(slot('avatar'),'移除头像').click();
      await assigned.waitFor({state:'detached'});
      await library.getByText('synthetic-avatar.png').waitFor();
      await slot('avatar').locator('.media-library-trigger').click();
      await p.locator('dialog[open] .media-library-item').click();
      await assigned.waitFor();
      await library.locator('button[aria-label*="synthetic-avatar.png"]').click();
      await p.waitForFunction(()=>document.querySelector('dialog[open] img')?.naturalWidth>0);
      await shot('png');
      await p.keyboard.press('Escape');
      await p.locator('dialog[open]').waitFor({state:'detached'});
      loseReply=true;
      await pick('pdf-zh',pdf,'synthetic-cv.pdf','application/pdf');
      await waitNotice('结果待核对');
      await shot('uncertain');
      await button(p,'核对原操作').click();
      await library.getByText('synthetic-cv.pdf').waitFor();
      assert.deepEqual(uploads,[200,200]);
      assert.equal(lookup,1);
      await slot('pdf-zh').locator('.media-library-trigger').click();
      await p.locator('dialog[open] .media-library-item').click();
      await slot('pdf-zh').getByText('synthetic-cv.pdf').waitFor();
      await library.locator('button[aria-label*="synthetic-cv.pdf"]').click();
      await p.locator('dialog[open] canvas:visible').first().waitFor();
      await shot('pdf');
      await p.keyboard.press('Escape');
      await p.locator('dialog[open]').waitFor({state:'detached'});
      const [download]=await Promise.all([p.waitForEvent('download'),button(library,'下载').click()]);
      assert.equal(download.suggestedFilename(),'synthetic-cv.pdf');
      assert.deepEqual(readFileSync(await download.path()),pdf);
      await download.delete();
      assert.ok(reads.some(row=>row.equals(png))&&reads.some(row=>row.equals(pdf)));
      for(const width of [360,390,768,1440]){
        await p.setViewportSize({width,height:width<600?844:960});
        await p.evaluate(()=>document.fonts.ready);
        const geometry=await p.evaluate(()=>[innerWidth,document.documentElement.scrollWidth]);
        assert.ok(geometry[1]<=width+1,JSON.stringify(geometry));
        assert.equal(await library.locator('li').count(),2);
        assert.equal(await p.locator('a[href^="/dashboard/shares"]').count(),0);
        await shot(String(width));
        t.diagnostic('file list viewport '+geometry.join('/'));
      }
      await p.locator('a[href="/dashboard/website"]:visible').first().click();
      await p.locator('.text-release[data-release-phase=ready]').waitFor();
      await shot('website');
      // With actual file references present, publishing must stay text-only.
      await p.goto(editor+'#profile');
      await slot('avatar').locator('img').waitFor();
      await shot('editor-before');
      await pick('avatar',png,'preview.png','image/png');
      await slot('avatar').getByRole('img',{name:'本地预览'}).waitFor();
      await shot('editor-after');
      await button(slot('avatar'),'取消').click();
      assert.deepEqual(uploads,[200,200]);
      await p.reload();
      await slot('avatar').locator('img').waitFor();
      if(paired){
        const grant=slot('avatar').locator('[data-image-grant]');
        await grant.waitFor();assert.equal(await grant.isChecked(),false);
        await grant.click();await grant.waitFor();await p.waitForSelector('[data-image-grant]:checked:enabled');
        assert.deepEqual(policy.projection(),{});await shot('approval');
      }
      await fill(a);
      await reserve(a,'synthetic-ordinary');
      const act=async(begin,confirm)=>{
        await p.goto(editor+'?preview=publication');
        const panel=p.locator('.publication-workspace .text-release[data-release-phase=ready]');
        await button(panel,begin).click();
        const dialog=p.locator('dialog.publication-review[open]');
        await dialog.waitFor();
        assert.doesNotMatch(await dialog.innerText(),/secret-a@|synthetic-avatar|synthetic-cv/);
        await dialog.getByRole('checkbox').check();
        await button(dialog,confirm).click();
        await panel.getByText('操作已确认。',{exact:true}).waitFor({timeout:30000});
      };
      await act('发布网站','确认发布');
      if(paired)assert.ok(policy.projection().avatar);
      await profile(a,'合成更新');
      await act('更新网站','确认更新');
      await act('撤回网站','确认撤回');
      if(paired)assert.deepEqual(policy.projection(),{});
      await act('重新发布','确认重新发布');
      if(paired)assert.deepEqual(policy.projection(),{});
      const published=await read('synthetic-ordinary','https://sites.example-cv.com/synthetic-ordinary');
      assert.equal(published.publicationRevision,4);
      assert.deepEqual(published.references,[]);
      assert.doesNotMatch(JSON.stringify(published),/secret-a@|synthetic-avatar|synthetic-cv/);
      const history=await a.api('/api/sites/publication/releases/history',
        {action:'history-list',command:{tab:'activity',before:null}});
      assert.deepEqual(history.body.items.map(row=>row.revision),[4,3,2,1]);
      const current=await a.api('/api/files');
      assert.equal(current.body.files.length,2);
      for(const slot of ['avatar','pdf-zh']){
        const id=current.body.references[slot];
        assert.ok(current.body.files.some(row=>row.id===id));
        assert.ok(!JSON.stringify(published).includes(id));
      }
      await p.goto(origin+'/account');
      await button(p,'退出登录').click();
      await p.waitForURL('**/login');
      assert.ok([401,403].includes(await p.evaluate(async()=>(await fetch('/api/files')).status)));
      assert.equal(await f.sql('SELECT count(*) FROM cv_v41_files.assets'),'2');
      assert.equal(await f.sql('SELECT history_enabled FROM cv_v41_files.runtime'),'f');
      if(paired){
        const again=await loginWorkspace(c,p,'a');
        const catalog=async()=> (await again.api('/api/files')).body;
        const saveProjects=async entries=>{
          const snapshot=await again.preview(),section=snapshot.sections.find(s=>s.section==='projects');
          const content={...section.content,entries:entries.map((item,position)=>({...item,position}))};
          const response=await again.api(resumeTextPath+'/save',{siteId:snapshot.siteId,section:'projects',content,requestId:crypto.randomUUID(),expectedRevision:section.revision});
          assert.equal(response.body.state,'saved');
        };
        const projects=async()=> (await again.preview()).sections.find(s=>s.section==='projects').content.entries;
        if(ordinary){
          const rows=await projects();
          while(rows.length<10){
            const row=sampleText('projects').entries[0];
            row.translations.zh.title='新增项目 '+(rows.length+1);rows.push(row);
          }
          await saveProjects(rows);await p.reload();assert.equal((await catalog()).projectIds.length,10);
        }
        const initial=await catalog();
        assert.equal(initial.references.avatar,current.body.references.avatar);
        assert.ok(initial.projectIds.length>=3);
        const keys=(ordinary?initial.projectIds:initial.projectIds.slice(0,3)).map(id=>'project:'+id);
        const set=async(slot,assetId)=>{
          const {revision}=await catalog();
          await again.api('/api/files/reference',{requestId:crypto.randomUUID(),expectedRevision:revision,slot,assetId});
          assert.equal((await catalog()).references[slot],assetId??undefined);
        };
        const put=async index=>p.evaluate(async({header,scope,index})=>{
          const canvas=document.createElement('canvas');canvas.width=canvas.height=24;
          const g=canvas.getContext('2d');g.fillStyle='rgb(60,90,'+((index*40)%255)+')';g.fillRect(0,0,24,24);
          const body=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
          const r=await fetch('/api/files/upload',{method:'POST',body,headers:{[header]:scope,
           'content-type':'image/png','x-asset-kind':'image','x-asset-name':'mock-'+index+'.png','x-request-id':crypto.randomUUID()}});
          if(!r.ok)throw Error('project upload '+r.status);
          return (await r.json()).assetId;
        },{header:workspaceScopeHeader,scope:again.scope,index});
        for(const [i,k]of keys.entries())await set(k,await put(i));
        const saved=await catalog();
        assert.equal(new Set(keys.map(k=>saved.references[k])).size,ordinary?10:3);
        if(ordinary){
          assert.equal(saved.capabilities.imageConsent,true);
          const permission=async slot=>(await again.api('/api/image-consent?slot='+encodeURIComponent(slot))).body;
          const grant=async(slot,flag)=>again.api('/api/image-consent',{slot,asset:saved.references[slot],grant:flag});
          for(const key of keys)assert.equal((await permission(key)).granted,undefined);
          await grant(keys[9],true);await grant(keys[4],true);await grant(keys[0],true);
          assert.deepEqual(policy.projection(),{});
          const rows=await projects();rows.reverse();rows.find(x=>x.id===keys[9].slice(8)).translations.zh.title='新名称';
          await saveProjects(rows);await p.reload();
          const sorted=await catalog();assert.deepEqual(sorted.references,saved.references);
          assert.deepEqual((await projects()).map(x=>x.id),rows.map(x=>x.id));
          assert.equal((await projects()).find(x=>x.id===keys[9].slice(8)).translations.zh.title,'新名称');
          assert.equal((await permission(keys[9])).granted,saved.references[keys[9]]);
          await grant(keys[4],false);assert.equal((await permission(keys[4])).granted,undefined);
          assert.equal((await permission(keys[9])).granted,saved.references[keys[9]]);
          await p.goto(editor+'#projects');await p.getByText('新名称',{exact:true}).first().click();await p.locator('[data-media-slot="'+keys[9]+'"] [data-image-grant]:checked').waitFor();
          await shot('ten-projects');
        }
        await set(keys[0],await put(ordinary?12:4));await set(keys[1],null);
        await p.reload();
        if(ordinary){
          const key=keys[0];assert.equal((await again.api('/api/image-consent?slot='+encodeURIComponent(key))).body.granted,undefined);
          await again.api('/api/image-consent',{slot:key,asset:saved.references[key],grant:true},409);
          const rows=await projects();const removed=keys[1].slice(8);
          await saveProjects(rows.filter(item=>item.id!==removed));assert.ok(!(await catalog()).projectIds.includes(removed));
          assert.equal((await catalog()).projectIds.length,9);
          const kept=await projects(),added=sampleText('projects').entries[0];
          added.translations.zh.title='删除后新增';await saveProjects([...kept,added]);
          const fresh=await catalog();
          assert.equal(fresh.projectIds.length,10);assert.ok(fresh.projectIds.includes(added.id));
          assert.ok(!fresh.projectIds.includes(removed));assert.equal(fresh.references['project:'+added.id],undefined);
          assert.equal((await again.api('/api/image-consent?slot='+encodeURIComponent('project:'+added.id))).body.granted,undefined);
        }
        if(ordinary){
          const expanded=await projects();
          while(expanded.length<16){
            const row=sampleText('projects').entries[0];
            row.translations.zh.title='关联 '+(expanded.length+1);expanded.push(row);
          }
          await saveProjects(expanded);
          const originalIds=expanded.map(x=>x.id);
          const addedIds=originalIds.slice(10);
          for(const [i,id]of addedIds.entries())await set('project:'+id,await put(31+i));
          const prior=await catalog();
          assert.equal(prior.projectIds.length,16);
          const middle=expanded.splice(7,1)[0];
          const removedSlot='project:'+middle.id;
          if(prior.references[removedSlot])await set(removedSlot,null);
          await saveProjects(expanded);
          const replacement=sampleText('projects').entries[0];
          expanded.splice(7,0,replacement);expanded.unshift(expanded.pop());
          expanded[0].translations.zh.title='重排后第十六项';await saveProjects(expanded);
          await p.reload();
          const next=await catalog();assert.equal(next.projectIds.length,16);
          assert.equal(next.references['project:'+replacement.id],undefined);
          assert.ok(!next.projectIds.includes(middle.id));
          for(const id of originalIds.filter(id=>id!==middle.id)){
            const k='project:'+id;assert.equal(next.references[k],prior.references[k]);
          }
          await p.goto(editor+'#projects');
          await p.getByText('重排后第十六项',{exact:true}).first().click();
          const target=p.locator('[data-media-slot="project:'+expanded[0].id+'"]');
          await target.locator('img').first().waitFor();await shot('sixteen');
        }
        const after=await catalog();
        assert.notEqual(after.references[keys[0]],saved.references[keys[0]]);
        assert.equal(after.references[keys[2]],saved.references[keys[2]]);
        assert.ok(!after.references[keys[1]]);
        await p.goto(editor+'?preview=saved');await p.locator('.site-preview-revisions').waitFor();
        const choose=button(p,'打印 / 另存为 PDF');await choose.click();
        await p.locator('[name=print-email]').waitFor();assert.equal(await p.locator('.saved-print input:checked').count(),0);
        const open=p.waitForEvent('popup');await choose.click();const paper=await open;
        await paper.locator('.paper h2').first().waitFor();assert.equal(await paper.locator('img').count(),0);
        const copy=await c.newPage();await copy.setContent(await paper.content());
        assert.equal(await copy.innerText('body'),await paper.innerText('body'));
        const file=await copy.pdf({path:join(directory,'combined.pdf'),preferCSSPageSize:true});
        assert.equal(file.subarray(0,5).toString(),'%PDF-');await copy.close();await paper.close();
        assert.deepEqual((await read('synthetic-ordinary','https://sites.example-cv.com/synthetic-ordinary')).references,[]);
        await p.goto(origin+'/account');await button(p,'退出登录').click();await p.waitForURL('**/login');
        const last=await loginWorkspace(c,p,'a');
        assert.deepEqual((await last.api('/api/files')).body.references,after.references);
        const snapshot=await last.preview();
        assert.equal(snapshot.sections.find(x=>x.section==='profile').revision,2);
        await last.api('/api/sites/history/private-text-v1',{target:snapshot.siteId,section:'profile',operation:'restore',source_revision:1,basis:2,request_id:crypto.randomUUID()});
        const restored=await last.preview();
        assert.equal(restored.sections.find(x=>x.section==='profile').content.translations.zh.name,'陆知遥');
        assert.deepEqual((await last.api('/api/files')).body.references,after.references);
        assert.equal((await read('synthetic-ordinary','https://sites.example-cv.com/synthetic-ordinary')).publicationRevision,4);
        t.diagnostic('Private text restored with file references and public revision preserved');
        if(ordinary){
          const store=derivativeStore(':memory:');t.after(()=>store.close());
          const selected=['avatar',...Object.keys(after.references).filter(k=>k.startsWith('project:')).slice(-3)];
          const live=async site=>{
            assert.equal(site,siteId);
            return (await read('synthetic-ordinary','https://sites.example-cv.com/synthetic-ordinary')).publicationRevision;
          };
          const guest=visitor(internal,store,siteId,live);
          const fetchGuest=path=>guest.serve(new Request('https://guest.example.invalid'+path));
          for(const k of selected){
            const asset=after.references[k],row=after.files.find(x=>x.id===asset);
            const data=await p.evaluate(async({asset,hash,key,scope,header})=>{
              const r=await fetch('/api/files/'+asset+'/content',{headers:{[key]:hash,[header]:scope},cache:'no-store'});
              if(!r.ok)throw Error('private read '+r.status);
              return Array.from(new Uint8Array(await r.arrayBuffer()));
            },{asset,hash:row.sha256,key:expectedAssetSha256Header,scope:last.scope,header:workspaceScopeHeader});
            await store.prepare(siteId,asset,new Uint8Array(data),row.sha256);
            await last.api('/api/image-consent',{slot:k,asset,grant:true});
          }
          assert.deepEqual(await guest.links(),{});
          await act('更新网站','确认更新');
          const links=await guest.links();assert.equal(Object.keys(links).length,selected.length);
          for(const k of selected){
            const res=await fetchGuest(links[k]);assert.equal(res.status,200);assert.match(res.headers.get('cache-control'),/no-store/);
            assert.ok(!links[k].includes(after.references[k]));
          }
          for(const k of selected){
            await last.api('/api/image-consent',{slot:k,asset:after.references[k],grant:false});
            assert.equal((await fetchGuest(links[k])).status,404);
          }
          assert.deepEqual(await guest.links(),{});t.diagnostic('16 projects, confirmed pointer, private originals to isolated derivatives and complete revocation');
        }
        t.diagnostic('Three distinct project slots, replacement, detach, private PDF and re-login passed');
      }
      assert.deepEqual(bad,[]);assert.deepEqual(errors,[]);
    }catch(error){
      await shot('failure');
      t.diagnostic(JSON.stringify({uploads,lookup,bad,errors}));
      throw error;
    }
  }finally{await browser.close();}
});
