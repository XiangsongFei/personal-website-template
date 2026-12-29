import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {check} from './static-release.mjs';
test('requires retained entries and every lazy chunk in both directions',t=>{
 const root=mkdtempSync(join(tmpdir(),'ecv-static-'));
 t.after(()=>rmSync(root,{recursive:true}));
 const make=(name,entry,keys)=>{
  const dir=join(root,name);
  mkdirSync(join(dir,'_next/static'),{recursive:true});
  writeFileSync(join(dir,'vinext-client-entry-manifest.json'),JSON.stringify({appBrowserEntry:'_next/static/'+entry}));
  for(const k of keys)writeFileSync(join(dir,'_next/static',k),k);
  return dir;
 };
 const a=make('a','a.js',['a.js','lazy.js']),b=make('b','b.js',['b.js']);
 const left=make('left','a.js',['a.js','lazy.js','b.js']),right=make('right','b.js',['b.js','a.js']);
 assert.equal(check(a,b,a,b).pass,false);
 assert.equal(check(a,b,left,right).pass,false);
 writeFileSync(join(right,'_next/static/lazy.js'),'lazy.js');
 assert.equal(check(a,b,left,right).pass,true);
 assert.equal(check(a,b,right,left).pass,false);
 writeFileSync(join(right,'_next/static/a.js'),'mismatch');
 assert.equal(check(a,b,left,right).pass,false);
 writeFileSync(join(b,'_next/static/a.js'),'different');
 assert.throws(()=>check(a,b,left,right),/collision/);
});
