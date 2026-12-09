import assert from 'node:assert/strict';
import {test} from 'node:test';
import {announceAccountSessionChange} from '../lib/account/session-change.ts';
import {ownerQualificationActivityInterval,ownerQualificationActivityPath} from '../lib/business/owner-qualification-contract.mjs';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {watchOwnerQualificationActivity} from '../lib/site/owner-qualification-activity-client.ts';

test('only visible workspace activity triggers a throttled same-origin check, and switching stops it',t=>{
  const events=new EventTarget();
  const visibility={visibilityState:'hidden'};
  const calls=[];
  let now=100;
  t.mock.method(globalThis,'fetch',(url,init)=>{
    calls.push({url,init});
    return Promise.resolve(new Response(null,{status:204}));
  });
  const previous={};
  for(const [name,value] of Object.entries({window:events,document:visibility,performance:{now:()=>now}})){
    previous[name]=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,value});
  }
  const scope='a'.repeat(64);
  const activity=(trusted=true,inEditor=true)=>{
    const event=new Event('input');
    Object.defineProperties(event,{isTrusted:{value:trusted},
      target:{value:{closest:()=>inEditor?{}:null}}});
    events.dispatchEvent(event);
  };
  const stop=watchOwnerQualificationActivity(scope);
  t.after(()=>{
    stop();
    for(const name of Object.keys(previous)){
      if(previous[name])Object.defineProperty(globalThis,name,previous[name]);
      else delete globalThis[name];
    }
  });
  assert.equal(calls.length,0);
  activity();
  assert.equal(calls.length,0);
  visibility.visibilityState='visible';
  activity(false);
  activity(true,false);
  assert.equal(calls.length,0);
  activity();
  activity();
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,ownerQualificationActivityPath);
  assert.equal(calls[0].init.method,'POST');
  assert.equal(calls[0].init.credentials,'same-origin');
  assert.equal(calls[0].init.headers[workspaceScopeHeader],scope);
  now+=ownerQualificationActivityInterval-1;
  activity();
  assert.equal(calls.length,1);
  ++now;
  activity();
  assert.equal(calls.length,2);
  announceAccountSessionChange();
  assert.equal(calls[1].init.signal.aborted,true);
  now+=ownerQualificationActivityInterval;
  activity();
  assert.equal(calls.length,2);
});
