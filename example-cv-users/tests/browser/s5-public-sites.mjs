// Run after the Users build. Playwright intercepts both .test origins in one context, with no public listener.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';
import {sha256} from '../../scripts/j1-a/inputs.mjs';
import {fixturePng} from '../fixtures/private-assets.mjs';
import {extendProfile,publicSites} from '../fixtures/s5-public-sites.mjs';

const cacheHeaders=['cache-control','cdn-cache-control','cloudflare-cdn-cache-control'];
const engine=process.argv[2]??'chromium';
const output=process.env.S5_EVIDENCE;
assert.ok(output&&process.env.S5_PLAYWRIGHT_MODULE);
mkdirSync(output,{recursive:true});
const pw=await import(pathToFileURL(process.env.S5_PLAYWRIGHT_MODULE).href);
assert.ok(['chromium','webkit','firefox'].includes(engine));

async function openSites(t,prefix=''){
  const {alice,bob,mf}=publicSites();
  t.after(()=>mf.dispose());
  const browser=await pw[engine].launch(engine==='chromium'?{channel:process.env.S5_CHANNEL}:{});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block',
    ...(process.env.S5_VIDEO?{recordVideo:{dir:output,size:{width:1280,height:900}}}:{})});
  const requests=[],errors=[];
  let capture=Boolean(process.env.S5_CAPTURE);
  let phase=prefix;
  t.after(()=>writeFileSync(join(output,prefix+'network.json'),JSON.stringify({engine,version:browser.version(),requests,errors},null,2)));
  await context.route('**/*',async route=>{
    const request=route.request();
    const url=new URL(request.url());
    if(![alice.origin,bob.origin].includes(url.origin)||request.method()!=='GET'){
      errors.push(request.url());
      return route.abort();
    }
    const response=await mf.dispatchFetch(url.href,{headers:{Accept:request.headers().accept}});
    const body=Buffer.from(await response.arrayBuffer());
    const headers=Object.fromEntries(response.headers);
    if(capture&&[200,404].includes(response.status)){
      const name=url.hostname.split('.')[0];
      const file=url.pathname.startsWith('/media/')?
        (prefix?sha256(body)+'.png':name+'-project.png'):
        phase+name+'-'+(url.pathname==='/en'?'en':'zh')+'-'+response.status+'.html';
      writeFileSync(join(output,file),body);
    }
    requests.push({phase,url:url.href,status:response.status,headers,sha256:sha256(body)});
    await route.fulfill({status:response.status,headers,body});
  });
  const a=await context.newPage(),b=await context.newPage();
  for(const page of [a,b])page.on('pageerror',error=>errors.push(error.message));
  const shot=async(page,name)=>{
    await page.mouse.move(1,1);
    return page.screenshot({path:join(output,prefix+name+'.png'),fullPage:true});
  };
  const visit=async(page,url,status=200)=>{
    const result=url===page.url()?await page.reload():await page.goto(url);
    assert.equal(result.status(),status,url);
    for(const key of cacheHeaders)assert.equal(result.headers()[key],'no-store');
    assert.equal(page.url(),url);
  };
  async function layout(page,width){
    await page.setViewportSize({width,height:width<640?844:900});
    const mode=width<=640?'mobile':'desktop';
    await page.locator('[data-site-layout="'+mode+'"]').waitFor({timeout:4000});
    const overflow=await page.evaluate(()=>[...document.querySelectorAll('nav a,main *')].filter(node=>{
      const box=node.getBoundingClientRect();
      return box.left < -1||box.right>innerWidth+1||node.clientWidth&&node.scrollWidth>node.clientWidth+1;
    }).map(node=>[node.tagName,node.className,node.clientWidth,node.scrollWidth]));
    const portrait=await page.locator('.public-portrait').boundingBox();
    assert.ok(Math.abs(portrait.width-portrait.height)<=1,JSON.stringify(portrait));
    assert.deepEqual(overflow,[],page.url()+' @ '+width+' '+JSON.stringify(overflow));
  }
  async function check(page,site,locale){
    const {sections,introduction,appearance}=site.current.snapshot.material;
    const name=sections.profile.translations[locale].name;
    assert.equal(await page.locator('h1').innerText(),name);
    assert.equal(await page.locator('html').getAttribute('lang'),locale==='zh'?'zh-CN':'en');
    assert.equal(await page.locator('.public-preview').getAttribute('data-preview-palette'),appearance.palette);
    assert.equal(await page.locator('.public-intro').textContent(),introduction.entries[0].translations[locale]);
    for(const id of ['education','experience','projects','skills','awards']){
      const entry=sections[id].entries[0].translations[locale];
      assert.ok((await page.locator('#'+id).innerText()).includes(entry.organization??entry.title??entry.name));
    }
    const img=page.locator('.public-project-image');
    await img.scrollIntoViewIfNeeded();
    await img.evaluate(image=>image.decode());
    await page.evaluate(()=>scrollTo(0,0));
    for(const width of [320,390,640,641,768,1024,1280,1440]){
      await layout(page,width);
      if([390,768,1280,1440].includes(width))await shot(page,new URL(site.origin).hostname.split('.')[0]+'-'+locale+'-'+width);
    }
  }
  // Generate two synthetic charts before publication. The browser must fetch them back via /media/.
  const charts=new Map();
  for(const site of [alice,bob]){
    const png=await a.evaluate(map=>{
      const canvas=document.createElement('canvas');
      canvas.width=640;
      canvas.height=160;
      const c=canvas.getContext('2d');
      c.scale(640/1200,160/300);
      c.fillStyle=map?'#e1ede3':'#252955';
      c.fillRect(0,0,1200,300);
      if(map){
        c.translate(600,150);
        c.rotate(-0.28);
        for(let x=-700;x<700;x+=105)for(let y=-400;y<400;y+=78){
          c.fillStyle=(x+y)%3?'#f9f7ee':'#a9c5af';
          c.fillRect(x,y,90,62);
        }
        c.strokeStyle='#245844';
        c.lineWidth=9;
        c.lineJoin='round';
        c.beginPath();
        for(const [x,y] of [[-500,-96],[-287,-96],[-287,-18],[28,-18],[28,60],[238,60],[238,138],[448,138]]){
          c.lineTo(x,y);
          c.fillStyle='#ca6530';
          c.fillRect(x-14,y-14,28,28);
        }
        c.stroke();
      }else{
        for(let x=0;x<1200;x+=5){
          const h=12+115*Math.abs(Math.sin(x*.013)*Math.cos(x*.046)*Math.sin(x*.28));
          c.fillStyle=x<720?'#9ae1da':'#abaeee';
          c.fillRect(x,150-h,3,h*2);
        }
      }
      return canvas.toDataURL().split(',')[1];
    },site===alice);
    const bytes=Buffer.from(png,'base64');
    console.log(site.origin,'chart bytes',bytes.length);
    charts.set(site,bytes);
    site.setImage(bytes);
  }
  return {alice,bob,a,b,context,requests,errors,charts,visit,layout,shot,check,
    phase(value){phase=value;},stopCapture(){capture=false;}};
}

