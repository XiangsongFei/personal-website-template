import {randomUUID} from 'node:crypto';
import {assetId,filename,isPdf,pdfLimit} from '../assets/contract.ts';
import {createNativeAssetStorage} from '../assets/native-storage.node.mjs';
import {createPostgrestOwnerControl} from '../assets/owner-control.node.mjs';
import {createPostgresNativeWitness} from '../assets/postgres-native-witness.node.mjs';
import {createStandaloneStorageObserver} from '../assets/standalone-observer.node.mjs';
import {BusinessError,sha256} from '../business/protocol.mjs';
import {ownerSharePath,recipientPdfPath,shareCommand,shareDigestPattern,shareFingerprint,shareLookup,utcInstant} from './contract.ts';

const unavailable=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
const checked=(row,now)=>row?.state==='ready'&&[row.shareId,row.id,row.siteId,row.objectVersion,row.nativeVersion,row.uid,row.sid].every(assetId)&&
  typeof row.kind==='string'&&isPdf(row.kind)&&filename(row.name)===row.name&&Number.isInteger(row.size)&&row.size>0&&row.size<=pdfLimit&&
  shareDigestPattern.test(row.sha256??'')&&utcInstant(row.expiresAt)&&Date.parse(row.expiresAt)>now;

export function createShareOwnerAdapter({callOwnerRpc}){
  return async request=>{
    const url=new URL(request.url);
    const view=request.method==='GET'&&url.pathname===ownerSharePath?'list':
      request.method==='POST'&&url.pathname===ownerSharePath?'submit':
      request.method==='POST'&&url.pathname===ownerSharePath+'/receipt'?'receipt':undefined;
    if(!view||url.origin!=='https://users.pdf-share-owner.example.invalid'||url.search)return unavailable();
    const bearer=/^Bearer ([A-Za-z0-9_.-]+)$/.exec(request.headers.get('authorization')??'')?.[1];
    if(!bearer||bearer.length>8192)return unavailable();
    try{
      const raw=view==='list'?undefined:await request.text();
      if(raw&&new TextEncoder().encode(raw).length>2048)return new Response(null,{status:400});
      const input=raw?JSON.parse(raw):undefined;
      const command=view==='submit'?shareCommand(input):undefined;
      const lookup=view==='receipt'?shareLookup(input):undefined;
      if(view==='submit'&&!command||view==='receipt'&&!lookup)return new Response(null,{status:400});
      const args={view_key:lookup?.settle?'settle':view,command_raw:command?JSON.stringify(command):lookup?JSON.stringify({key:lookup.key}):null,
        fingerprint_arg:command?await shareFingerprint(command):lookup?.fingerprint??null};
      return Response.json(await callOwnerRpc('s411_share_owner',args,bearer,request.signal),{headers:{'Cache-Control':'no-store'}});
    }catch(error){
      const status=error instanceof BusinessError?error.status:503;
      return new Response(null,{status,headers:{'Cache-Control':'no-store'}});
    }
  };
}

// Only the dedicated reader's credential may be supplied. The session and
// opaque native lease are bound by SQL before the Stock Storage read.
export function nativeShareReader({storageOrigin,publishableKey,fetcher,observe,credential}){
  if(!assetId(credential?.uid)||!assetId(credential?.sid)||typeof credential.withCredential!=='function')
    throw Error('SHARE_READER_NOT_CONFIGURED');
  const transport=createNativeAssetStorage({
    storageOrigin,publishableKey,fetcher,observe,deployment:'standalone-loopback',
    nativeRoles:Object.fromEntries(['create','verify','read'].map(op=>[op,{sessionUser:'supabase_storage_admin',effectiveRole:'authenticated'}])),
    async lease({actor,operation,objectKey,traceId}){
      if(operation!=='read'||actor.uid!==credential.uid||actor.sid!==credential.sid||!assetId(traceId))
        throw Error('SHARE_READ_DENIED');
      return {id:traceId,traceId,objectKey,uid:credential.uid,sid:credential.sid,role:'authenticated',
        withCredential:callback=>credential.withCredential(callback)};
    },
    proof(){throw Error('SHARE_WIRE_READ_ONLY');},
  });
  return (asset,signal)=>transport.readReady({uid:asset.uid,sid:asset.sid,siteId:asset.siteId},asset,signal);
}

export function createShareReaderAdapter({resolve,readPinned,clock=Date.now}){
  return async request=>{
    const url=new URL(request.url),digest=request.headers.get('x-share-digest');
    if(url.origin!=='https://users.pdf-share-reader.example.invalid'||url.pathname!==recipientPdfPath||url.search||
      !['GET','HEAD'].includes(request.method)||!digest||!shareDigestPattern.test(digest))return unavailable();
    try{
      const trace=request.method==='GET'?randomUUID():undefined;
      const row=await resolve(digest,trace,request.signal);
      if(row?.state==='ended')return new Response(null,{status:410,headers:{'Cache-Control':'no-store'}});
      if(!checked(row,clock()))return unavailable();
      const headers={'Cache-Control':'no-store','Content-Type':'application/pdf','Content-Length':String(row.size),
        'x-pdf-name':encodeURIComponent(row.name),'x-share-expires':row.expiresAt,'x-asset-sha256':row.sha256};
      if(!trace)return new Response(null,{headers});
      const bytes=await readPinned({...row,readTraceId:trace},request.signal);
      if(!(bytes instanceof Uint8Array)||bytes.length!==row.size||await sha256(bytes)!==row.sha256)return unavailable();
      // Resolve again after native I/O. This is the admission point for the
      // outgoing response. A revoke committed before this read wins; it
      // cannot recall bytes already admitted into a response.
      const live=await resolve(digest,undefined,request.signal);
      if(live?.state==='ended')return new Response(null,{status:410,headers:{'Cache-Control':'no-store'}});
      if(!checked(live,clock())||['shareId','siteId','id','nativeVersion','objectVersion','sha256','expiresAt','uid','sid','size','kind','name']
        .some(field=>live[field]!==row[field]))return unavailable();
      return new Response(bytes,{headers});
    }catch{return unavailable();}
  };
}

export function createPdfShareRepository({query}){
  return async (digest,trace,signal)=>{
    const rows=await query('SELECT site_private.pdf_share_resolve($1::text,$2::uuid) AS share',[digest,trace??null],signal);
    if(!Array.isArray(rows)||rows.length!==1)throw Error('SHARE_LOOKUP_UNAVAILABLE');
    return rows[0].share;
  };
}

// Assemble the two service bindings over S4.9's existing private transports.
export function createStandalonePdfShareAdapters({
  socketPath,admitOwnerRpc,observeOwnerRpc,storageOrigin,publishableKey,sendStorageRequest,
  storageLog,postgresLog,tenant,readOnlyQuery,queryAsShareReader,credential,
}){
  const ownerControl=createPostgrestOwnerControl({socketPath,admitRequest:admitOwnerRpc,observeResponse:observeOwnerRpc});
  const owner=createShareOwnerAdapter({callOwnerRpc:(name,args,token,signal)=>ownerControl.pdfShare(args,token,signal)});
  const readDatabaseWitness=createPostgresNativeWitness({logPath:postgresLog,readOnlyQuery});
  const observe=createStandaloneStorageObserver({logPath:storageLog,tenant,readDatabaseWitness});
  const readPinned=nativeShareReader({storageOrigin,publishableKey,fetcher:sendStorageRequest,observe,credential});
  return {owner,reader:createShareReaderAdapter({resolve:createPdfShareRepository({query:queryAsShareReader}),readPinned})};
}
