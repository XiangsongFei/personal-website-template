// Private binding adapter. Identity comes from the verified bearer, never from
// an owner request body. Query implementations must use separate DB roles.
import {uuid} from '../business/protocol.mjs';
import {rehearsalOrigin} from './text-review.ts';

const calls={
  USERS_INTRODUCTION_RPC:['https://users.draft.example.invalid',
    ['get_my_site','read_introduction','save_text_draft','read_text_publication_operation']],
  USERS_RESUME_TEXT_RPC:['https://users.resume.example.invalid',
    ['get_my_site','read_my_resume_text','read_resume_text','read_resume_text_preview','save_resume_text',
      'read_resume_text_operation','read_introduction_receipt']],
  USERS_J5_METADATA_RPC:['https://users.appearance.example.invalid',['j5_owner_appearance']],
  USERS_J6_OWNER_RPC:['https://users.j6-owner-release.example.invalid',['j6_owner_release']],
};
const failure=(code,status)=>Response.json({code},{status});
const known={PT409:409,PT503:503,'42501':403,'22023':400};
export function textPostgresBindings({identify,ownerQuery,visitorQuery,reportError}){
  const services={};
  for(const [key,[base,routines]] of Object.entries(calls)){
    services[key]=async request=>{
      const op=routines.find(name=>request.url===base+'/rpc/'+name);
      if(!op||request.method!=='POST'||request.headers.has('cookie'))return failure('42501',403);
      try{
        const actor=await identify(request);
        if(!actor||!uuid(actor.id)||!uuid(actor.sid)||actor.recovery)return failure('42501',403);
        const input=await request.json();
        return Response.json(await ownerQuery({uid:actor.id,sid:actor.sid},op,input));
      }catch(error){
        if(Object.hasOwn(known,error.code))return failure(error.code,known[error.code]);
        reportError(op,error);
        // Errors after dispatch could follow a commit. Leave the original key pending.
        return failure('UNAVAILABLE',503);
      }
    };
  }
  services.USERS_J6_PUBLIC_RELEASE=async request=>{
    if(request.url!=='https://users.j6-projection.example.invalid/current'||request.method!=='POST'||
      request.headers.has('authorization')||request.headers.has('cookie'))return failure('PT404',404);
    try{
      const {hostname}=await request.json();
      const slug=typeof hostname==='string'?hostname.split('.')[0]:'';
      if(rehearsalOrigin(slug)!=='https://'+hostname)return failure('PT404',404);
      return Response.json(await visitorQuery(hostname));
    }catch(error){
      if(error.code==='PT404')return failure('PT404',404);
      reportError('visitor',error);
      return failure('UNAVAILABLE',503);
    }
  };
  return services;
}