test('S5 sticky visitor anchors show one divider and preserve keyboard focus',async t=>{
  const {alice,bob,a,b,visit,context,errors}=await openSites(t,'anchors-');
  for(const [site,page] of [[alice,a],[bob,b]]){
    extendProfile(site);
    site.publish();
    await page.setViewportSize({width:430,height:775});
    await visit(page,site.origin+'/');
    const profile=page.locator('#profile');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.waitForURL(site.origin+'/#profile');
    assert.ok(await profile.evaluate(el=>el===document.activeElement&&getComputedStyle(el).outlineStyle!=='none'));
    await page.keyboard.press('Tab');
    assert.ok(await page.locator('main a').first().evaluate(el=>el===document.activeElement&&el.matches(':focus-visible')));
    const home=page.locator('.public-nav-home');
    await home.click();
    assert.ok(await profile.evaluate(el=>el===document.activeElement&&getComputedStyle(el).outlineStyle==='none'));
    await home.click();
    for(const lang of ['/en','/']){
      await page.locator('.public-nav-language').click();
      await page.waitForURL(site.origin+lang+'#profile');
      assert.ok(await profile.evaluate(el=>el===document.activeElement&&getComputedStyle(el).outlineStyle==='none'));
    }
    await home.focus();
    await page.keyboard.press('Enter');
    assert.ok(await profile.evaluate(el=>el===document.activeElement&&getComputedStyle(el).outlineStyle!=='none'));
    for(const [link,path] of [['a[href="#projects"]','/#projects'],['.public-nav-language','/en#projects'],
      ['a[href="#education"]','/en#education']]){
      await page.locator('nav '+link).click();
      await page.waitForURL(site.origin+path);
      await page.locator('nav [aria-current="location"][href="'+new URL(page.url()).hash+'"]').waitFor({timeout:3000});
      assert.equal((await page.locator('nav').boundingBox()).y,0);
      if(path.endsWith('#projects')){
        const links=page.locator('.public-project-link');
        assert.equal(await links.count(),2);
        await links.first().hover();
        assert.ok(await links.evaluateAll(nodes=>nodes.every(node=>{
          const style=getComputedStyle(node);
          return style.textDecorationLine==='underline'&&style.borderBottomWidth==='0px';
        })));
      }
      const rule=await page.locator('.public-nav-divider').boundingBox();
      const section=await page.locator('main > :target').boundingBox();
      const title=await page.locator('main > :target > h2').boundingBox();
      assert.equal(rule.height,1);
      assert.ok(section.y+1<=rule.y+rule.height&&title.y>rule.y+rule.height&&title.y+title.height<775,page.url());
      if(path.endsWith('#projects')){
        const links=page.locator('.public-project-link');
        await links.first().focus();
        await page.keyboard.press('Tab');
        assert.ok(await links.last().evaluate(el=>el===document.activeElement&&el.matches(':focus-visible')&&
          getComputedStyle(el).outlineStyle!=='none'));
      }
    }
    await page.evaluate(()=>scrollBy(0,-100));
    assert.ok(await page.locator('#education').evaluate(el=>
      el.getBoundingClientRect().top>document.querySelector('nav').getBoundingClientRect().bottom&&
      getComputedStyle(el).borderTopWidth==='1px'&&getComputedStyle(el).borderTopColor!=='transparent'));
    for(const id of ['education','experience','projects','skills','awards','contact','projects','projects']){
      const anchor=page.locator('nav a[href="#'+id+'"]');
      await anchor.focus();
      await page.keyboard.press('Enter');
      const target=page.locator('main > #'+id);
      await page.locator('main > #'+id+':target:focus').waitFor({timeout:3000});
      const label=target.locator(':scope > :first-child');
      assert.equal(await target.getAttribute('tabindex'),'-1');
      assert.equal(await target.getAttribute('aria-labelledby'),await label.getAttribute('id'));
      assert.ok(await label.evaluate(el=>{
        const style=getComputedStyle(el);
        const box=el.getBoundingClientRect();
        return el.textContent.trim()&&box.top>=document.querySelector('nav').getBoundingClientRect().bottom&&
          box.bottom<innerHeight&&style.outlineStyle==='solid'&&style.outlineWidth==='2px';
      }),id);
      if(id==='projects'){
        await page.keyboard.press('Tab');
        assert.ok(await target.locator('a').first().evaluate(el=>el===document.activeElement&&el.matches(':focus-visible')));
      }
    }
    await page.setViewportSize({width:430,height:200});
    await page.locator('nav[data-tall]').waitFor({timeout:3000});
    assert.equal(await page.locator('nav').evaluate(el=>getComputedStyle(el).position),'static');
    assert.equal(await page.locator('main').evaluate(el=>getComputedStyle(el).paddingTop),'0px');
  }
  assert.deepEqual(errors,[]);
  await context.close();
});

