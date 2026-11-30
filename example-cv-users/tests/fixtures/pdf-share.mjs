import assert from 'node:assert/strict';
import {BusinessError,deny,sha256} from '../../lib/business/protocol.mjs';
import {createShareOwnerAdapter,createShareReaderAdapter} from '../../lib/pdf-share/adapter.node.mjs';
import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
import {realAuthority,TEST_KEY} from '../auth-fixture.mjs';
import {runtime} from '../runtime.mjs';

async function syntheticResume(title,identity){
  const document=await PDFDocument.create();
  document.setTitle(title+' '+identity);
  const serif=await document.embedFont(StandardFonts.TimesRoman);
  const sans=await document.embedFont(StandardFonts.Helvetica);
  const page=document.addPage([595,842]),green=rgb(.18,.33,.25);
  page.drawText('Example CV / Sample resume',{x:54,y:762,size:13,font:sans,color:green});
  page.drawLine({start:{x:54,y:748},end:{x:541,y:748},thickness:1.5,color:green});
  page.drawText('Avery Lin',{x:54,y:690,size:40,font:serif,color:green});
  page.drawText(title,{x:54,y:654,size:15,font:sans});
  page.drawText('Profile',{x:54,y:591,size:23,font:serif,color:green});
  page.drawText('Community design and accessible navigation',{x:54,y:557,size:14,font:sans});
  page.drawText('Selected work',{x:54,y:486,size:23,font:serif,color:green});
  page.drawText('Community map / Accessible route survey',{x:54,y:452,size:14,font:sans});
  return document.save({useObjectStreams:false});
}

