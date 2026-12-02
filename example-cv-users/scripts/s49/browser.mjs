import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {strictLocalTls} from './local-tls.mjs';

function waitForBrowser(exec){
  return async(script,...args)=>{
    for(let i=0;i<100;i++){
      try{
        if(await exec(script,...args))return;
      }catch(error){
        if(!/Execution context was destroyed|document was unloaded/i.test(error.message))throw error;
      }
      await wait(100);
    }
    throw Error('BROWSER_EXPECTATION_FAILED '+script);
  };
}

export async function openS49Browser({kind,origin,evidence,clipboard=false,networkAudit,headed=false,expectLocalDownloadPrompt=false,safariDriver=process.env.S47_SAFARI_DRIVER,
  playwrightModule=process.env.S47_PLAYWRIGHT_MODULE}){
  assert.ok(kind==='chrome'||kind==='safari');
  assert.match(origin,/^https:\/\/(?:localhost|127[.]0[.]0[.]1):\d+$/);
  let close=()=>{};
  try{
    let native;
    if(kind==='chrome'){
      const {chromium}=await import(pathToFileURL(playwrightModule).href);
      const browser=await chromium.launch({channel:'chrome',headless:!headed});
      close=()=>browser.close();
      const context=await browser.newContext({ignoreHTTPSErrors:!strictLocalTls,viewport:{width:1440,height:940},
        serviceWorkers:strictLocalTls?'allow':'block'});
      if(networkAudit){
        const requests=new Set(),responses=new Map();
        context.on('request',request=>requests.add(request));
        context.on('response',response=>{
          const timing=response.headers()['server-timing'];
          responses.set(response.request(),Number(timing?.match(/\becv_audit_(\d+)\b/)?.[1]));
        });
        let closed=false;
        close=async()=>{
          if(closed)return;
          closed=true;
          await browser.close();
          const ids=[...requests].map(request=>responses.get(request));
          networkAudit.browserObserved('chrome',ids.filter(Number.isInteger),ids.filter(id=>!Number.isInteger(id)).length);
        };
      }
      if(clipboard)await context.grantPermissions(['clipboard-read','clipboard-write'],{origin});
      await context.route('**/*',route=>{
        const url=new URL(route.request().url());
        return url.origin===origin?route.continue():route.abort('blockedbyclient');
      });
      const page=await context.newPage();
      page.setDefaultTimeout(8500);
      async function downloadFrom(button,assetId){
        const [download,response]=await Promise.all([page.waitForEvent('download',{timeout:10000}),
          assetId?page.waitForResponse(r=>r.url()===origin+'/api/files/'+assetId+'/content'&&r.request().method()==='GET'):null,
          button.click()]);
        const bytes=await download.createReadStream();
        const chunks=[];
        for await(const part of bytes)chunks.push(part);
        return {name:download.suggestedFilename(),bytes:Buffer.concat(chunks),
          ...(response?{status:response.status(),headers:await response.allHeaders()}:{}),
        };
      }
      native={
        navigate:target=>page.goto(origin+target), reload:()=>page.reload(), execute:(script,args)=>page.evaluate("(function(){"+script+"})(..."+JSON.stringify(args)+")"),
        shot:path=>page.screenshot({path,animations:'disabled'}),
        fullShot:path=>page.screenshot({path,fullPage:true,animations:'disabled'}),
        viewport:size=>page.setViewportSize(size),
        info:browser.version(),
        escape:()=>page.keyboard.press('Escape'),
        tab:()=>page.keyboard.press('Tab'),
        typeKeys:text=>page.keyboard.type(text),
        async composeText(preedit,text){
          const session=await context.newCDPSession(page);
          try{
            await session.send('Input.imeSetComposition',{text:preedit,selectionStart:preedit.length,selectionEnd:preedit.length});
            await session.send('Input.insertText',{text});
          }finally{await session.detach();}
        },
        pressKey:key=>page.keyboard.press(key),
        shiftTab:()=>page.keyboard.press('Shift+Tab'),
        arrowDown:()=>page.keyboard.press('ArrowDown'),
        scrollKey:()=>page.keyboard.press('PageDown'),
        pointerClick:selector=>page.locator(selector).click(),
        hover:selector=>page.locator(selector).hover(),
        clickAt:(x,y)=>page.mouse.click(x,y),
        async wheel(selector,delta,modifier){
          const rect=await page.locator(selector).boundingBox();
          assert.ok(rect);
          await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
          if(modifier)await page.keyboard.down(modifier);
          try{await page.mouse.wheel(0,delta);}
          finally{if(modifier)await page.keyboard.up(modifier);}
        },
        async drag(selector,dx,dy){
          const rect=await page.locator(selector).boundingBox();
          assert.ok(rect);
          const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
          await page.mouse.move(x,y);
          await page.mouse.down();
          await page.mouse.move(x+dx,y+dy,{steps:4});
          await page.mouse.up();
        },
        async fileFromDisk(trigger, input, path){
          const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator(trigger).click()]);
          assert.ok(await chooser.element().evaluate((element,selector)=>element.matches(selector),input),'Wrong chooser');
          await chooser.setFiles(path);
        },
        cookies:()=>context.cookies(origin),
        setCookies:cookies=>context.addCookies(cookies),
        async holdFirstReply(path){
          assert.ok(path.startsWith('/')&&!path.startsWith('//'));
          let arrived,release,finished;
          const upstream=new Promise(resolve=>{arrived=resolve;});
          const held=new Promise(resolve=>{release=resolve;});
          const settled=new Promise(resolve=>{finished=resolve;});
          await page.route(origin+path,async route=>{
            try{
              assert.equal(route.request().method(),'GET');
              const response=await route.fetch({maxRedirects:0,timeout:8000});
              arrived(response.status());
              await held;
              await route.fulfill({response});
            }catch{arrived(null);}
            finally{finished();}
          },{times:1});
          return {upstream,release,settled};
        },
        async openTab(path){
          const other=await context.newPage();
          try{await other.goto(origin+path);}
          catch(error){await other.close();throw error;}
          const exec=(script,...args)=>other.evaluate("(function(){"+script+"})(..."+JSON.stringify(args)+")");
          return {
            exec,ready:waitForBrowser(exec),
            pressKey:key=>other.keyboard.press(key),
            typeKeys:text=>other.keyboard.type(text),
            screenshot:name=>evidence?other.screenshot({path:join(evidence,kind+'-'+name+'.png'),animations:'disabled'}):undefined,
            waitFor:selector=>other.locator(selector).waitFor(),
            click:selector=>other.locator(selector).click(),
            selectOption:(selector,value)=>other.locator(selector).selectOption(value),
            close:()=>other.close(),
          };
        },
        privateDownload(section,assetId,label='下载',sectionSelector='section.media-slot'){
          const identity=page.locator(sectionSelector).filter({has:page.getByRole('heading',{name:section,exact:true})});
          return downloadFrom(identity.getByRole('button',{name:label,exact:true}),assetId);
        },
        privateDownloadFrom:(selector,assetId)=>downloadFrom(page.locator(selector),assetId),
      };
    }else{
      const driver=safariDriver;
      assert.match(driver,/^http:\/\/127\.0\.0\.1:\d+$/);
      async function wire(path,method,body){
        const action=path.split('/').at(-1);
        const response=await fetch(driver+'/session'+path,{method,redirect:'error',signal:AbortSignal.timeout(15000),
          ...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})})
          .catch(error=>{throw Error('NATIVE_SAFARI_TRANSPORT '+method+' '+action,{cause:error});});
        assert.ok(response.ok,'NATIVE_SAFARI_HTTP_'+response.status+' '+(response.ok?'':await response.text()));
        return (await response.json()).value;
      }
      if(expectLocalDownloadPrompt)assert.ok(['https://localhost:19441','https://localhost:19556'].includes(origin),'LOCAL_SAFARI_DOWNLOAD_ORIGIN');
      const {sessionId,capabilities}=await wire('','POST',{capabilities:{alwaysMatch:{browserName:'safari',acceptInsecureCerts:!strictLocalTls,
        ...(expectLocalDownloadPrompt?{unhandledPromptBehavior:'ignore'}:{})}}});
      const session='/'+sessionId;
      close=()=>wire(session,'DELETE');
      if(strictLocalTls)assert.equal(capabilities.acceptInsecureCerts,false);
      async function acceptLocalDownloadPrompt(){
        assert.ok(expectLocalDownloadPrompt,'J4_SAFARI_DOWNLOAD_PROMPT_NOT_ENABLED');
        const message=await wire(session+'/alert/text','GET');
        assert.match(message, /(?:Safari浏览器[“「]设置[”」]的[“「]网站[”」]部分更改可以下载文件的网站|change which websites can download files.*Websites.*Safari)/i,
          'J4_SAFARI_UNEXPECTED_DOWNLOAD_PROMPT');
        await wire(session+'/alert/accept','POST',{});
      }
      async function snapshot(){
        if(!networkAudit)return;
        const result=await wire(session+'/execute/sync','POST',{args:[origin],script:`
          if(location.origin!==arguments[0])return null;
          const rows=[...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')];
          const ids=[];
          let unmatched=0;
          for(const row of rows){
            const url=new URL(row.name);
            if(!['http:','https:'].includes(url.protocol))continue;
            const id=row.serverTiming?.map(value=>value.name.match(/^ecv_audit_(\\d+)$/)?.[1]).find(Boolean);
            if(url.origin!==location.origin)unmatched++;
            else if(id)ids.push(Number(id));
            else if(row.entryType==='navigation'||row.transferSize>0||row.responseStatus>=400)unmatched++;
          }
          return {ids,unmatched};`});
        if(result)networkAudit.browserObserved('safari',result.ids,result.unmatched);
      }
      if(networkAudit){
        let closed=false;
        close=async()=>{
          if(closed)return;
          closed=true;
          try{await snapshot();}
          finally{await wire(session,'DELETE');}
        };
      }
      await wire(session+'/window/rect','POST',{width:1440,height:940,x:0,y:0});
      const element=async selector=>(await wire(session+'/element','POST',{using:'css selector',value:selector}))['element-6066-11e4-a52e-4f735466cecf'];
      const sendKeys=(values,chord=false)=>{
        const actions=chord
          ? [...values.map(value=>({type:'keyDown',value})),...values.toReversed().map(value=>({type:'keyUp',value}))]
          : values.flatMap(value=>[{type:'keyDown',value},{type:'keyUp',value}]);
        return wire(session+'/actions','POST',{actions:[{type:'key',id:'keys',actions}]});
      };
      native={
        acceptLocalDownloadPrompt,
        snapshotNetwork:snapshot,
        navigate:async path=>{await snapshot();return wire(session+'/url','POST',{url:origin+path});},
        reload:async()=>{await snapshot();return wire(session+'/refresh','POST',{});},
        execute:(script,args)=>wire(session+'/execute/sync','POST',{script,args}),
        shot:async path=>{
          const root=await wire(session+'/element','POST',{using:'css selector',value:'body'});
          const key=root['element-6066-11e4-a52e-4f735466cecf'];
          const capture=await wire(session+'/element/'+key+'/screenshot','GET');
          writeFileSync(path,Buffer.from(capture,'base64'),{mode:0o600});
        },
        info:capabilities.browserName+' '+capabilities.browserVersion,
        viewport:({width,height})=>wire(session+'/window/rect','POST',{width,height,x:0,y:0}),
        arrowDown:()=>wire(session+'/actions','POST',{actions:[{type:'key',id:'keys',actions:[
          {type:'keyDown',value:'\uE015'},{type:'keyUp',value:'\uE015'},
        ]}]}),
        escape:()=>wire(session+'/actions','POST',{actions:[{type:'key',id:'keys',actions:[
          {type:'keyDown',value:'\uE00C'},{type:'keyUp',value:'\uE00C'},
        ]}]}),
        typeKeys:text=>sendKeys([...text]),
        pressKey:key=>{
          const keys={ArrowLeft:'\uE012',ArrowRight:'\uE014',Backspace:'\uE003',Delete:'\uE017',Enter:'\uE007',
            Meta:'\uE03D',Shift:'\uE008',Control:'\uE009'};
          return sendKeys(key.split('+').map(part=>keys[part]??part),true);
        },
        tab:()=>wire(session+'/actions','POST',{actions:[{type:'key',id:'keys',actions:[
          {type:'keyDown',value:'\uE004'},{type:'keyUp',value:'\uE004'},
        ]}]}),
        shiftTab:()=>wire(session+'/actions','POST',{actions:[{type:'key',id:'keys',actions:[
          {type:'keyDown',value:'\uE008'},{type:'keyDown',value:'\uE004'},
          {type:'keyUp',value:'\uE004'},{type:'keyUp',value:'\uE008'},
        ]}]}),
        scrollKey:()=>wire(session+'/actions','POST',{actions:[{type:'key',id:'keys',actions:[
          {type:'keyDown',value:'\uE00F'},{type:'keyUp',value:'\uE00F'},
        ]}]}),
        pointerClick:async selector=>wire(session+'/element/'+await element(selector)+'/click','POST',{}),
        hover:async selector=>{
          const point=await native.execute(`
            const target=document.querySelector(arguments[0]);
            if(!target)return null;
            const center=()=>{
              const box=target.getBoundingClientRect();
              const x=Math.round((Math.max(0,box.left)+Math.min(innerWidth,box.right))/2);
              const y=Math.round((Math.max(0,box.top)+Math.min(innerHeight,box.bottom))/2);
              return target.contains(document.elementFromPoint(x,y))?[x,y]:null;
            };
            const visible=center();
            if(visible)return visible;
            target.scrollIntoView({block:'center',inline:'nearest'});
            return center();`,[selector]);
          assert.ok(point,'Safari hover target is not visible: '+selector);
          await wire(session+'/actions','POST',{actions:[{type:'pointer',id:'viewport-mouse',parameters:{pointerType:'mouse'},actions:[
            {type:'pointerMove',duration:100,origin:'viewport',x:point[0],y:point[1]},
          ]}]});
        },
        clickAt:(x,y)=>wire(session+'/actions','POST',{actions:[{type:'pointer',id:'viewport-mouse',parameters:{pointerType:'mouse'},actions:[
          {type:'pointerMove',duration:0,origin:'viewport',x,y},{type:'pointerDown',button:0},{type:'pointerUp',button:0},
        ]}]}),
        async drag(selector,dx,dy){
          const target=await element(selector);
          await wire(session+'/actions','POST',{actions:[{type:'pointer',id:'viewer-mouse',parameters:{pointerType:'mouse'},actions:[
            {type:'pointerMove',duration:0,origin:{'element-6066-11e4-a52e-4f735466cecf':target},x:0,y:0},
            {type:'pointerDown',button:0},
            {type:'pointerMove',duration:400,origin:'pointer',x:dx,y:dy},
            {type:'pointerUp',button:0},
          ]}]});
        },
        async fileFromDisk(trigger,input,path){
          const field=await wire(session+'/element','POST',{using:'css selector',value:input});
          const key=field['element-6066-11e4-a52e-4f735466cecf'];
          // Safari exposes native file selection through Element Send Keys.
          // Observe the trusted button's input activation and suppress the OS
          // dialog so WebDriver can supply the file path to that same input.
          await wire(session+'/execute/sync','POST',{args:[input],script:
            'const e=document.querySelector(arguments[0]); window.s49FileActivated=false;'+
            'e.addEventListener("click",event=>{event.preventDefault();window.s49FileActivated=navigator.userActivation.isActive;},{once:true});'});
          const button=await wire(session+'/element','POST',{using:'css selector',value:trigger});
          await wire(session+'/element/'+button['element-6066-11e4-a52e-4f735466cecf']+'/click','POST',{});
          assert.equal(await wire(session+'/execute/sync','POST',{script:'return window.s49FileActivated',args:[]}),true);
          await wire(session+'/element/'+key+'/value','POST',{text:path});
        },
        cookies:()=>wire(session+'/cookie','GET'),
        async setCookies(cookies){
          await snapshot();
          await wire(session+'/url','POST',{url:origin+'/login'});
          for(const {name,value,path,secure,httpOnly,sameSite} of cookies)
            await wire(session+'/cookie','POST',{cookie:{name,value,path,secure,httpOnly,sameSite}});
        },
      };
    }
    const exec=(script,...args)=>native.execute(script,args);
    const ready=waitForBrowser(exec);
    const click=selector=>exec('document.querySelector(arguments[0]).click()',selector);
    const fill=(selector,value)=>exec(`
      const input=document.querySelector(arguments[0]);
      if(!input)throw Error('BROWSER_FIELD_MISSING '+arguments[0]);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),'value').set.call(input,arguments[1]);
      input.dispatchEvent(new Event('input',{bubbles:true}));`,selector,value);
    const screenshot=name=>evidence?native.shot(join(evidence,kind+'-'+name+'.png')):undefined;
    async function login({email,password}){
      await native.navigate('/login');
      await ready('return /^EXAMPLE_CV · (账户|Account)$/.test(document.title)&&!!document.querySelector(".account-form button[type=submit]")');
      await exec(`
        for (const [name,value] of [['email',arguments[0]],['password',arguments[1]]]) {
          const input=document.querySelector('[name='+name+']');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
          input.dispatchEvent(new Event('input',{bubbles:true}));
        }`,email,password);
      await click('.account-form button[type=submit]');
      await ready('return location.pathname==="/dashboard"');
    }
    async function attach(label,bytes,name,mime,slot){
      const selector=(slot?'[data-media-slot="'+slot+'"] ':'')+'input[type=file]';
      await ready('return [...document.querySelectorAll(arguments[1])].some(e=>e.getAttribute("aria-label")===arguments[0]&&!e.disabled)',label,selector);
      await exec(`
        const [label,encoded,name,mime,selector]=arguments;
        const field=[...document.querySelectorAll(selector)].find(e=>e.getAttribute('aria-label')===label&&!e.disabled);
        const data=new DataTransfer();
        data.items.add(new File([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],name,{type:mime}));
        field.files=data.files;
        field.dispatchEvent(new Event('change',{bubbles:true}));`,label,Buffer.from(bytes).toString('base64'),name,mime,selector);
    }
    async function selectFile(name,slot){
      const selector='[data-media-slot'+(slot?'="'+slot+'"':'^="project:"')+']';
      const trigger=selector+' .media-library-trigger';
      await ready(`const button=document.querySelector(arguments[0]);return !!button&&!button.disabled;`,trigger);
      await exec(`
        const button=document.querySelector(arguments[0]),panel=button.closest('.media-action-panel');
        if(panel&&!panel.matches(':popover-open'))button.closest('.media-slot-actions').querySelector('.media-menu-trigger').click();
        button.click();`,trigger);
      await ready(`return [...document.querySelectorAll('.media-library-dialog[open] .media-library-item')]
        .some(button=>button.querySelector('strong')?.textContent===arguments[0]);`,name);
      await exec(`[...document.querySelectorAll('.media-library-dialog[open] .media-library-item')]
        .find(button=>button.querySelector('strong')?.textContent===arguments[0]).click();`,name);
    }
    return {native,exec,ready,click,fill,screenshot,login,attach,selectFile,close};
  }catch(error){
    await close();
    throw error;
  }
}