test('S5 isolated bilingual sites, draft, withdrawal and responsive layout',async t=>{
  const {alice,bob,a,b,context,requests,errors,visit,layout,shot,check,stopCapture}=await openSites(t);
  alice.publish();
  bob.publish();
  await Promise.all([visit(a,alice.origin+'/'),visit(b,bob.origin+'/')]);
  for(const [page,site] of [[a,alice],[b,bob]]){
    await check(page,site,'zh');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>document.activeElement.className),'public-skip');
    await page.keyboard.press('Enter');
    await page.waitForURL(site.origin+'/#profile');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'profile');
    await page.locator('a[href="#projects"]').focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(site.origin+'/#projects');
    await page.locator('.public-nav-language[href="/en#projects"]').waitFor({timeout:3000});
    await page.locator('.public-nav-language').focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(site.origin+'/en#projects');
    await visit(page,site.origin+'/');
    await visit(page,site.origin+'/en');
    await check(page,site,'en');
    await visit(page,site.origin+'/en');
    await page.locator('.public-nav-language').click();
    await page.waitForURL(site.origin+'/');
  }
  const original=await a.locator('main').innerHTML();
  const other=await b.locator('main').innerHTML();
  alice.draft.material.introduction.entries[0].translations.zh='仅供私人草稿';
  alice.draft.basis.introduction++;
  await visit(a,alice.origin+'/');
  assert.equal(await a.locator('main').innerHTML(),original);
  await a.locator('img').evaluate(image=>image.decode());
  await shot(a,'alice-private-edit');
  alice.withdraw();
  await visit(a,alice.origin+'/',404);
  await shot(a,'alice-withdrawn');
  assert.equal(await a.locator('strong').textContent(),'404');
  await visit(a,alice.origin+'/en',404);
  await shot(a,'alice-withdrawn-en');
  await visit(b,bob.origin+'/');
  assert.equal(await b.locator('main').innerHTML(),other);
  await b.locator('img').evaluate(image=>image.decode());
  await shot(b,'bob-after-withdrawal');
  const media=requests.filter(row=>row.url.startsWith(bob.origin+'/media/'));
  assert.ok(media.length>=2&&media.every(row=>row.status===200&&row.sha256===media[0].sha256));
  stopCapture();
  // Stress the same renderer with unbroken strings, sparse sections and missing images.
  const {sections,appearance}=alice.draft.material;
  const long='Unbroken'.repeat(28);
  Object.assign(sections.education.entries[0].translations.en,{title:long,period:long,grade:long});
  Object.assign(sections.experience.entries[0].translations.en,{period:long,description:long+'\n'+long});
  sections['site-text'].navigation.en.projects='Projects'.repeat(20);
  sections.skills.entries=[];
  sections.awards.entries=[];
  appearance.palette='custom';
  appearance.customColors={background:'#162834',accent:'#93d6eb'};
  alice.publish();
  alice.objects.clear();
  await visit(a,alice.origin+'/en');
  await a.evaluate(()=>scrollTo(0,document.body.scrollHeight));
  await a.locator('img').waitFor({state:'detached',timeout:4000});
  assert.equal(await a.locator('#skills,#awards,a[href="#skills"],a[href="#awards"]').count(),0);
  for(const width of [320,390,641,768,1280])await layout(a,width);
  await shot(a,'long-text');
  alice.setImage(fixturePng,'avatar');
  alice.publish();
  alice.objects.clear();
  await visit(a,alice.origin+'/');
  await a.locator('img').waitFor({state:'detached',timeout:4000});
  assert.equal(await a.locator('.public-portrait').innerText(),'AL');
  assert.deepEqual(errors,[]);
  await context.close();
});