export async function pdfShareFixture({origin='https://localhost:8795',port,productionShape=false,clock=Date.now,recipientOrigin=origin}={}){
  const auth=await realAuthority({now:clock,...(productionShape?{url:'https://makwjnbubmrmopjhzror.supabase.co'}:{})});
  const siteIds=new Map(Object.values(auth.ids).map(uid=>[uid,crypto.randomUUID()]));
  const service={uid:crypto.randomUUID(),sid:crypto.randomUUID()};
  const files=[];
  const records=new Map(),receipts=new Map(),events=[],calls={owner:0,reader:0,native:0};
  const controls={lost:false,readerEnabled:true,ownerEnabled:true,qualification:true,grant:true,serviceSession:true,nativeCorrupt:false,catalogFault:false,
    suspended:false,afterRead:undefined};
  for(const [uid,siteId] of siteIds){
    for(const [kind,name,state] of [['pdf-zh','中文简历.pdf','ready'],['pdf-en','Resume.pdf','ready'],['pdf-zh','等待.pdf','pending'],
      ['pdf-en','Failed.pdf','failed'],['image','project.png','ready']]){
      const bytes=await syntheticResume(kind==='pdf-zh'?'Chinese resume example':'English resume example',uid+' '+kind+' '+state);
      files.push({uid,siteId,kind,name,state,bytes,objectVersion:crypto.randomUUID(),nativeVersion:crypto.randomUUID(),
        id:crypto.randomUUID(),sha256:await sha256(bytes),size:bytes.length,...service});
      // Native delegated identity is stored separately from the file owner.
      files.at(-1).owner=uid;
    }
  }
  const descriptor=file=>({id:file.id,version:file.nativeVersion,name:file.name,language:file.kind.slice(-2)});
  const view=({shareId,createdAt,expiresAt,revokedAt,memo,file})=>({...descriptor(file),shareId,createdAt,expiresAt,revokedAt,memo});
  const ready=(file)=>file.state==='ready'&&['pdf-zh','pdf-en'].includes(file.kind);
  const owner=createShareOwnerAdapter({async callOwnerRpc(name,args,credential){
    assert.equal(name,'s411_share_owner');
    calls.owner++;
    const actor=auth.principal(new Request('https://example.invalid',{headers:{authorization:'Bearer '+credential}}));
    if(!actor||!controls.ownerEnabled||!controls.qualification||!controls.grant)deny();
    const siteId=siteIds.get(actor.id);
    if(args.view_key==='list'&&controls.catalogFault){controls.catalogFault=false;deny('UNAVAILABLE',503);}
    if(args.view_key==='list')return {assets:files.filter(f=>f.siteId===siteId&&ready(f)).map(descriptor),
      shares:[...records.values()].filter(r=>r.siteId===siteId).map(view).reverse()};
    const command=JSON.parse(args.command_raw),id=siteId+command.key;
    const old=receipts.get(id);
    if(old){
      if(old.sid!==actor.sid||old.fingerprint!==args.fingerprint_arg)deny('SHARE_CONFLICT',409);
      if(old.action==='abandon')return {state:'abandoned',key:command.key};
      return {state:'committed',key:command.key,action:old.action,changed:old.changed,share:view(old.row)};
    }
    if(args.view_key==='receipt')return {state:'unknown',key:command.key};
    if(args.view_key==='settle'){
      receipts.set(id,{sid:actor.sid,fingerprint:args.fingerprint_arg,action:'abandon',changed:false});
      return {state:'abandoned',key:command.key};
    }
    const at=clock();
    let row,changed=true;
    if(command.action==='create'){
      const file=files.find(f=>f.siteId===siteId&&f.id===command.assetId&&f.nativeVersion===command.version&&ready(f));
      if(!file)deny('SHARE_UNAVAILABLE',404);
      const expires=command.expiry.at?Date.parse(command.expiry.at):at+command.expiry.minutes*60_000;
      if(expires-at<60_000||expires-at>90*86400_000)deny('EXPIRY',400);
      if([...records.values()].some(item=>item.digest===command.digest))deny('SHARE_CONFLICT',409);
      row={file,siteId,shareId:crypto.randomUUID(),digest:command.digest,memo:command.memo,revokedAt:null,
        createdAt:new Date(at).toISOString(),expiresAt:new Date(expires).toISOString()};
      records.set(row.shareId,row);
    }else{
      row=records.get(command.shareId);
      if(!row||row.siteId!==siteId)deny('SHARE_UNAVAILABLE',404);
      changed=!row.revokedAt&&Date.parse(row.expiresAt)>at;
      if(changed)row.revokedAt=new Date(at).toISOString();
    }
    receipts.set(id,{row,sid:actor.sid,fingerprint:args.fingerprint_arg,action:command.action,changed});
    if(changed)events.push({siteId,action:command.action});
    if(controls.lost){controls.lost=false;throw new BusinessError('LOST',503);}
    return {state:'committed',key:command.key,action:command.action,changed,share:view(row)};
  }});
  const reader=createShareReaderAdapter({clock,
    async resolve(digest,trace){
      calls.reader++;
      if(!controls.readerEnabled||!controls.serviceSession)return;
      const row=[...records.values()].find(r=>r.digest===digest);
      if(!row)return;
      if(row.revokedAt||Date.parse(row.expiresAt)<=clock())return {state:'ended'};
      if(!ready(row.file)||controls.suspended)return;
      assert.ok(trace===undefined||/^[a-f0-9-]{36}$/.test(trace));
      return {...row.file,...service,shareId:row.shareId,expiresAt:row.expiresAt,state:'ready'};
    },
    async readPinned(file){
      calls.native++;
      const original=files.find(row=>row.id===file.id&&row.nativeVersion===file.nativeVersion&&row.siteId===file.siteId);
      assert.ok(original&&file.readTraceId);
      await controls.afterRead?.();
      return controls.nativeCorrupt?new Uint8Array(original.size):original.bytes;
    },
  });
  const mode=productionShape?'production':'isolated';
  const mf=runtime({...(port?{port}:{}),https:true,
    bindings:{USERS_MODE:mode,USERS_PROJECT_REF:productionShape?'makwjnbubmrmopjhzror':'isolated-users',
      USERS_SUPABASE_URL:productionShape?'https://makwjnbubmrmopjhzror.supabase.co':'https://users.auth.example.invalid',
      USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',
      USERS_APP_ORIGIN:productionShape?'https://admin.example-cv.com':origin,
      ...(productionShape?{}:{USERS_PDF_SHARE_MODE:'candidate',USERS_PDF_SHARE_ORIGIN:recipientOrigin,USERS_PRIVATE_ASSETS_MODE:'candidate'})},
    serviceBindings:{USERS_PDF_SHARE_OWNER:owner,USERS_PDF_SHARE_READER:reader,
      USERS_PRIVATE_ASSETS:request=>{
        const actor=auth.principal(request);
        if(!actor)return new Response(null,{status:403});
        return Response.json({siteId:siteIds.get(actor.id),projectIds:[],files:[],references:{},revision:0,capabilities:{png:true,pdf:true}});
      }},outboundService:auth.fetch,
  });
  return {mf,auth,siteIds,files,records,receipts,events,calls,controls,origin,recipientOrigin};
}
