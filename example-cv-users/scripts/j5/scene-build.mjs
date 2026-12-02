import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {lstatSync,readdirSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {app,checkedFile,safeEnv,sha256} from '../j1-a/inputs.mjs';

export function j5SceneBuild(directory,pinnedHead){
  const root=realpathSync(directory);
  function walk(relative=''){
    const path=join(root,relative);
    return readdirSync(path).sort().flatMap(name=>{
      const child=relative?relative+'/'+name:name;
      const absolute=join(root,child);
      return lstatSync(absolute).isDirectory()?walk(child):[[child,sha256(checkedFile(absolute))]];
    });
  }
  const files=Object.fromEntries(walk());
  assert.ok(files['server/index.js']&&Object.keys(files).some(name=>name.startsWith('client/')),'J5_BUILD_ARTIFACT');
  const sourceHead=pinnedHead??execFileSync('/usr/bin/git',['rev-parse','HEAD'],{cwd:app,env:safeEnv,encoding:'utf8',timeout:5000}).trim();
  assert.match(sourceHead,/^[a-f0-9]{40}$/,'J5_BUILD_SOURCE');
  return {sourceHead,files:Object.keys(files).length,entry:files['server/index.js'],sha256:sha256(JSON.stringify(files))};
}
