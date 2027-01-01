import {test}from'node:test';
import assert from'node:assert/strict';
import {accountStep,enterpriseEntry} from '../lib/account/workspace-entry.ts';
const from=s=>new URL('https://admin.example-cv.com/login'+s);
test('enterprise intent survives fixed sign-in steps; personal template state stays separate',()=>{
 const start=from('?lang=en&create=classic#enterprise');
 for(const path of ['/register','/verify-email','/forgot-password','/reset-password','/login']){
  assert.equal(accountStep(path,start),path+'?lang=en#enterprise');
 }
 assert.equal(accountStep('/verify-email?email=x',start,'zh'),'/verify-email?email=x&lang=zh#enterprise');
 assert.equal(accountStep('/dashboard',start),'/dashboard/enterprise?lang=en');
 assert.equal(accountStep('/dashboard',from('?lang=fr#enterprise')),'/dashboard/enterprise');
 assert.equal(accountStep('/dashboard',from('?create=classic&lang=zh')),'/dashboard?create=classic&lang=zh');
 assert.equal(accountStep('/dashboard',from('')),'/dashboard');
 assert.equal(enterpriseEntry(from('#enterprise-extra')),false);
 assert.equal(accountStep('/dashboard',new URL('https://hr.example-cv.com/login')),'/dashboard/enterprise');
});
