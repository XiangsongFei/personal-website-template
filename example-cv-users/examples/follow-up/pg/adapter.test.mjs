import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adapter} from './adapter.mjs';
test('project only confirmed selection on an authenticated read',async()=>{
 let decision={state:'waiting'},login=true,calls=0;
 const service=adapter({transaction:fn=>fn({query:async()=>({rows:[{decision}]})}),principal:()=>login?'viewer':null,
 intentFor:()=>({person:'owner',record:'r',intent:'i',job:'j'}),resolveChoice:(_db,p,key)=>{calls++;assert.equal(p,'owner');assert.equal(key,'one');return 'a@example.invalid';}});
 assert.ok(!(await service('r')).address);decision={state:'chosen',selected:'one'};
 assert.ok(!(await service('r')).address);assert.equal(calls,0);
 decision.state='shared';assert.equal((await service('r')).address,'a@example.invalid');
 login=false;await assert.rejects(service('r'),/LOGIN/);login=true;
 decision.state='stopped';assert.ok(!(await service('r')).address);assert.equal(calls,1);
});
