import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const sha=value=>createHash('sha256').update(value).digest('hex');
const inventory=directories=>directories.flatMap(dir=>readdirSync(resolve(root,dir),{recursive:true,withFileTypes:true})
  .filter(entry=>entry.isFile()).map(entry=>resolve(entry.parentPath,entry.name)))
  .map(path=>[path.slice(root.length),sha(readFileSync(path))]).sort((a,b)=>a[0].localeCompare(b[0]));
const git=(...args)=>execFileSync('/usr/bin/git',args,{cwd:root,encoding:'utf8'}).trim();

export function s49SourceManifest(){
  return {
    head:git('rev-parse','HEAD'),
    main:git('rev-parse','refs/remotes/origin/main'),
    branch:git('branch','--show-current'),
    clean:git('status','--porcelain')==='',
    harnessSha256:sha(JSON.stringify(inventory(['lib/assets','scripts/s49','supabase/candidates/s49']))),
  };
}

export function s49BindingManifest(){
  const {harnessSha256,...source}=s49SourceManifest();
  return {...source,buildSha256:sha(JSON.stringify(inventory(['dist/server','dist/client']))),harnessSha256};
}
