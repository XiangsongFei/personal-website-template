import test from 'node:test';
import assert from 'node:assert/strict';
import {origins,previewRoute} from '../../lib/workspace-origin.ts';
import {profile} from './profiles.mjs';

for(const [role,target] of [['hr','/dashboard/enterprise'],['ops','/dashboard/management']]){
 test(role+' trailing-slash bookmarks retain language and personal return',()=>{
  const route=(path,method='GET')=>previewRoute(profile(role),new Request(origins[role]+path,{method}));
  for(const method of ['GET','HEAD'])for(const lang of ['zh','en']){
   const direct=route(target+'/?lang='+lang,method);
   assert.equal(direct.status,303);
   assert.equal(direct.headers.get('location'),target+'?lang='+lang);
   assert.equal(route(direct.headers.get('location')),undefined);
   assert.equal(route('/dashboard/?personal=1&lang='+lang,method).headers.get('location'),origins.personal+'/dashboard?personal=1&lang='+lang);
  }
  assert.equal(route(target+'/?lang=en&org=discarded').headers.get('location'),target+'?lang=en');
  assert.equal(route(target+'/?personal=1').headers.get('location'),target);
  assert.equal(route(target+'/','POST').status,404);
  assert.equal(route(target+'//').status,404);
  assert.equal(route('/dashboard/?personal=1&org=discarded').headers.get('location'),target);
  assert.equal(route(role==='hr'?'/dashboard/management/':'/dashboard/enterprise/').status,404);
  for(const path of ['/login','/register','/account','/auth/callback','/verify-email','/forgot-password','/reset-password','/change-password'])assert.equal(route(path),undefined);
  assert.equal(route('/api/account/logout','POST'),undefined);
  assert.equal(route('/api/recruitment','POST'),undefined);
  assert.equal(previewRoute(profile(role),new Request('https://cms-admin.example-cv.com/')).status,404);
 });
}
test('personal and published sites remain outside the scoped redirects',()=>{
 for(const site of [origins.personal,'https://example-cv.com','https://site.example-cv.com','https://cms-admin.example-cv.com'])
  for(const path of ['/dashboard/enterprise/','/dashboard/management/','/dashboard/?personal=1','/'])assert.equal(previewRoute(profile('personal'),new Request(site+path)),undefined);
});
