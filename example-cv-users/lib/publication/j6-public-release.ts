import {managedPublishing} from '../site/managed-publishing';
import type {UsersEnv} from '../config';
import {exact,uuid} from '../business/protocol.mjs';
import type {ProfileDraft} from '../editor/draft';
import {textSections} from '../editor/resume-text';
import {parseVersionMaterial} from '../editor/site-version-persistence';
import {projectJ6PublishedText} from '../../scripts/j6/public-text-contract.mjs';
import {readJ6PublishedFile} from '../../scripts/j6/public-file-contract.mjs';
import {j6PublicPage,j6UnavailablePage,type J6PublicPageFile} from './j6-public-page';
import {ownerReleaseFileOrigin,ownerReleaseProjectionEnabled,ownerReleaseProjectionOrigin} from './owner-site-release-contract';

const privateProjection='https://users.j6-projection.example.invalid/current';
const privateFile='https://users.j6-verified-file.example.invalid/bytes';
const cap=2_000_000;
const headers={'Cache-Control':'no-store','CDN-Cache-Control':'no-store','Cloudflare-CDN-Cache-Control':'no-store',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'};
const contentPath=/^\/media\/([a-f0-9-]{36})\/([0-9]{1,16})\/([a-f0-9-]{36})$/;

function wantsHtml(accept:string){
  // Require an explicit HTML preference so requests without Accept or with */* still receive JSON.
  const quality=new Map<string,number>();
  for(const range of accept.split(',')){
    const [type,...params]=range.trim().toLowerCase().split(';');
    if(type.trim()!=='text/html'&&type.trim()!=='application/json')continue;
    const weight=params.map(param=>param.trim()).find(param=>param.startsWith('q='));
    const value=weight===undefined?1:Number(weight.slice(2));
    if(value>=0&&value<=1)quality.set(type.trim(),value);
  }
  const html=quality.get('text/html')??0;
  return html>0&&html>=(quality.get('application/json')??0);
}

type Service=Pick<Fetcher,'fetch'>;
async function bindingBody(binding:Service,target:string,data:object,limit:number){
  const response=await binding.fetch(target,{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(data),signal:AbortSignal.timeout(6000)});
  if(response.status!==200){
    await response.body?.cancel();
    if([401,403,404,410].includes(response.status))return null;
    throw Error('J6_UNAVAILABLE');
  }
  const reader=response.body?.getReader();
  if(!reader)throw Error('J6_BODY_MISSING');
  const chunks:Uint8Array[]=[];
  let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.length;
      if(size>limit)throw Error('J6_BODY_LIMIT');
      chunks.push(value);
    }
  }finally{await reader.cancel().catch(()=>{});}
  const value=new Uint8Array(size);
  let offset=0;
  for(const bytes of chunks){value.set(bytes,offset);offset+=bytes.length;}
  return value;
}

function decodeSnapshot(body:Uint8Array,origin:string){
  const output=exact(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body)),['origin','siteId','snapshotId','publicationRevision','snapshot','references']);
  const {siteId,snapshotId,publicationRevision,references}=output;
  if(output.origin!==origin||!uuid(siteId)||!uuid(snapshotId)||!Number.isSafeInteger(publicationRevision)||publicationRevision<1||
    !Array.isArray(references)||references.length>1000)throw Error('J6_POINTER_SCOPE');
  const snapshot=parseVersionMaterial(output.snapshot,siteId);
  return {siteId,snapshotId,publicationRevision,references,snapshot};
}

function visibleSections(text:ReturnType<typeof parseVersionMaterial>['text'],hidden:NonNullable<Parameters<typeof projectJ6PublishedText>[0]["hidden"]>){
  const introduction=text.introduction;
  const translations=introduction.record?.translations;
  const defaultIntroduction=introduction.revision===0&&translations?.zh==='请填写个人介绍。'&&translations.en==='Add your introduction.';
  const saved=defaultIntroduction?{...text,introduction:{...introduction,record:null}}:text;
  const sections=projectJ6PublishedText({saved,hidden});
  const available=['introduction',...textSections].filter(section=>!hidden.some(key=>key===section));
  if(Object.keys(sections).length!==available.length)throw Error('J6_INCOMPLETE');
  return sections;
}

