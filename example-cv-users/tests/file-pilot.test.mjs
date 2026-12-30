import test from 'node:test';
import assert from 'node:assert/strict';
import {inFilePilot} from '../lib/site/file-pilot.ts';
const [a,b,c,d]=Array.from('abcd',v=>v.repeat(64));
test('an explicit pilot list can narrow or close without changing existing identifiers',()=>{
 for(const members of [[a],[a,b],[a,b,c],[a,c],[b],[]]){
  for(const candidate of [a,b,c,d])
   assert.equal(inFilePilot(members.join(','),candidate),members.includes(candidate));
 }
});
test('reject the entire configuration on overflow, duplicates or malformed entries',()=>{
 for(const value of [undefined,null,'*',a+',*',a+',',a+', '+b,a+','+a,[a,b,c,d].join(','),a+'\n',a+','+c.toUpperCase()]){
  assert.equal(inFilePilot(value,a),false);
 }
 assert.equal(inFilePilot(a,a.slice(0,-1)),false);
});
