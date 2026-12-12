// Run after the Users build. Playwright intercepts both .test origins in one context, with no public listener.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';
import {sha256} from '../../scripts/j1-a/inputs.mjs';
import {fixturePng} from '../fixtures/private-assets.mjs';
import {publicSites} from '../fixtures/s5-public-sites.mjs';

const engine=process.argv[2]??'chromium';
const output=process.env.S5_EVIDENCE;
assert.ok(output&&process.env.S5_PLAYWRIGHT_MODULE);
mkdirSync(output,{recursive:true});
const pw=await import(pathToFileURL(process.env.S5_PLAYWRIGHT_MODULE).href);
assert.ok(['chromium','webkit','firefox'].includes(engine));

test('S5 isolated bilingual sites, draft, withdrawal and responsive layout',async t=>{
  const {alice,bob,mf}=publicSites();
  t.after(()=>mf.dispose());
  const browser=await pw[engine].launch();
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block',
    ...(process.env.S5_VIDEO?{recordVideo:{dir:output,size:{width:1280,height:900}}}:{})});
  const requests=[],errors=[];
  let capture=process.env.S5_CAPTURE;
  t.after(()=>writeFileSync(join(output,'network.json'),JSON.stringify({engine,version:browser.version(),requests,errors},null,2)));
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
      const suffix=url.pathname.startsWith('/media/')?'project.png':(url.pathname==='/en'?'en':'zh')+'-'+response.status+'.html';
      writeFileSync(join(output,url.hostname.split('.')[0]+'-'+suffix),body);
    }
    requests.push({url:url.href,status:response.status,headers,sha256:sha256(body)});
    await route.fulfill({status:response.status,headers,body});
  });
  const a=await context.newPage(),b=await context.newPage();
  for(const page of [a,b])page.on('pageerror',error=>errors.push(error.message));
  const shot=(page,name)=>page.screenshot({path:join(output,name+'.png'),fullPage:true});
  const visit=async(page,url,status=200)=>{
    const result=url===page.url()?await page.reload():await page.goto(url);
    assert.equal(result.status(),status,url);
    assert.equal(result.headers()['cache-control'],'no-store');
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
    for(const width of [320,390,640,641,768,1024,1280]){
      await layout(page,width);
      if([390,768,1280].includes(width))await shot(page,new URL(site.origin).hostname.split('.')[0]+'-'+locale+'-'+width);
    }
  }
  // Generate two synthetic charts before publication. The browser must fetch them back via /media/.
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
    site.setImage(bytes);
  }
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
  capture=false;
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