// Small synthetic PNGs for the actual avatar and project bindings, including replacement versions.
async function emblem(page,initials,color){
  const data=await page.evaluate(({initials,color})=>{
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=320;
    const c=canvas.getContext('2d');
    c.translate(160,160);
    c.fillStyle=color;
    c.beginPath();
    c.arc(0,0,158,0,2*Math.PI);
    c.fill();
    c.clip();
    c.strokeStyle='#ffffff66';
    c.lineWidth=2;
    for(let n=-6;n<=6;n++){
      c.beginPath();
      if(initials==='AL')c.ellipse(94,-112,140+n*13,195+n*13,0.5,0,2*Math.PI);
      else{
        for(let x=-160;x<=160;x++)c.lineTo(x,Math.sin(x*.025+n*.32)*28+n*18);
      }
      c.stroke();
    }
    c.fillStyle=color;
    c.beginPath();
    c.arc(0,0,86,0,2*Math.PI);
    c.fill();
    c.fillStyle='white';
    c.font='72px Georgia,serif';
    c.textAlign='center';
    c.fillText(initials,0,24);
    return canvas.toDataURL().split(',')[1];
  },{initials,color});
  return Buffer.from(data,'base64');
}

async function chart(page,colors){
  const data=await page.evaluate(colors=>{
    const canvas=document.createElement('canvas');
    canvas.width=640;
    canvas.height=160;
    const c=canvas.getContext('2d');
    c.fillStyle=colors[0];
    c.fillRect(0,0,640,160);
    for(const [i,color] of colors.slice(1).entries()){
      c.fillStyle=c.strokeStyle=color;
      c.lineWidth=3;
      c.beginPath();
      for(let x=0;x<=640;x+=64){
        const y=80+Math.sin(x/78+i)*36+i*16;
        c.lineTo(x,y);
        c.fillRect(x-4,y-4,8,8);
      }
      c.stroke();
    }
    return canvas.toDataURL().split(',')[1];
  },colors);
  return Buffer.from(data,'base64');
}

