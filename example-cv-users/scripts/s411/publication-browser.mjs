import assert from 'node:assert/strict';

const editor='/dashboard/editor';
const route=editor+'?preview=publication';
const review='dialog.publication-review[open]';
const primary=review+' .dashboard-action-primary';
const publicationEntry='.dashboard-sidebar [href="/dashboard/editor?preview=publication"]';
const introduction='.editor-introduction textarea[data-edit-locale="zh"]';
const panel='.publication-panel';
const openPreview='.dashboard-preview-entry button';

export function publicationBrowser(browser,kind){
  const {native,ready,exec,fill,screenshot}=browser;
  const click=async selector=>{
    try{await ready('return !!document.querySelector(arguments[0])',selector);}
    catch(error){throw Error('S411_BROWSER_SELECTOR '+selector,{cause:error});}
    if(kind==='safari')await browser.click(selector);
    else await native.pointerClick(selector);
  };
  async function includes(selector,value){
    try{await ready('return document.querySelector(arguments[0])?.textContent.includes(arguments[1])',selector,value);}
    catch(error){throw Error('S411_BROWSER_TEXT '+selector+' '+value,{cause:error});}
  }
  const status=value=>includes('.publication-state [role=status]',value==='有待发布变化'?'待更新':value);
  async function manage(){
    await ready('return !!document.querySelector(arguments[0])',panel);
  }
  async function choose(label,value){
    assert.equal(await exec(`
      const element=[...document.querySelectorAll('dialog select')].find(item=>
        item.getAttribute('aria-label')===arguments[0]||item.closest('label')?.textContent.startsWith(arguments[0]));
      if(!element||![...element.options].some(option=>option.value===arguments[1]))return false;
      element.value=arguments[1];element.dispatchEvent(new Event('change',{bubbles:true}));return true;`,label,value),true);
  }
  return {
    async session(actor){
      await native.setCookies(actor.cookies);
      await native.navigate('/dashboard/website');
      await ready('return location.pathname==="/dashboard/website"&&!!document.querySelector("[data-website-publication]")');
    },
    websiteStatus:value=>includes('[data-website-publication] [role=status]',value),
    async open({dirty}={}){
      if(dirty){
        await native.navigate(editor+'#introduction');
        await ready('return !!document.querySelector(arguments[0]+":enabled")',introduction);
        await fill(introduction,dirty);
        assert.equal(await exec('return document.querySelector(arguments[0]).value',introduction),dirty);
        await ready('return !!document.querySelector(".dashboard-sidebar [data-unsaved-dot]")');
        await click(openPreview);
        await ready('return !!document.querySelector("dialog[open]")');
        await choose('来源','local');
        await choose('内容语言','zh');
        try{await includes('.site-preview-body',dirty);}
        catch(error){
          await screenshot('current-draft-diagnostic');
          throw error;
        }
        await click('dialog .site-preview-close');
        await click(publicationEntry);
      }else await native.navigate(route);
      await manage();
      if(dirty)await includes('.publication-notice','未保存修改');
    },
    status,
    async review(action,{saved}={}){
      await click('[data-publication-action="'+action+'"]');
      await includes(review,{publish:'发布网站',update:'更新发布',withdraw:'撤回发布',republish:'重新发布'}[action]);
      if(saved)await includes('.publication-facts',saved);
      assert.equal(await exec('return document.querySelector(arguments[0]).disabled',primary),true);
      await screenshot(action+'-review');
    },
    async confirm(){
      await click('.publication-confirm input');
      await click(primary);
    },
    confirmed:()=>includes(panel,'持久回执已确认。'),
    unknown:()=>includes(panel,'操作结果待核对'),
    async recover(){
      await screenshot('original-key-unconfirmed');
      await native.navigate(route);
      await manage();
      await includes(panel,'操作结果待核对');
      await click('[data-publication-lookup]');
      await includes(panel,'持久回执已确认。');
    },
    async reloadStatus(){
      await click('.publication-state button.dashboard-action-text:first-child');
    },
    async publishedPreview({zh,en}){
      await click('[data-publication-preview]');
      await includes('.site-preview-body',zh);
      await screenshot('published-zh');
      await native.viewport({width:390,height:844});
      await choose('内容语言','en');
      await includes('.site-preview-body',en);
      await screenshot('published-en-390');
      await native.viewport({width:1440,height:940});
      await choose('内容语言','zh');
      await click('dialog .site-preview-close');
      await manage();
    },
    async savedPreview(zh){
      await click('.publication-workspace-heading button');
      await choose('来源','saved');
      await includes('.site-preview-body',zh);
      await screenshot('saved-zh');
      await click('dialog .site-preview-close');
      await manage();
    },
    async assertDraft(dirty){
      await click('.dashboard-sidebar [href="#introduction"]');
      assert.equal(await exec('return document.querySelector(arguments[0])?.value',introduction),dirty);
      await ready('return !!document.querySelector(".dashboard-sidebar [data-unsaved-dot]")');
      await click(publicationEntry);
      await manage();
    },
    async history({activity,revision,text}){
      await native.navigate('/dashboard/history');
      const activityId='[data-history-id="publication-event:'+revision+'"]';
      await includes(activityId,activity);
      await click(activityId);
      await includes('.history-dialog',text);
      await screenshot('publication-activity');
      await click('.history-dialog .history-version-actions .dashboard-action-secondary');
      await ready('return !!document.querySelector(".history-important [data-related]")');
      await click('.history-important [data-related]');
      await includes('.history-dialog',text);
      await screenshot('immutable-publication-version');
    },
    async logout(){
      const result=await exec(`
        window.s411Logout=undefined;
        void fetch('/api/account/logout',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})
          .then(response=>{window.s411Logout=response.status;});
        return true;`);
      assert.equal(result,true);
      await ready('return window.s411Logout===200');
      await native.navigate('/dashboard/website');
      await ready('return location.pathname==="/login"');
    },
    screenshot,
  };
}
