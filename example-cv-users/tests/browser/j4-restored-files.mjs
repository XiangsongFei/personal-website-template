import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {installCookies,verifyJ4BrowserFiles} from '../fixtures/j4-browser-files.mjs';
import {withJ3Browser} from '../../scripts/j3/browser-flow.mjs';
import {fixturePdf,fixturePng,fixtureReplacementPng} from '../fixtures/private-assets.mjs';
import {syntheticResume} from '../fixtures/pdf-share.mjs';
import {j4RestoredHttpFixture} from '../fixtures/j4-restore-http.mjs';

const [kind,artifact,out,playwright,mode]=process.argv.slice(2);
assert.ok(['chrome','safari'].includes(kind)&&artifact&&out&&playwright);
const evidence=resolve(out);
mkdirSync(evidence,{mode:0o700,recursive:true});
const profiles=[
  {kind:'avatar',name:'Recovered Portrait.png',bytes:fixturePng},
  {kind:'image',name:'Recovered Project.png',bytes:fixtureReplacementPng},
  {kind:'pdf-zh',name:'Recovered Chinese.pdf',bytes:mode==='visual'?
    await syntheticResume('Chinese resume fixture','UI review'):await fixturePdf(false,'恢复目录合成中文简历')},
  {kind:'pdf-en',name:'Recovered English.pdf',bytes:await fixturePdf(false,'Recovered directory synthetic English CV')},
];
let fixture,result,closed=false;
const downloads=[];
try{
  fixture=await j4RestoredHttpFixture({profiles,artifact,exposeBrowser:true});
  result=await withJ3Browser({kind,origin:fixture.origin,evidence,root:fixture.root,port:19444,
    tools:{playwright:{path:playwright},safari:{path:'/usr/bin/safaridriver'}}},async browser=>{
    if(mode==='legacy-visual'){
      await browser.native.viewport({width:1440,height:900});
      await installCookies(browser,fixture.alice);
      await browser.native.navigate('/dashboard/files');
      await browser.ready('return document.querySelectorAll(".private-assets-list li").length===arguments[0];',profiles.length);
      await browser.ready('return Boolean(document.querySelector(".private-assets-slot img")?.complete);');
      await browser.screenshot('restored-directory');
      return {variant:'legacy-visual',browser:browser.native.info};
    }
    const result=await verifyJ4BrowserFiles({browser,kind,entries:fixture.entries,alice:fixture.alice,bob:fixture.bob,downloads,
      revoke:()=>fixture.setVariant('revoked'),visual:mode==='visual'});
    const traffic=fixture.requests.filter(row=>row.layer==='worker'&&row.route?.startsWith('file_'));
    assert.ok(traffic.every(row=>row.noStore));
    assert.ok(traffic.some(row=>row.route==='file_catalog'&&row.status===403));
    assert.equal(new Set(fixture.traces).size,fixture.traces.length);
    for(const {file} of fixture.entries){
      assert.ok(fixture.evidence.some(row=>row.assetId===file.assetId&&row.nativeVersion===file.nativeVersion&&row.sha256===file.sha256));
    }
    return {...result,catalog:traffic.filter(row=>row.route==='file_catalog').length,
      content:traffic.filter(row=>row.route==='file_content').length,nativeReads:fixture.evidence.length,
      staticRequests:fixture.requests.filter(row=>row.layer==='worker-static').length,passed:true};
  });
}finally{
  try{if(fixture){await fixture.close();closed=true;}}
  finally{
    writeFileSync(join(evidence,kind+'-receipt.json'),JSON.stringify({synthetic:true,result,downloads,closed,
      requests:fixture?.requests,native:fixture?.evidence},null,2)+'\n',{mode:0o600});
  }
}