test('S5 multiple entries, localized contact, media replacement and unavailable states',async t=>{
  const {alice,bob,a,b,context,requests,errors,charts,visit,layout,shot,phase}=await openSites(t,'multi-');
  const home=alice.origin+'/';
  const loadImages=async page=>{
    const images=page.locator('main img');
    assert.equal(await images.count(),3);
    for(const img of await images.all()){
      await img.scrollIntoViewIfNeeded();
      await img.evaluate(node=>node.decode());
    }
    await page.evaluate(()=>scrollTo(0,0));
    return images.evaluateAll(nodes=>nodes.map(n=>n.src));
  };
  const imageHashes=urls=>urls.map(url=>{
    const response=requests.findLast(r=>r.url===url);
    assert.equal(response.status,200);
    return response.sha256;
  });
  await visit(a,home,404);
  const unavailable=await a.locator('main').innerHTML();
  await shot(a,'unpublished');
  for(const [page,site,slug] of [[a,alice,'alice'],[b,bob,'bob']]){
    extendProfile(site);
    const {sections}=site.draft.material;
    sections['site-text'].translations.zh.kaggleLabel='相关资料';
    sections['site-text'].translations.en.kaggleLabel='Related details';
    const [first,second]=sections.projects.entries;
    const avatar=await emblem(page,sections.profile.shared.avatarInitials,site===alice?'#20634c':'#3e448a');
    const series=await chart(page,site===alice?['#f1eadb','#19674c','#bf5628']:['#e3e6fa','#352f71','#5278b6','#31918f']);
    site.setImages({['project:'+second.id]:series,avatar,['project:'+first.id]:charts.get(site)});
    site.publish();
    for(const locale of ['zh','en']){
      const url=site.origin+(locale==='zh'?'/':'/en');
      await visit(page,url);
      const urls=await loadImages(page);
      assert.deepEqual(imageHashes(urls),[avatar,charts.get(site),series].map(sha256));
      assert.equal(await page.locator('.public-portrait img').getAttribute('alt'),sections.profile.translations[locale].avatarLabel);
      assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),url);
      assert.equal(await page.locator('meta[property="og:url"]').getAttribute('content'),url);
      for(const id of ['education','experience','projects']){
        const rows=page.locator('#'+id+' article');
        assert.equal(await rows.count(),2);
        for(const [index,entry] of sections[id].entries.entries()){
          const text=entry.translations[locale];
          assert.equal(await rows.nth(index).locator('h3').textContent(),text.organization??text.title);
        }
      }
      const labels=await page.locator('.public-project-link').evaluateAll(links=>links.map(a=>a.getAttribute('aria-label')));
      assert.equal(new Set(labels).size,2);
      for(const [i,row] of sections.projects.entries.entries())assert.ok(labels[i].includes(row.translations[locale].title));
      assert.equal(await page.locator('.public-contact-links a').getAttribute('href'),
        'mailto:'+sections.links.shared.email.replace('+','%2B'));
      for(const width of [320,390,640,641,768,1024,1280,1440]){
        await layout(page,width);
        const course=page.locator('#education article').last();
        // Read both boxes in one layout frame; resizing can move the page between protocol calls.
        const [category,title]=await course.evaluate(node=>['.public-secondary','.public-course'].map(selector=>{
          const {y,height}=node.querySelector(selector).getBoundingClientRect();
          return {y,height};
        }));
        assert.ok(category.height>0&&title.height>0);
        assert.ok(category.y+category.height<=title.y+1,JSON.stringify({slug,locale,width,category,title}));
        if([390,768,1280,1440].includes(width))await shot(page,slug+'-'+locale+'-'+width);
      }
      await page.locator('a[href="#projects"]').focus();
      await page.keyboard.press('Enter');
      await page.locator('nav [aria-current="location"][href="#projects"]').waitFor({timeout:3000});
      assert.equal(await page.locator('[aria-current]').count(),1);
    }
  }
  const old=await loadImages(a),other=await loadImages(b);
  const otherHashes=imageHashes(other);
  const [first,second]=alice.draft.material.sections.projects.entries;
  const updated=await emblem(a,'AL','#9c492b');
  const updatedChart=await chart(a,['#2a3945','#d0efe7','#e6976d','#f2df95']);
  alice.setImages({avatar:updated,['project:'+first.id]:charts.get(alice),['project:'+second.id]:updatedChart});
  alice.draft.basis.files++;
  phase('draft-');
  await visit(a,home);
  assert.deepEqual(await loadImages(a),old);
  await shot(a,'before-replace');
  alice.publish();
  phase('replaced-');
  for(const path of ['/','/en']){
    await visit(a,alice.origin+path);
    const fresh=await loadImages(a);
    assert.deepEqual(imageHashes(fresh),[updated,charts.get(alice),updatedChart].map(sha256));
    assert.ok(fresh.every(url=>!old.includes(url)));
    await shot(a,path==='/'?'after-replace':'after-replace-en');
  }
  // Request obsolete URLs as images. WebKit treats a navigation to the empty 404 as a download.
  for(const url of old){
    const result=await a.evaluate(src=>new Promise(resolve=>{
      const image=new Image();
      image.onload=()=>resolve('loaded');
      image.onerror=()=>resolve('error');
      image.src=src;
    }),url);
    assert.equal(result,'error');
    const response=requests.findLast(row=>row.url===url);
    assert.equal(response.status,404);
    assert.equal(response.sha256,sha256(Buffer.alloc(0)));
    for(const key of cacheHeaders)assert.equal(response.headers[key],'no-store');
  }
  phase('disabled-');
  alice.enabled=false;
  await visit(a,home,404);
  assert.equal(await a.locator('main').innerHTML(),unavailable);
  await shot(a,'disabled');
  alice.enabled=true;
  alice.withdraw();
  phase('withdrawn-');
  for(const path of ['/','/en'])await visit(a,alice.origin+path,404);
  await visit(b,bob.origin+'/');
  assert.deepEqual(await loadImages(b),other);
  assert.deepEqual(imageHashes(other),otherHashes);
  await shot(b,'bob-still-live');

  const {sections,appearance}=alice.draft.material;
  sections.links.shared.linkedInDisplayName='FieldworkAndCartography'.repeat(8);
  sections.links.translations.en={linkedInLabel:'Professional profile',linkedInHref:home+'en#experience'};
  appearance.customColors={background:'#162834',accent:'#93d6eb'};
  for(const palette of ['default','white','custom']){
    phase(palette+'-');
    appearance.palette=palette;
    alice.draft.basis.appearance++;
    alice.publish();
    await visit(a,home+'en');
    await loadImages(a);
    assert.equal(await a.locator('[data-preview-palette]').getAttribute('data-preview-palette'),palette);
    assert.equal(await a.locator('.public-contact-links a').last().innerText(),sections.links.shared.linkedInDisplayName);
    for(const width of [320,390,768,1280])await layout(a,width);
    await a.locator('.public-project-link').first().focus();
    await a.keyboard.press('Enter');
    await a.locator('nav [aria-current="location"][href="#contact"]').waitFor({timeout:3000});
    await a.mouse.move(1,1);
    await a.locator('#contact').screenshot({path:join(output,'multi-contact-'+palette+'.png')});
  }
  assert.deepEqual(errors,[]);
  await context.close();
});

