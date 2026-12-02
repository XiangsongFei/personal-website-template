import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readdirSync,realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {basename,dirname,join} from 'node:path';
import {checkedFile,safeEnv,sha256} from '../j1-a/inputs.mjs';

export function browserInputs(playwright){
  const playwrightEntry=realpathSync(playwright);
  const requirePlaywright=createRequire(playwrightEntry);
  const browserPackagePins=Object.fromEntries(['playwright','playwright-core'].map(name=>{
    const packageJson=realpathSync(requirePlaywright.resolve(name+'/package.json'));
    const directory=dirname(packageJson);
    const info=JSON.parse(checkedFile(packageJson));
    assert.equal(info.name,name,'JOINT_PLAYWRIGHT_PACKAGE');
    assert.ok(name!=='playwright'||dirname(playwrightEntry)===directory&&basename(playwrightEntry)==='index.mjs',
      'JOINT_PLAYWRIGHT_ENTRY');
    const files=Object.fromEntries(readdirSync(directory,{recursive:true,withFileTypes:true})
      .filter(entry=>!entry.isDirectory()).map(entry=>join(entry.parentPath,entry.name).slice(directory.length+1))
      .sort().map(path=>[path,sha256(checkedFile(join(directory,path)))]));
    return [name,{directory,version:info.version,count:Object.keys(files).length,sha256:sha256(JSON.stringify(files))}];
  }));
  return {playwright:{path:playwrightEntry,packages:browserPackagePins},
    chrome:{path:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',version:execFileSync(
      '/usr/libexec/PlistBuddy',['-c','Print :CFBundleShortVersionString','/Applications/Google Chrome.app/Contents/Info.plist'],
      {encoding:'utf8',env:safeEnv,timeout:5000}).trim()},
    safari:{path:'/usr/bin/safaridriver',version:execFileSync('/usr/bin/safaridriver',['--version'],
      {encoding:'utf8',env:safeEnv,timeout:5000}).trim()}};
}
