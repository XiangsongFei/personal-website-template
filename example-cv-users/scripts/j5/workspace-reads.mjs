import assert from 'node:assert/strict';
import {isTextSection} from '../../lib/editor/resume-text.ts';
import {assertSocketIdentity,unixRpc} from '../j1-a/target.mjs';
import {j5NativeTarget} from './native-target.mjs';

const routes=new Map([
  ['https://users.draft.example.invalid/rpc/get_my_site','get_my_site'],
  ['https://users.draft.example.invalid/rpc/read_introduction','read_introduction'],
  ['https://users.resume.example.invalid/rpc/get_my_site','get_my_site'],
  ['https://users.resume.example.invalid/rpc/read_resume_text','read_resume_text'],
  ['https://users.history.example.invalid/rpc/s410_read_history','s410_read_history'],
]);
const denied=()=>Response.json({code:'42501'},{status:403});
const fields=(object,...keys)=>Object.keys(object).sort().join(',')===keys.sort().join(',');

export function bindJ5WorkspaceReads({run,socketPath,owners,charge}){
  assert.equal(socketPath,j5NativeTarget(run).restSocket,'J5_WORKSPACE_READ_SOCKET');
  const identity=assertSocketIdentity(socketPath);
  const byToken=new Map(owners.map(owner=>[owner.token,owner.siteId]));
  assert.equal(byToken.size,2,'J5_WORKSPACE_READ_SCOPE');
  return async request=>{
    charge({binding:1});
    const rpc=routes.get(request.url);
    const target=byToken.get(request.headers.get('authorization')?.match(/^Bearer ([\w.-]+)$/)?.[1]);
    if(!rpc||!target||request.method!=='POST'||request.headers.has('cookie')||
      request.headers.get('content-type')!=='application/json')return denied();
    let body;
    try{body=await request.json();}
    catch{return denied();}
    if(!body||typeof body!=='object'||Array.isArray(body))return denied();
    let action='read',command=null;
    if(rpc==='s410_read_history'){
      if(!fields(body,'view_key','args')||!['activity','versions','version'].includes(body.view_key)
        ||!body.args||Object.hasOwn(body.args,'include_publication'))return denied();
      action=body.view_key;
      command=body.args;
    }else if(rpc==='read_resume_text'){
      if(!fields(body,'target','section_key')||body.target!==target||!isTextSection(body.section_key))return denied();
      command={section_key:body.section_key};
    }else if(rpc==='read_introduction'){
      if(!fields(body,'target')||body.target!==target)return denied();
    }else if(!fields(body))return denied();
    assertSocketIdentity(socketPath,identity);
    charge({rpc:1});
    const result=await unixRpc(socketPath,'j5_private_workspace',{rpc_key:rpc,target,action,command},request.headers.get('authorization').slice(7),
      'site_api',request.signal,1_601_024);
    return Response.json(result.body,{status:result.status});
  };
}
