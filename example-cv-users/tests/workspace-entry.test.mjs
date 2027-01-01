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

import {companyLandingAllowed,preference,rememberWorkspace} from '../lib/account/landing.ts';
test('an enterprise role selects the shell, while rollout and a bare account do not',()=>{
 const member={allowed:true,member:true,explicitPersonal:false,creating:false};
 assert.equal(companyLandingAllowed(member),true);
 for(const change of [{allowed:false},{explicitPersonal:true},{creating:true},{member:false},{previous:'personal'}])
  assert.equal(companyLandingAllowed({...member,...change}),false);
 assert.equal(companyLandingAllowed({...member,allowed:false,previous:'enterprise'}),false);
 assert.equal(preference(rememberWorkspace('account1','enterprise'),'account1'),'enterprise');
 assert.equal(preference(rememberWorkspace('account1','enterprise'),'account2'),undefined);
 for(const path of ['/register','/verify-email','/forgot-password','/login','/dashboard'])
  assert.equal(accountStep(path,from('?personal=1&lang=zh')),path+'?lang=zh&personal=1');
 assert.equal(accountStep('/dashboard',from('?personal=1#enterprise')),'/dashboard/enterprise');
});