function htmlResponse(request:Request,language:'zh'|'en',status:number,render:(nonce:string)=>string){
  const nonce=crypto.randomUUID();
  const policy="default-src 'none'; img-src 'self'; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+
    "'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  return new Response(request.method==='HEAD'?null:render(nonce),{status,headers:{...headers,Vary:'Accept',
    'Content-Type':'text/html; charset=utf-8','Content-Language':language,'Content-Security-Policy':policy}});
}

// Standalone public text entry. No account, file or database binding is
// accepted here. The origin is the root independently derived by the router.
export function publicImageScope(body:Uint8Array,origin:string){
  const {siteId,snapshotId,publicationRevision,snapshot,references}=decodeSnapshot(body,origin);
  if(references.length||snapshot.files.length||snapshot.basis.files!==0)throw Error('TEXT_ONLY_RELEASE');
  const projects=snapshot.text.sections.find(row=>row.section==='projects')?.content as {entries:{id:string}[]}|null;
  const ids=snapshot.appearance?.hidden.includes('projects')?[]:(projects?.entries??[]).map(entry=>entry.id);
  if(new Set(ids).size!==ids.length||!ids.every(uuid))throw Error('PROJECT_SCOPE');
  return {site:siteId,origin,snapshot:snapshotId,revision:publicationRevision,projects:ids};
}

export function textVisitorResponse(request:Request,origin:string,language:'zh'|'en',body:Uint8Array|null,legacy:boolean,display:J6PublicPageFile[]=[]){
  const html=!legacy||language==='en'||wantsHtml(request.headers.get('Accept')??'');
  if(body===null){
    return legacy&&html?htmlResponse(request,language,404,nonce=>j6UnavailablePage(404,language,nonce)):
      new Response(null,{status:404,headers});
  }
  const {publicationRevision,references,snapshot}=decodeSnapshot(body,origin);
  const {basis,text,files,methodPairs,appearance}=snapshot;
  if(references.length||files.length||basis.files!==0||basis.methodPairs!==0||methodPairs.length||
    (!legacy&&(basis.sections.profile<1||(text.introduction.record!==null)!==(basis.introduction>0))))
    throw Error('INVALID_TEXT_RELEASE');
  const profile=text.sections.find(row=>row.section==='profile')?.content as ProfileDraft|undefined;
  if(!legacy&&!profile?.translations.zh.name.trim()&&!profile?.translations.en.name.trim())
    throw Error('INVALID_TEXT_RELEASE');
  const sections=visibleSections(text,appearance?.hidden??[]);
  if(html)return htmlResponse(request,language,200,nonce=>j6PublicPage(sections,display,appearance,language,nonce,origin,true));
  const variants={...headers,Vary:'Accept','Content-Type':'application/json'};
  return request.method==='HEAD'?new Response(null,{headers:variants}):
    Response.json({publicationRevision,sections,appearance,files:[]},{headers:variants});
}