test('S5 large text, narrow reflow, extreme PNGs and history after republication',async t=>{
  const {alice,bob,a,context,requests,errors,visit,layout,shot,phase}=await openSites(t,'reflow-');
  extendProfile(alice);
  const [first,second]=alice.draft.material.sections.projects.entries;
  const [wide,tall]=(await a.evaluate(()=>[false,true].map(vertical=>{
    const canvas=document.createElement('canvas');
    canvas.width=vertical?80:768;
    canvas.height=vertical?768:80;
    const ctx=canvas.getContext('2d');
    if(vertical){ctx.translate(80,0);ctx.rotate(Math.PI/2);}
    ctx.fillStyle='#e1ede6';
    ctx.fillRect(0,0,768,80);
    ctx.fillStyle='#20634c';
    ctx.fillRect(0,38,768,4);
    for(let x=16;x<768;x+=49){
      ctx.fillStyle=x%2?'#b45228':'#20634c';
      ctx.fillRect(x-8,32,16,16);
    }
    return canvas.toDataURL().split(',')[1];
  }))).map(data=>Buffer.from(data,'base64'));
  alice.setImages({avatar:wide,['project:'+first.id]:wide,['project:'+second.id]:tall});
  alice.publish();
  bob.publish();
  const url=alice.origin+'/en';
  await visit(a,url);
  for(const img of await a.locator('main img').all())await img.evaluate(async node=>{
    node.loading='eager';
    await node.decode();
  });
  // 1280 x 900 at 400% browser zoom leaves 320 x 225 CSS pixels for reflow.
  await a.setViewportSize({width:320,height:225});
  await a.locator('nav[data-tall]').waitFor({timeout:3000});
  assert.equal(await a.evaluate(()=>document.documentElement.scrollWidth),320);
  assert.equal(await a.locator('nav').evaluate(n=>getComputedStyle(n).position),'static');
  const sizes=await a.locator('.public-project-image').evaluateAll(images=>images.map(i=>
    [i.naturalWidth,i.naturalHeight,i.width,i.height]));
  assert.deepEqual(sizes.map(row=>row.slice(0,2)),[[768,80],[80,768]]);
  for(const [w,h,width,height] of sizes){
    assert.ok(height>0&&width>0&&height<=225&&width<=320);
    assert.ok(Math.abs(w*height-h*width)<=Math.max(w,h));
  }
  assert.equal(await a.locator('.public-portrait img').evaluate(i=>getComputedStyle(i).objectFit),'contain');
  await shot(a,'zoom');
  await a.evaluate(()=>{document.documentElement.style.fontSize='200%';});
  for(const width of [320,390,641,768,1280])await layout(a,width);
  for(const selector of ['.public-intro','.public-contact-links dd','#education h3']){
    assert.equal(await a.locator(selector).first().evaluate(n=>getComputedStyle(n).fontSize),'32px');
  }
  assert.equal(await a.locator('#education .public-secondary').first().evaluate(n=>getComputedStyle(n).fontSize),'26px');
  await layout(a,390);
  await shot(a,'large');

  // Traverse actual document history. Re-reading an earlier entry must use the current release.
  const intro=alice.draft.material.introduction.entries[0].translations;
  await visit(a,bob.origin+'/');
  for(const revision of [2,3]){
    intro.en='Field notes · edition '+revision;
    alice.draft.basis.introduction++;
    alice.publish();
    phase('edition'+revision+'-');
    await a.goBack();
    await a.locator('.public-intro').filter({hasText:intro.en}).waitFor({timeout:4000});
    assert.equal(a.url(),url);
    const avatar=a.locator('.public-portrait img');
    await avatar.evaluate(i=>i.decode());
    assert.ok((await avatar.getAttribute('src')).includes('/'+revision+'/'));
    await a.goForward();
    assert.equal(await a.locator('h1').innerText(),'陈远舟');
  }
  alice.withdraw();
  phase('history-');
  await a.goBack();
  assert.equal(a.url(),url);
  assert.equal(await a.locator('strong').innerText({timeout:4000}),'404');
  assert.equal(await a.locator('main img,.public-intro').count(),0);
  await a.setViewportSize({width:320,height:225});
  for(const status of [404,503]){
    if(status===503){
      alice.publish();
      alice.current.snapshot=null;
      phase('unavailable-');
      await visit(a,url,503);
    }
    const width=await a.evaluate(()=>{
      document.documentElement.style.fontSize='200%';
      return document.documentElement.scrollWidth;
    });
    assert.equal(width,320,'large text on '+status);
  }
  for(const label of ['edition2-','edition3-','history-']){
    const response=requests.findLast(row=>row.phase===label&&row.url===url);
    assert.equal(response.status,label==='history-'?404:200);
    for(const key of cacheHeaders)assert.equal(response.headers[key],'no-store');
  }
  assert.deepEqual(errors,[]);
  await context.close();
});

