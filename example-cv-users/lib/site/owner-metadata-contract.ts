import {deny,exact,uuid} from '../business/protocol.mjs';
import {parsePersistedAppearance} from '../editor/appearance-persistence.ts';
import {parsePersistedMethodPairs} from '../editor/method-pair-persistence.ts';
import {parseSiteVersionBasis,siteVersionName} from '../editor/site-version-persistence.ts';

export const ownerMetadataOrigin='https://owner-draft-metadata.internal.example-cv.com';
const appearance='j5_owner_appearance',pairs='j5_owner_method_pairs',version='j5_owner_site_version',restore='j5_owner_private_restore';
const ordinaryLimit=4096,materialLimit=2_001_024,methodLimit=390_000;
const revision=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<Number.MAX_SAFE_INTEGER;
const invalid=()=>deny('INVALID_INPUT',400);

export function readOwnerMetadataCall(routine:string,value:unknown){
  const {target,action,command}=exact(value,['target','action','command']);
  if(!uuid(target))return invalid();
  if(routine===appearance||routine===pairs){
    if(action==='read'&&command===null)return;
    if(action!=='save'&&action!=='receipt')return invalid();
    const cmd=exact(command,routine===appearance?['requestId','expectedRevision','appearance']:
      ['requestId','expectedRevision','projectRevision','pairs']);
    if(!uuid(cmd.requestId)||!revision(cmd.expectedRevision))return invalid();
    try{
      if(routine===appearance)parsePersistedAppearance(cmd.appearance);
      else{
        if(!revision(cmd.projectRevision)||cmd.projectRevision===0)return invalid();
        parsePersistedMethodPairs(cmd.pairs);
      }
      return;
    }catch{return invalid();}
  }
  if(routine===version){
    if((action==='current'||action==='list')&&command===null)return;
    if(action==='list'){if(uuid(exact(command,['after']).after))return;return invalid();}
    if(action==='version'){if(uuid(exact(command,['id']).id))return;return invalid();}
    if(action!=='create'&&action!=='receipt')return invalid();
  }else if(routine!==restore||action!=='restore'&&action!=='receipt')return invalid();
  const cmd=exact(command,['requestId','expected',routine===restore?'sourceVersionId':'name']);
  if(!uuid(cmd.requestId)||routine===restore&&!uuid(cmd.sourceVersionId))return invalid();
  try{
    parseSiteVersionBasis(cmd.expected,target);
    if(routine===version)siteVersionName(cmd.name);
  }catch{return invalid();}
}

function readReply(value:unknown){
  if(!value||typeof value!=='object'||Object.getPrototypeOf(value)!==Object.prototype)return deny('RESULT_UNKNOWN',503);
  return value;
}

export const ownerMetadataPolicies=[
  {routine:appearance,requestLimit:ordinaryLimit,responseLimit:ordinaryLimit+1024},
  {routine:pairs,requestLimit:methodLimit,responseLimit:methodLimit+1024},
  {routine:version,requestLimit:ordinaryLimit,responseLimit:materialLimit},
  {routine:restore,requestLimit:ordinaryLimit,responseLimit:materialLimit},
].map(config=>({...config,readCall:(input:unknown)=>readOwnerMetadataCall(config.routine,input),readReply}));
