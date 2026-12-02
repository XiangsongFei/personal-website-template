import assert from 'node:assert/strict';
import {execFile,execFileSync} from 'node:child_process';
import {closeSync,lstatSync,mkdirSync,mkdtempSync,openSync,readlinkSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {join,sep} from 'node:path';
import {setTimeout as allowSignals} from 'node:timers/promises';
import {promisify} from 'node:util';
import {app,checkedFile,safeEnv,sha256} from '../j1-a/inputs.mjs';
import {browserInputs} from '../j3-j4/browser-inputs.mjs';
import {j5SceneBuild} from './scene-build.mjs';

export function j5DependencyDigest(directory){
  const root=realpathSync(directory);
  function walk(relative=''){
    return readdirSync(join(root,relative)).sort().flatMap(name=>{
      const child=join(relative,name),path=join(root,child);
      const info=lstatSync(path);
      if(info.isDirectory())return walk(child);
      if(info.isSymbolicLink()){
        assert.ok(realpathSync(path).startsWith(root+sep),'J5_DEPENDENCY_OUTSIDE_TREE');
        return [[child,{link:readlinkSync(path)}]];
      }
      return [[child,sha256(checkedFile(path))]];
    });
  }
  return sha256(JSON.stringify(walk()));
}

const copyProcess=promisify(execFile);

export async function stageJ5Execution(root,binding,{signal}={}){
  signal?.throwIfAborted();
  const directory=mkdtempSync(join(root,'frozen-execution.'));
  const close=()=>rmSync(directory,{recursive:true,force:true});
  const staged=join(directory,'app'),artifact=join(directory,'dist'),archives=join(directory,'foundation');
  async function copy(source,destination){
    await copyProcess('/bin/cp',['-R','-P',source,destination],{cwd:directory,env:safeEnv,timeout:120_000});
    signal?.throwIfAborted();
  }
  try{
    mkdirSync(staged,{mode:0o700});
    const tar=join(directory,'source.tar');
    const output=openSync(tar,'wx',0o600);
    try{
      execFileSync('/usr/bin/git',['archive','--format=tar',binding.sourceHead,'--','.'],
        {cwd:app,env:safeEnv,timeout:15000,stdio:['ignore',output,'pipe']});
    }finally{closeSync(output);}
    execFileSync('/usr/bin/tar',['-xf',tar,'-C',staged],{cwd:directory,env:safeEnv,timeout:15000,stdio:'pipe'});
    for(const [path,digest] of Object.entries(binding.sourcePins))checkedFile(join(staged,path),digest);
    const dependencies=join(staged,'node_modules');
    await copy(join(app,'node_modules'),dependencies);
    assert.equal(j5DependencyDigest(dependencies),binding.dependenciesSHA,'J5_EXECUTION_STAGED_DEPENDENCIES');
    await copy(binding.workerDirectory,artifact);
    assert.deepEqual(j5SceneBuild(artifact,binding.sourceHead),
      {sourceHead:binding.sourceHead,...binding.pinnedRuntime.worker},'J5_EXECUTION_STAGED_ARTIFACT');
    for(const [label,filename,entry] of [['J1','01-text-publication.sql','S3.6 Text 01'],['J2','02-text-outbox.sql','S3.6 Outbox 02']]){
      const {sha256:digest}=binding.sql.entries.find(row=>row.id===entry);
      mkdirSync(join(archives,label),{recursive:true,mode:0o700});
      writeFileSync(join(archives,label,filename),checkedFile(join(binding.candidateBase,label,filename),digest),
        {mode:0o600,flag:'wx'});
    }
    const prior=JSON.parse(checkedFile(binding.priorConfig,binding.priorConfigSHA));
    const browserDir=join(directory,'browser','node_modules');
    mkdirSync(browserDir,{recursive:true,mode:0o700});
    for(const [name,descriptor] of Object.entries(binding.browser.playwright.packages)){
      await copy(descriptor.directory,join(browserDir,name));
    }
    const browser=browserInputs(join(browserDir,'playwright','index.mjs'));
    for(const [name,{version,count,sha256:digest}] of Object.entries(browser.playwright.packages)){
      const expected=binding.browser.playwright.packages[name];
      assert.deepEqual({version,count,digest},{version:expected.version,count:expected.count,digest:expected.sha256},
        'J5_EXECUTION_STAGED_PLAYWRIGHT');
    }
    assert.deepEqual(browser.chrome,binding.browser.chrome,'J5_EXECUTION_STAGED_CHROME');
    assert.deepEqual(browser.safari,binding.browser.safari,'J5_EXECUTION_STAGED_SAFARI');
    prior.binding.browser=browser;
    const priorConfig=join(directory,'services.json');
    writeFileSync(priorConfig,JSON.stringify(prior)+'\n',{mode:0o600,flag:'wx'});
    await allowSignals(20);
    signal?.throwIfAborted();
    return {close,staged,artifact,priorConfig,candidateBase:archives};
  }catch(error){
    close();
    throw error;
  }
}