test('S5 Chinese education dates at double text size keep months and separators together',async t=>{
  const {alice,a,visit,layout,errors,context}=await openSites(t,'dates-');
  extendProfile(alice);
  alice.publish();
  await visit(a,alice.origin+'/');
  await a.evaluate(()=>{document.documentElement.style.fontSize='200%';});
  for(const width of [390,320]){
    await layout(a,width);
    const lines=await a.locator('#education article:last-child b').evaluate(date=>{
      const range=document.createRange(),rows=new Map();
      for(let i=0;i<date.textContent.length;i++){
        range.setStart(date.firstChild,i);
        range.setEnd(date.firstChild,i+1);
        const y=range.getBoundingClientRect().top;
        rows.set(y,(rows.get(y)??'')+date.textContent[i]);
      }
      return [...rows.values()].map(row=>row.trim()).filter(Boolean);
    });
    assert.ok(['2019.07 – 2019.08','2019.07 –|2019.08','2019.07|– 2019.08'].includes(lines.join('|')),
      width+'px '+JSON.stringify(lines));
  }
  assert.deepEqual(errors,[]);
  await context.close();
});

// Exercise the persisted branch even when an automation engine declines to cache no-store pages.
test('S5 simulated persisted transitions conceal the old page and request the current document once',async t=>{
  const {alice,bob,a,b,visit,requests,errors,context,phase}=await openSites(t,'restore-');
  alice.publish();
  bob.publish();
  const url=alice.origin+'/en';
  await visit(a,url);
  await visit(b,bob.origin+'/');
  const other=await b.locator('main').innerHTML();
  await a.locator('a[href="#projects"]').click();
  await a.locator('a[href="/#projects"]').waitFor({timeout:3000});
  const historyLength=await a.evaluate(()=>history.length);
  const hide=async()=>assert.deepEqual(await a.evaluate(()=>{
    dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
    return [document.title,document.querySelector('main,img,nav'),document.body.innerText.includes('Alice')];
  }),['',null,false]);
  const restore=()=>a.evaluate(()=>{
    for(let i=0;i<2;i++)dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
    return document.querySelector('main')===null;
  });
  for(const step of [2,3,'withdrawn']){
    await hide();
    phase(String(step));
    if(step==='withdrawn')alice.withdraw();
    else{
      alice.draft.material.introduction.entries[0].translations.en='Field notes · edition '+step;
      alice.draft.basis.introduction++;
      alice.publish();
    }
    const [response,closed]=await Promise.all([a.waitForNavigation({timeout:5000}),restore()]);
    assert.ok(closed);
    assert.equal(response.status(),step==='withdrawn'?404:200);
    for(const key of cacheHeaders)assert.equal(response.headers()[key],'no-store');
    assert.equal(a.url(),url+'#projects');
    assert.equal(await a.evaluate(()=>history.length),historyLength);
    if(step==='withdrawn'){
      assert.equal(await a.locator('strong').innerText(),'404');
      assert.doesNotMatch(await a.locator('body').innerText(),/Alice|Field notes/);
    }else{
      assert.equal(await a.locator('.public-intro').innerText(),'Field notes · edition '+step);
      assert.equal(await a.locator('.public-nav-language').getAttribute('href'),'/#projects');
    }
    assert.equal(requests.filter(r=>r.phase===String(step)&&r.url===url).length,1);
  }
  phase('network-failure');
  alice.publish();
  await visit(a,url);
  await hide();
  let attempts=0;
  await a.route(url,route=>{attempts++;return route.abort('failed');});
  const failed=a.waitForEvent('requestfailed',{predicate:r=>r.url()===url&&r.isNavigationRequest(),timeout:5000});
  assert.ok(await restore());
  await failed;
  assert.equal(attempts,1);
  assert.doesNotMatch(await a.locator('body').innerText({timeout:3000}),/Alice Lin|Field notes/);
  assert.equal(await b.locator('main').innerHTML(),other);
  assert.deepEqual(errors,[]);
  await context.close();
});

