import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';
import {introductionPath} from '../../lib/editor/introduction-dto.ts';
import {resumeTextPath,textSections} from '../../lib/editor/resume-text.ts';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {openS49Browser} from '../s49/browser.mjs';
import {safeEnv} from '../j1-a/inputs.mjs';
import {child,portClosed,stopChild} from '../j1-a/target.mjs';

const chrome='chrome';
const editor='/dashboard/editor';
const nameField=locale=>'.editor-pane [data-edit-field="name"][data-edit-locale="'+locale+'"]';
const dialog='dialog[open]';
const previewName=dialog+' [data-site-section="profile"] h1 [data-preview-value="name"]';
const source=dialog+' select[aria-label="来源"], '+dialog+' select[aria-label="Source"]';
const language=dialog+' select[aria-label="内容语言"], '+dialog+' select[aria-label="Content language"]';
const cookieName=/^__Host-ecv-users-session(?:[.]\d+)?$/;

const workspace=new Set(['/account','/dashboard',editor]);
const readApi=new Set([introductionPath,savedPreviewPath,...textSections.map(section=>resumeTextPath+'/'+section)]);
const icons=/^\/(?:favicon[.]ico|apple-touch-icon(?:-precomposed)?[.]png)$/;

export function j3BrowserRoute(url,method){
  const path=url.pathname;
  if(method==='POST'){
    if(url.search)return;
    if(path==='/api/account/login')return 'login';
    if(path==='/api/account/logout')return 'logout';
    return;
  }
  if(!['GET','HEAD'].includes(method))return;
  if(workspace.has(path))return 'workspace';
  if(path==='/login')return 'login-page';
  if(readApi.has(path))return path===savedPreviewPath?(method==='HEAD'?'preview-head':'preview'):'text';
  if(path.startsWith('/_next/static/')||icons.test(path))return 'asset';
}

export function j3SessionCookie(cookies,origin){
  const session=cookies.filter(cookie=>cookieName.test(cookie.name));
  assert.ok(session.length&&session.every(cookie=>cookie.secure&&cookie.httpOnly&&cookie.path==='/'&&
    (!cookie.domain||cookie.domain===new URL(origin).hostname)),'J3_BROWSER_COOKIE_SCOPE');
  return session.map(cookie=>cookie.name+'='+cookie.value).join('; ');
}

function installCookies(browser,cookie,origin){
  const domain=new URL(origin).hostname;
  const cookies=cookie.split('; ').map(pair=>{
    const index=pair.indexOf('=');
    const name=pair.slice(0,index),value=pair.slice(index+1);
    assert.ok(index>0&&cookieName.test(name)&&value,'J3_BROWSER_COOKIE_NAME');
    return {name,value,domain,path:'/',secure:true,httpOnly:true,sameSite:'Lax'};
  });
  return browser.native.setCookies(cookies);
}

function shown(browser,selector,value,attribute='textContent'){
  return browser.ready(`return document.querySelector(arguments[0])?.[arguments[2]]===arguments[1];`,selector,value,attribute);
}

async function select(browser,selector,value){
  await browser.ready('return !!document.querySelector(arguments[0]);',selector);
  await browser.exec(`const select=document.querySelector(arguments[0]);
    if(![...select.options].some(option=>option.value===arguments[1]))throw Error('J3_BROWSER_PREVIEW_OPTION');
    select.value=arguments[1];select.dispatchEvent(new Event('change',{bubbles:true}));`,selector,value);
}

async function loadProfile(browser,names,{reload=false}={}){
  if(reload)await browser.native.reload();
  else await browser.native.navigate(editor+'#profile');
  for(const locale of ['zh','en'])await shown(browser,nameField(locale),names[locale],'value');
}

function message(browser,zh,en){
  return browser.ready(`const text=document.querySelector(arguments[0])?.textContent;
    return text===arguments[1]||text===arguments[2];`,dialog+' [role="status"]',zh,en);
}

async function click(browser,selector){
  await browser.ready(`const element=document.querySelector(arguments[0]);
    if(!element?.getClientRects().length||element.matches(':disabled'))return false;
    element.scrollIntoView({block:'center',inline:'nearest'});
    const box=element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(Math.round(box.x+box.width/2),Math.round(box.y+box.height/2)));`,selector);
  const [x,y]=await browser.exec(`const box=document.querySelector(arguments[0]).getBoundingClientRect();
    return [Math.round(box.x+box.width/2),Math.round(box.y+box.height/2)];`,selector);
  await browser.native.clickAt(x,y);
}

async function logout(browser){
  await browser.native.navigate('/account');
  const selector='.account-security .account-settings-row:last-child button';
  await click(browser,selector);
  await browser.ready('return location.pathname==="/login"&&!document.querySelector("dialog[open]");');
}