export async function j6PublicRelease(request:Request,url:URL,env:UsersEnv):Promise<Response|undefined>{
  const production=ownerReleaseProjectionEnabled(env);
  const managed=managedPublishing(env);
  if(!production&&!managed&&(env.USERS_MODE!=='isolated'||env.USERS_PUBLICATION_PUBLIC_MODE!=='j6-candidate'))return;
  const closed=(status:number)=>new Response(null,{status,headers});
  const publication=managed?.visitor??(production?env.USERS_OWNER_RELEASE_PUBLIC:env.USERS_J6_PUBLIC_RELEASE);
  const projectionEndpoint=managed?managed.endpoint+'/current':production?ownerReleaseProjectionOrigin+'/current':privateProjection;
  if(!publication||url.origin!=='https://'+url.hostname||url.search||
    !['GET','HEAD'].includes(request.method))return closed(404);
  const location=contentPath.exec(url.pathname);
  if(url.pathname!=='/'&&url.pathname!=='/en'&&!location)return closed(404);
  const language=url.pathname==='/en'?'en':'zh';
  const html=!location&&(language==='en'||wantsHtml(request.headers.get('Accept')??''));
  const unavailable=(status:404|503)=>html?htmlResponse(request,language,status,nonce=>j6UnavailablePage(status,language,nonce)):closed(status);
  async function current(origin:string){
    const body=await bindingBody(publication!,projectionEndpoint,{hostname:url.hostname},cap);
    if(body===null)return null;
    const {siteId,snapshotId,publicationRevision,references,snapshot}=decodeSnapshot(body,origin);
    if((managed||!production&&env.USERS_J6_OWNER_MODE==='text-postgres')&&
      (snapshot.files.length||snapshot.basis.files!==0||references.length))throw Error('TEXT_ONLY_RELEASE');
    const hidden=snapshot.appearance?.hidden??[];
    const assets=new Map(snapshot.files.filter(row=>!row.slot.startsWith('pdf-')&&
      !(hidden.includes('projects')&&row.slot.startsWith('project:'))).map(row=>[row.slot,row]));
    if(references.length!==assets.size)throw Error('J6_FILE_LIST');
    const seen=new Set<string>();
    const slots=new Set<string>();
    const publicFiles=references.map((value:unknown)=>{
      const {referenceId,slot}=exact(value,['referenceId','slot']);
      const file=assets.get(slot);
      if(!file||!uuid(referenceId)||seen.has(referenceId)||slots.has(slot))throw Error('J6_FILE_SCOPE');
      seen.add(referenceId);
      slots.add(slot);
      return {siteId,slot,referenceId,assetId:file.assetId,version:file.nativeVersion,sha256:file.sha256,size:file.size};
    });
    return {origin,siteId,pointer:{snapshotId,revision:publicationRevision},snapshot:{siteId,id:snapshotId,
      saved:snapshot.text,hidden,publicFiles,appearance:snapshot.appearance}};
  }
  try{
    if(location){
      if((managed||!production&&env.USERS_J6_OWNER_MODE==='text-postgres'))return closed(404);
      const [,snapshotId,revision,referenceId]=location;
      const service=production?env.USERS_OWNER_RELEASE_PUBLIC_FILE:env.USERS_J6_PUBLIC_FILE;
      if(!service||!uuid(snapshotId)||!uuid(referenceId))return closed(404);
      const file=await readJ6PublishedFile({origin:url.origin,snapshotId,publicationRevision:Number(revision),referenceId},{
        readCurrentVerifiedAddress:current,
        async readPinnedVersion({siteId,asset,version,size}: {siteId:string;asset:string;version:string;size:number}){
          return bindingBody(service,production?ownerReleaseFileOrigin+'/bytes':privateFile,{hostname:url.hostname,siteId,assetId:asset,version,snapshotId,
            publicationRevision:Number(revision),referenceId},size);
        },
      });
      if(!file)return closed(404);
      return new Response(request.method==='HEAD'?null:file.bytes,{headers:{...headers,'Content-Type':file.mime,
        'Content-Length':String(file.bytes.byteLength)}});
    }
    const release=await current(url.origin);
    if(!release)return unavailable(404);
    const {snapshot,pointer}=release;
    const sections=visibleSections(snapshot.saved,snapshot.hidden);
    const projects=snapshot.saved.sections.find(row=>row.section==='projects')!.content as {entries:{id:string}[]};
    const files=snapshot.publicFiles.map<J6PublicPageFile>(file=>({
      ...(file.slot==='avatar'?{slot:'avatar'}:{slot:'project',
        projectIndex:projects.entries.findIndex(project=>project.id===file.slot.slice(8))}),
      url:'/media/'+pointer.snapshotId+'/'+pointer.revision+'/'+file.referenceId,
    }));
    const body={publicationRevision:pointer.revision,sections,appearance:snapshot.appearance,files};
    const variants={...headers,Vary:'Accept'};
    if(html){
      return htmlResponse(request,language,200,nonce=>j6PublicPage(sections,files,snapshot.appearance,language,nonce,url.origin,!production));
    }
    if(request.method==='HEAD')return new Response(null,{headers:{...variants,'Content-Type':'application/json'}});
    return Response.json(body,{headers:variants});
  }catch{return unavailable(503);}
}
