// A local Worker with live-only routing checks, including the V82 profile.
// Keep the ordinary isolated test dist intact for the rest of the suite.
import {mkdtempSync,cpSync,symlinkSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
export function productionFixture(after){
 const dir=mkdtempSync(resolve(tmpdir(),'ecv-bindings-'));
 after(()=>rmSync(dir,{recursive:true,force:true}));
 for(const path of ['app','lib','worker','scripts','package.json','tsconfig.json','vite.config.ts','wrangler.jsonc','next.config.ts']){
  cpSync(resolve(path),resolve(dir,path),{recursive:true});
 }
 symlinkSync(resolve('node_modules'),resolve(dir,'node_modules'),'dir');
 execFileSync(process.execPath,['scripts/run.mjs','build'],{
   cwd:dir,env:{...process.env,S5_PRODUCTION_BUILD:'1',ECV_TEST_COMPOSITION:''},stdio:'inherit',timeout:180000});
 return resolve(dir,'dist');
}