// Execute the same UI flow against either the prepared native admission or the
// Worker fixture. Qualification and acknowledgement are owned by the caller.
export async function verifyJ3BrowserFlow({browser,origin,initialCookie,first,second,login,confirmLogout,checkUnchanged}){
  await installCookies(browser,initialCookie,origin);
  await loadProfile(browser,first);
  await loadProfile(browser,first,{reload:true});
  const draft=first.en+' J3 draft';
  const field=nameField('en');
  await click(browser,field);
  await browser.exec(`const field=document.querySelector(arguments[0]);window.j3TrustedInput=false;
    field.addEventListener('input',event=>{window.j3TrustedInput=event.isTrusted;},{once:true});`,field);
  await browser.native.pressKey('Meta+a');
  await browser.native.typeKeys(draft);
  await shown(browser,field,draft,'value');
  assert.equal(await browser.exec('return window.j3TrustedInput;'),true,'J3_BROWSER_TRUSTED_INPUT');

  await click(browser,'.dashboard-header .dashboard-preview-button');
  await select(browser,language,'en');
  await shown(browser,previewName,draft);
  await message(browser,'当前草稿含未保存修改','Current draft includes unsaved changes');

  await select(browser,source,'saved');
  await message(browser,'已确认保存的私人草稿','Confirmed private saved draft');
  await shown(browser,previewName,first.en);
  await select(browser,language,'zh');
  await shown(browser,previewName,first.zh);
  assert.ok(await browser.exec('return document.querySelectorAll("dialog[open] .site-preview-revisions dl > div").length===10;'),
    'J3_BROWSER_PREVIEW_TEN_REVISIONS');
  await browser.screenshot('j3-private-saved-zh');

  await select(browser,source,'published');
  await message(browser,'已发布快照读取尚未开放。','Published snapshots are unavailable.');
  assert.equal(await browser.exec('return !!document.querySelector(arguments[0]);',previewName),false,'J3_BROWSER_PUBLISHED_CLOSED');

  await click(browser,'.site-preview-close');
  await shown(browser,field,draft,'value');
  await checkUnchanged();
  await logout(browser);
  await confirmLogout();
  await login(browser);
  await loadProfile(browser,second);
  await loadProfile(browser,second,{reload:true});
  await click(browser,'.dashboard-header .dashboard-preview-button');
  await select(browser,language,'en');
  await shown(browser,previewName,second.en);
  assert.equal(await browser.exec('return document.querySelector("dialog[open]").textContent.includes(arguments[0]);',draft),
    false,'J3_BROWSER_OTHER_OWNER_DRAFT');
  await select(browser,source,'saved');
  await message(browser,'已确认保存的私人草稿','Confirmed private saved draft');
  await shown(browser,previewName,second.en);
  await browser.screenshot('j3-switched-owner');
  return true;
}

// safaridriver delegates the loopback listener to the signed system XPC
// service. The launcher PID is not the listening PID.
function verifySafariListener(safari,port){
  assert.ok(safari.exitCode===null&&safari.signalCode===null,'J3_BROWSER_SAFARI_LAUNCHER');
  const options={encoding:'utf8',env:safeEnv,timeout:2500};
  const rows=execFileSync('/usr/sbin/lsof',['-nP','-iTCP:'+port,'-sTCP:LISTEN','-Fpn'],options).trim().split('\n');
  const pids=rows.filter(row=>/^p[0-9]+$/.test(row));
  const addresses=rows.filter(row=>row.startsWith('n')).map(row=>row.slice(1));
  assert.equal(pids.length,1,'J3_BROWSER_SAFARI_LISTENERS');
  assert.ok(addresses.includes('127.0.0.1:'+port)&&addresses.every(address=>
    address==='127.0.0.1:'+port||address==='[::1]:'+port),'J3_BROWSER_SAFARI_LOOPBACK');
  const command=execFileSync('/bin/ps',['-p',pids[0].slice(1),'-o','comm='],options).trim();
  assert.equal(command,'/System/Library/PrivateFrameworks/WebDriver.framework/Versions/A/XPCServices/com.apple.WebDriver.HTTPService.xpc/Contents/MacOS/com.apple.WebDriver.HTTPService',
    'J3_BROWSER_SAFARI_XPC');
}

export async function withJ3Browser({kind,origin,evidence,tools,port,root},verify){
  let safari,browser;
  try{
    if(kind!==chrome){
      assert.equal(kind,'safari','J3_BROWSER_KIND');
      assert.ok(await portClosed(port),'J3_BROWSER_SAFARI_PORT');
      safari=await child(tools.safari,root,['--port',String(port)],{},'safari-j3');
      for(let i=0;i<60&&await portClosed(port);i++)await wait(100);
      verifySafariListener(safari,port);
    }
    browser=await openS49Browser({kind,origin,evidence,playwrightModule:tools.playwright.path,
      safariDriver:safari?'http://127.0.0.1:'+port:undefined});
    return await verify(browser);
  }finally{
    try{await browser?.close();}
    finally{
      if(safari){
        await stopChild(safari);
        for(let i=0;i<20&&!await portClosed(port);i++)await wait(100);
        assert.ok(await portClosed(port),'J3_BROWSER_SAFARI_NOT_CLOSED');
      }
    }
  }
}
