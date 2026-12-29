// Isolated, one synthetic site. IDs and receipts never cross a network boundary.
import {maxFiles,pngLimit,slotKind,referenceCommand} from '../../lib/assets/contract.ts';
import {inspectLocalImage} from '../../lib/assets/local-image-structure.ts';

export const project='project:00000000-0000-4000-8000-000000000001';
export const project2='project:00000000-0000-4000-8000-000000000002';
export const project3='project:00000000-0000-4000-8000-000000000003';
export const slots=Object.freeze(['avatar',project,project2,project3]);
export async function inspect(file){
  if(file.type!=='image/png'||!file.size||file.size>pngLimit)throw Error('SIZE_OR_TYPE');
  const raw=new Uint8Array(await file.arrayBuffer());
  const meta=inspectLocalImage(raw,'image/png');
  if(!meta?.png)throw Error('INVALID_PNG');
  return new Blob(meta.source,{type:'image/png'});
}

export function projectSlots(ids){
 if(!Array.isArray(ids)||ids.length>128||new Set(ids).size!==ids.length)throw Error('PROJECT_IDS');
 const keys=ids.map(id=>'project:'+id);
 if(keys.some(key=>slotKind(key)!=='image'))throw Error('PROJECT_IDS');
 return Object.freeze(['avatar',...keys]);
}
export function workspace(saved,allowed=slots){
  const assets=new Map(),receipts=new Map(),versions=[Object.freeze({})];
  let draft=versions[0],live=0,revision=0;
  if(saved){
    versions.splice(0,1,...saved.versions.map(v=>Object.freeze({...v})));
    draft=Object.freeze({...saved.draft});live=saved.live;revision=saved.revision;
    for(const [key,asset] of saved.assets)assets.set(key,asset);
    for(const [key,receipt] of saved.receipts)receipts.set(key,receipt);
  }
  function store(slot,blob){
    if(!allowed.includes(slot)||!(blob instanceof Blob)||blob.type!=='image/png'||blob.size>pngLimit||!blob.size)throw Error('BAD_UPLOAD');
    if(assets.size>=maxFiles)throw Error('FULL');
    const id=crypto.randomUUID();
    assets.set(id,{kind:slotKind(slot),blob});
    return id;
  }
  function save(command,network='online'){
    const parsed=referenceCommand(command);
    if(!parsed||!allowed.includes(parsed.slot))throw Error('COMMAND');
    const {requestId,assetId,slot,expectedRevision}=parsed;
    if(network==='offline')throw Error('OFFLINE');
    const key=JSON.stringify(parsed),prior=receipts.get(requestId);
    if(prior){
      if(prior.key!==key)throw Error('CONFLICT');
      return prior.version;
    }
    if(expectedRevision!==revision)throw Error('STALE');
    if(assetId!==null&&assets.get(assetId)?.kind!==slotKind(slot))throw Error('MISSING');
    const next={...draft};
    if(assetId===null)delete next[slot];else next[slot]=assetId;
    draft=Object.freeze(next);
    revision++;
    receipts.set(requestId,{key,version:revision});
    if(network==='lost-reply')throw Error('UNKNOWN');
    return revision;
  }
  function publish(expected,projection=draft){
    if(expected!==revision)throw Error('STALE');
    if(Object.keys(projection).some(k=>!Object.hasOwn(draft,k)||draft[k]!==projection[k]))throw Error('STALE_PROJECTION');
    if(versions[live]!==projection)live=versions.push(Object.freeze(projection))-1;
    return live;
  }
  function restore(index,expected){
    if(expected!==revision)throw Error('STALE');
    if(!Number.isInteger(index)||!versions[index])throw Error('NO_VERSION');
    draft=versions[index];
    revision++;
  }
  return {
    async upload(slot,file,decode,network='online'){
      if(network!=='online')throw Error('OFFLINE');
      const blob=await inspect(file);
      await decode(blob);
      return store(slot,blob);
    },
    snapshot:()=>structuredClone({versions,draft,live,revision,assets:[...assets],receipts:[...receipts]}),
    save,publish,restore,
    get revision(){return revision;},get draft(){return draft;},get live(){return live;},
    get visitor(){return versions[live];},history(){return versions.slice();},
    image(id){return assets.get(id)?.blob;},
  };
}
