import assert from 'node:assert/strict';
import {withJ3Browser} from '../../scripts/j3/browser-flow.mjs';
import {freeLocalPort} from '../../scripts/s49/native-services.mjs';

function click(browser,selector){
  return browser.native.pointerClick(selector);
}

async function visitVersions(browser,cookie){
  const session=cookie.split('; ').map(pair=>{
    const i=pair.indexOf('=');
    assert.ok(i>0&&pair.startsWith('__Host-ecv-users-session'));
    return {name:pair.slice(0,i),value:pair.slice(i+1),domain:'localhost',path:'/',httpOnly:true,secure:true,sameSite:'Lax'};
  });
  await browser.native.setCookies(session);
  await browser.native.navigate('/dashboard/history');
  const versions='.history-tabs button:nth-child(2)';
  await browser.ready('return Boolean(document.querySelector(arguments[0]));',versions);
  await click(browser,versions);
}

async function openNamed(browser,name){
  await browser.ready(`const label=Array.from(document.querySelectorAll('.history-important strong')).find(row=>row.textContent===arguments[0]);
    if(!label)return false; label.closest('button').dataset.j5NamedProof='';return true;`,name);
  await click(browser,'[data-j5-named-proof]');
  await browser.ready('return Boolean(document.querySelector("dialog[open] .history-version-actions"));');
}

export async function verifyJ5NativeBrowsers({browserBinding,origin,root,evidence,cookie,namedVersion}){
  const tools={safari:{path:'/usr/bin/safaridriver'},playwright:{path:browserBinding.playwright.path}};
  const screenshotPaths=[];
  const screenshot=async(browser,name)=>{
    await browser.screenshot(name);
    screenshotPaths.push(name);
  };
  for(const kind of ['chrome','safari']){
    const port=kind==='safari'?await freeLocalPort():undefined;
    await withJ3Browser({kind,origin,evidence,port,root,tools},async browser=>{
      await visitVersions(browser,cookie);
      if(kind==='chrome'){
        const create='.history-version-heading > button';
        await browser.ready('return Boolean(document.querySelector(arguments[0]));',create);
        await click(browser,create);
        const input='dialog[open] .history-create input';
        await browser.ready('return Boolean(document.querySelector(arguments[0]));',input);
        await click(browser,input);
        await browser.native.typeKeys('Chrome native changed draft');
        await browser.ready('return document.querySelector(arguments[0])?.value==="Chrome native changed draft";',input);
        await click(browser,'dialog[open] .history-create button');
        await browser.ready(`return !document.querySelector('dialog[open]')&&
          [...document.querySelectorAll('.history-important strong')].some(row=>row.textContent==='Chrome native changed draft');`);
      }
      await openNamed(browser,namedVersion);
      await click(browser,'.history-dialog[open] .history-filter-menu .media-menu-trigger');
      await browser.ready(`const choice=[...document.querySelectorAll('dialog[open] .history-filter-menu button')].find(item=>
        ['Chrome native changed draft'].includes(item.textContent.trim())&&item.getClientRects().length);
        if(!choice)return false;choice.dataset.j5Compare='';return true;`);
      await click(browser,'.history-dialog[open] button[data-j5-compare]');
      await browser.ready(`const comparison=document.querySelector('dialog[open] .history-comparison')?.textContent??'';
        return arguments[0].every(value=>comparison.includes(value));`,
      ['后续修改的私人简介','Subsequently edited private introduction','更新项目名称','Updated project title','avatar.png','indigo','default']);
      await screenshot(browser,'j5-native-'+kind+'-comparison');
      if(kind==='safari'){
        await click(browser,'dialog[open] header > button');
        await openNamed(browser,namedVersion);
        const restore='dialog[open] .history-version-actions > button';
        await browser.ready('return document.querySelector(arguments[0])?.disabled===false;',restore);
        await click(browser,restore);
        const apply='dialog[open] .history-confirm button.dashboard-action-primary';
        await browser.ready('return document.querySelector(arguments[0])?.disabled===false;',apply);
        await click(browser,apply);
        await browser.ready(`return [...document.querySelectorAll('dialog[open] [role=status]')].some(row=>
          ['已恢复为私人草稿。','Restored to a private draft.'].includes(row.textContent));`);
        await screenshot(browser,'j5-native-safari-restored');
      }
    });
  }
  return screenshotPaths;
}
