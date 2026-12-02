import assert from 'node:assert/strict';
import {withJ3Browser} from '../../scripts/j3/browser-flow.mjs';
import {freeLocalPort} from '../../scripts/s49/native-services.mjs';

export async function performJ6BrowserRelease({kind,origin,root,evidence,browserBinding,cookie,command}){
  assert.ok(['chrome','safari'].includes(kind)&&/^https:\/\/localhost:\d+$/.test(origin));
  const cookies=cookie.split('; ').map(pair=>{
    const index=pair.indexOf('=');
    assert.ok(index>0&&pair.startsWith('__Host-ecv-users-session'));
    return {name:pair.slice(0,index),value:pair.slice(index+1),domain:'localhost',path:'/',httpOnly:true,secure:true,sameSite:'Lax'};
  });
  const port=kind==='safari'?await freeLocalPort():undefined;
  const tools={safari:{path:'/usr/bin/safaridriver'},playwright:{path:browserBinding.playwright.path}};
  return withJ3Browser({kind,origin,evidence,root,port,tools},async browser=>{
    const action=command.action;
    await browser.native.setCookies(cookies);
    await browser.native.navigate('/dashboard/editor?preview=publication');
    if(action==='publish'){
      await browser.ready(`return Array.from(document.querySelectorAll('#j6-saved-version option'))
        .some(option=>option.value===arguments[0]);`,command.sourceVersionId);
      await browser.exec(`const list=document.querySelector('#j6-saved-version');
        list.value=arguments[0];list.dispatchEvent(new Event('change',{bubbles:true}));`,command.sourceVersionId);
    }
    const selector='button[data-publication-action="'+action+'"]';
    await browser.ready('return document.querySelector(arguments[0])?.disabled===false;',selector);
    await browser.native.pointerClick(selector);
    const checked='dialog.publication-review[open] input[type=checkbox]';
    await browser.ready('return Boolean(document.querySelector(arguments[0]));',checked);
    await browser.native.pointerClick(checked);
    const confirm='dialog.publication-review[open] button.dashboard-action-primary';
    await browser.ready('return document.querySelector(arguments[0])?.disabled===false;',confirm);
    await browser.native.pointerClick(confirm);
    await browser.ready(`return Array.from(document.querySelectorAll('.publication-panel [role=status]')).some(row=>
      ['持久回执已确认。','The durable receipt is confirmed.'].includes(row.textContent));`);
    const screenshot='j6-native-'+kind+'-'+action;
    await browser.screenshot(screenshot);
    return {kind,action,screenshot};
  });
}
