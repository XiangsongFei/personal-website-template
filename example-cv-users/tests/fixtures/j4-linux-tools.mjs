import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {checkedFile,safeEnv} from '../../scripts/j1-a/inputs.mjs';

const postgresTools=['initdb','pg_ctl','postgres','psql','pg_dump','pg_restore'];
export const j4LinuxToolsConfigured=process.platform==='linux'&&process.arch==='x64'&&!!process.env.J4_LINUX_TOOLS;

export function j4LinuxTools({identity=false}={}){
  assert.ok(j4LinuxToolsConfigured,'J4_LINUX_FIXTURE_TOOLS');
  const manifest=JSON.parse(readFileSync(process.env.J4_LINUX_TOOLS,'utf8'));
  const names=identity?[...postgresTools,'auth','rest']:postgresTools;
  return Object.fromEntries(names.map(name=>{
    const {path,sha256}=manifest[name];
    assert.match(sha256,/^[a-f0-9]{64}$/);
    checkedFile(path,sha256);
    const args=[name==='auth'?'version':'--version'];
    const output=execFileSync(path,args,{env:safeEnv,encoding:'utf8',timeout:5000}).trim();
    if(name==='auth')assert.equal(output,'v2.198.0');
    else if(name==='rest')assert.equal(output,'PostgREST 16.6');
    else assert.match(output,new RegExp('^'+name+' \\(PostgreSQL\\) 17[.]12(?: \\(Debian [^)]+\\))?$'));
    return [name,{path,sha256,version:output}];
  }));
}
