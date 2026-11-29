// Fixture-only authority and native-shaped RPC. All writes stay in memory.
import assert from 'node:assert/strict';
import {realAuthority,TEST_KEY,TEST_ORIGIN} from '../auth-fixture.mjs';
import {runtime} from '../runtime.mjs';
import {exampleDraft} from '../../lib/publication/model.ts';
import {preparePublication,publicationBasis} from '../../lib/publication/transaction.ts';

export async function publicationFixture({origin=TEST_ORIGIN,makeRuntime=runtime}={}){
  const auth=await realAuthority();
  const siteA=crypto.randomUUID(),siteB=crypto.randomUUID();
  const sites=new Map([[auth.ids.A,siteA],[auth.ids.B,siteB]]);
  const draft=exampleDraft(1);
  const basis=publicationBasis(draft);
  const nativeHits=[], receipts=new Map(), pointers=new Map();
  const controls={deny:false,corrupt:false,lose:false,hideSite:false,badStatus:false};
  const base={USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
    USERS_SUPABASE_URL:'https://users.auth.example.invalid',USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_APP_ORIGIN:origin,
    USERS_INTRODUCTION_MODE:'synthetic',USERS_PUBLICATION_MODE:'candidate'};
  const miniflare=makeRuntime({bindings:base,outboundService:request=>auth.fetch(request),serviceBindings:{
    USERS_INTRODUCTION_RPC:request=>{
      assert.equal(new URL(request.url).pathname,'/rpc/get_my_site');
      const subject=auth.principal(request);
      assert.ok(subject);
      const site=controls.hideSite?null:{id:sites.get(subject.id),draft_revision:1};
      return Response.json({schema_version:1,site,capabilities:{read:true,edit:false,publish:false}});
    },
    USERS_PUBLICATION_RPC:async request=>{
      assert.equal(request.url,'https://users.publication.example.invalid/rpc/s411_owner_publication');
      assert.equal(request.headers.has('Cookie'),false);
      const subject=auth.principal(request);
      assert.ok(subject);
      const {target,view_key:view,command}=await request.json();
      assert.equal(target,sites.get(subject.id));
      nativeHits.push({target,view,requestId:command?.requestId});
      if(controls.deny)return Response.json({code:'42501'},{status:403});
      const current=pointers.get(target)??{revision:0,snapshotId:null};
      if(view==='status'){
        assert.equal(command,null);
        if(controls.badStatus)return Response.json({siteId:target,revision:0});
        const profile=structuredClone(draft.sections.find(row=>row.section==='profile'));
        profile.content.translations.en.avatarLabel='Non-public field';
        const material={introduction:{schema_version:1,entries:[draft.introduction.record]},
          profile:{revision:profile.revision,content:profile.content}};
        return Response.json({siteId:target,...current,savedBasis:basis,verifiedOrigin:'https://owner.sites.example.test',
          review:material,pinned:current.snapshotId?{basis,material}:null});
      }
      const attempt=await preparePublication({uid:subject.id,sid:subject.sid,siteId:target},command);
      const key=target+'/'+command.requestId;
      let row=receipts.get(key);
      if(row&&row.digest!==attempt.digest)return Response.json({code:'PT409'},{status:409});
      if(!row&&view==='receipt')return Response.json({state:'unknown'});
      if(!row){
        if(current.revision!==command.publicationRevision)return Response.json({code:'PT409'},{status:409});
        const active=command.action==='withdraw'?null:command.snapshotId??current.snapshotId??crypto.randomUUID();
        const changed=active!==current.snapshotId;
        const next={revision:current.revision+Number(changed),snapshotId:active};
        row={site_id:target,requestId:command.requestId,digest:attempt.digest,changed,pointer:next};
        receipts.set(key,row);
        pointers.set(target,next);
      }
      if(controls.lose){controls.lose=false;return Response.json({code:'TRANSPORT_LOST'},{status:503});}
      return Response.json({state:'confirmed',receipt:controls.corrupt?{...row,digest:'incorrect'}:row});
    },
  }});
  return {miniflare,siteA,siteB,draft,basis,nativeHits,pointers,controls};
}
