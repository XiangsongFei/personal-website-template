// Browser contract. The recovery-progress reply is synthetic and sends no OTP.
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE);
test('an existing reset step preserves the current workspace on refresh, language change and the ordinary path',async t=>{
 const source=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import {createRoot} from 'react-dom/client';
 import {UiLocaleProvider} from './app/_components/ui-locale';
 import {RecoveryRequestForm} from './app/_components/recovery-otp-form';
 createRoot(document.querySelector('main')).render(<UiLocaleProvider><RecoveryRequestForm/></UiLocaleProvider>);`},
  write:false,bundle:true,platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'local-page',setup(b){
    b.onResolve({filter:/^vinext\/shims\/navigation$/},()=>({path:'navigation',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export function usePathname(){return location.pathname}'}));
  }}]});
 const browser=await chromium.launch({args:['--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking','--no-proxy-server']});
 t.after(()=>browser.close());
 const page=await browser.newPage({serviceWorkers:'block'});
 const origin='https://account.example.invalid',unexpected=[];
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin===origin&&req.method()==='GET'){
   if(u.pathname==='/forgot-password')return route.fulfill({contentType:'text/html;charset=utf-8',body:'<main></main><script>'+source.outputFiles[0].text+'</script>'});
   if(u.pathname==='/api/account/recovery-progress')return route.fulfill({json:{ok:true,code:'resetReady',step:'reset'}});
  }
  unexpected.push(u.pathname);await route.abort();
 });
 for(const [entry,expected] of [['?lang=zh#enterprise','?lang=zh#enterprise'],['?lang=en#enterprise','?lang=en#enterprise'],['?lang=zh','?lang=zh']]){
  await page.goto(origin+'/forgot-password'+entry);
  for(const refresh of [false,true]){
   if(refresh)await page.reload();
   await page.waitForSelector('a.button-link',{timeout:3500});
   assert.equal(await page.locator('a.button-link').getAttribute('href'),'/reset-password'+expected);
  }
 }
 assert.deepEqual(unexpected,[]);
});