for(const status of [404,503])test('S5 simulated persisted error recovery from '+status,async t=>{
  const {alice,bob,a,b,visit,requests,errors,context,phase}=await openSites(t,'error-'+status+'-');
  const en=status===404;
  const url=alice.origin+(en?'/en':'/');
  alice.publish();
  if(status===404)alice.withdraw();
  else alice.current.snapshot=null;
  bob.publish();
  await visit(b,bob.origin+'/');
  const other=await b.locator('main').innerHTML();
  await visit(a,url,status);
  const length=await a.evaluate(()=>history.length);
  for(const expected of [status,200]){
    assert.equal(await a.locator('strong').innerText(),String(status));
    assert.equal(await a.locator('meta[name=robots]').getAttribute('content'),'noindex,nofollow');
    assert.equal(await a.locator('main a').getAttribute('href'),en?'/':'/en');
    const nonce=await a.locator('style').evaluate(node=>node.nonce);
    const policy=requests.findLast(r=>r.url===url).headers['content-security-policy'];
    assert.ok(nonce&&policy.includes("script-src 'nonce-"+nonce+"'"));
    assert.deepEqual(await a.locator('script').evaluateAll(nodes=>nodes.map(n=>n.nonce)),[nonce]);
    const label=status+'-to-'+expected;
    phase(label);
    await a.evaluate(()=>dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
    assert.equal(await a.locator('main').count(),0);
    if(expected===200)alice.publish();
    const [response]=await Promise.all([a.waitForNavigation({timeout:5000}),a.evaluate(()=>{
      for(let i=0;i<2;i++)dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
    })]);
    assert.equal(response.status(),expected);
    for(const key of cacheHeaders)assert.equal(response.headers()[key],'no-store');
    assert.equal(a.url(),url);
    assert.equal(await a.evaluate(()=>history.length),length);
    assert.equal(requests.filter(r=>r.phase===label&&r.url===url).length,1);
  }
  assert.equal(await a.locator('h1').innerText(),en?'Alice Lin':'林知夏');
  assert.equal(await b.locator('main').innerHTML(),other);
  assert.deepEqual(errors,[]);
  await context.close();
});
