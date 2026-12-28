import test from 'node:test';
import assert from 'node:assert/strict';
import {creationQuery,continueAt} from '../lib/account/creation.ts';

for(const lang of ['zh','en']){
  test('Carry only Classic and language through verification: '+lang,()=>{
    const search='?create=classic&lang='+lang;
    const result=continueAt('/verify-email?email=sample%40example.invalid',search+'&name=demo&appearance=blue');
    assert.equal(result,'/verify-email?email=sample%40example.invalid&create=classic&lang='+lang);
    assert.equal(continueAt('/login',result.slice(result.indexOf('?'))),'/login'+search);
    assert.equal(continueAt('/dashboard','?lang='+lang),'/dashboard?lang='+lang);
  });
}
test('No intent, unknown or repeated selections retain ordinary routing',()=>{
  for(const query of ['','?create=other','?create=other&create=classic','?lang=zh&lang=en','?lang=unsupported']){
    assert.equal(creationQuery(query).toString(),'');
    assert.equal(continueAt('/login',query),'/login');
  }
});
