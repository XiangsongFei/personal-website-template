import {Buffer} from 'node:buffer';
import {publisherAllowed,virtualPlan} from '../company/virtual.mjs';
import {trialOrg} from '../recruitment-review/trial.mjs';
import {configuredTrial,roleOf} from '../recruitment-review/trial.mjs';
import {trialMember,trialCommand,trialGateway} from '../recruitment-review/trial-gateway.mjs';
import { editorEnabled, editorGateway } from '../recruitment-review/workspace-gateway.mjs';
import { decodeJwt } from 'jose';
import { managedRecruitmentStages as enabledStages } from '../site/private-owner';
import { TARGET, type UsersEnv } from '../config';
import { createSession, type Session } from '../auth/session';
import { authorizeDraft } from '../site/introduction-server';
import {companyAccess,companyApi,configuration as companyConfiguration} from '../company/service.mjs';
import {
  managedOrigin,
  managedSigner,
  readManagedResult,
} from '../site/managed-product';
import { workspaceScopeHeader } from '../editor/introduction-dto';
import { withCredential } from '../business/identity.mjs';
import { BusinessError } from '../business/protocol.mjs';
import { validTaskAccess } from './task-access';
import { taskCapacity } from './task-capacity';
import {personalPlan,selfGuide} from '../matching/guidance-server.mjs';
import { commands, parseCommand, permits, permitsReceipt, type Cmd } from './contract';
// Private signed projection only. Not a browser command.
type TrialScope={op:'simReviewerScope';reviewer:string};
type ExchangeCommand={op:'workspaceExchange';action:string;record:string;intent:string;revision:number;choice?:number;job?:string};
export type RecruitEnv = UsersEnv & {
  ECV_REVIEW_ORIGIN?:string; ECV_REVIEW_TRANSPORT?:Fetcher;
  ECV_REVIEW_MODE?:string; ECV_REVIEW_ORGS?:string; ECV_REVIEW_SERVICE?:Fetcher;
  ECV_CONTACT_EXCHANGE?:string;
  USERS_RECRUITMENT_STAGES?: string;
  USERS_RECRUITMENT_TASK_ACCESS?: string;
};
function memberRead(env: RecruitEnv) {
  return env.USERS_RECRUITMENT_TASK_ACCESS === 'member-v1';
}
export { enabledStages };
const headers = {
  'Cache-Control': 'private, no-store',
  'CDN-Cache-Control': 'no-store',
  'Cloudflare-CDN-Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
function deny(status: number) {
  return Response.json({ unavailable: true }, { status, headers });
}
const wire = 'recruitment_v1';
const errorMap: Record<string, number> = {
  '42501': 403,
  '22023': 400,
  PT429: 429,
  PT409: 409,
  '23505': 409,
  '55P03': 409,
  '40P01': 409,
};
function exchangeEnabled(env:RecruitEnv){
  const stages=enabledStages(env);
  return env.ECV_CONTACT_EXCHANGE==='confirmed-email-v1'&&[8,9,10,11].every(n=>stages.includes(n));
}
async function send(env: RecruitEnv, token: string, cmd: Cmd|ExchangeCommand|TrialScope, includeBadge = true): Promise<Response> {
  const claims = decodeJwt(token);
  if (
    claims.role !== 'authenticated' ||
    claims.iss !== managedOrigin + '/auth/v1' ||
    claims.aud !== 'authenticated' ||
    claims.is_anonymous !== false ||
    claims.client_id
  )
    return deny(403);
  // The opt-in content-editor grant must never expand a viewer's reach.
  // Scope restrictions also apply to direct calls, not just the navigation.
  if('org' in cmd && cmd.org && companyConfiguration(env).some(plan=>plan.org===cmd.org&&plan.editors?.includes(claims.sub)) &&
     !['leave','organizations'].includes(cmd.op))return deny(403);
  const payload = JSON.stringify({
    v: 1,
    project: TARGET,
    uid: claims.sub,
    sid: claims.session_id,
    iat: claims.iat,
    at: Math.floor(Date.now() / 1000),
    nonce: crypto.randomUUID(),
    op: wire,
    // This optional read is chosen by the trusted stage configuration only.
    args:
      includeBadge && cmd.op === 'modules' && enabledStages(env).includes(10)
        ? { ...cmd, badge: true }
        : cmd,
  });
  if (new TextEncoder().encode(payload).length > 16384) return deny(413);
  const proof = await managedSigner(env.USERS_PRODUCT_RPC_SECRET!)(payload);
  const response = await fetch(
    managedOrigin + '/rest/v1/rpc/ecv_recruitment_v1',
    {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(6500),
      headers: {
        'Content-Type': 'application/json',
        'Content-Profile': 'public',
        'Accept-Profile': 'public',
        apikey: env.USERS_PUBLISHABLE_KEY!,
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify({ payload, proof }),
    },
  );
  const data = await readManagedResult(
    response,
    response.status === 200 ? 131072 : 4096,
  );
  if (response.status !== 200)
    return deny(
      Object.hasOwn(errorMap, data?.code) ? errorMap[data.code] : 503,
    );
  if (!data || typeof data !== 'object') return deny(503);
  const enabled = enabledStages(env);
  if(cmd.op==='compare'){
    delete data.personalGuidance;
    if(data.current&&personalPlan(env,claims.sub))data.personalGuidance=true;
  }
  if(cmd.op==='organizations'&&enabled.includes(9))companyAccess(env,claims.sub,data);
  if(cmd.op==='workspaceExchange'){
    if(!exchangeEnabled(env)||data.intent!==cmd.intent||!data.id||!Number.isInteger(data.revision)||
       (data.address&&(data.stale||data.state!=='shared'||!(data.remaining>0))))return deny(503);
    return Response.json(data,{headers});
  }
  if(exchangeEnabled(env)&&(cmd.op==='sent'||cmd.op==='inbox')){
    const items=cmd.op==='sent'?data.items:data.rows;
    if(Array.isArray(items))for(const row of items)if(row.state==='accepted'&&(cmd.op==='inbox'||row.own))row.exchangeRecord=row.id;
  }
  if (cmd.op==='jobs' || cmd.op==='inspect'){
    const rows=cmd.op==='jobs'?data:data.items;
    if (Array.isArray(rows)) for(const row of rows){
      delete row.assistant;
      if(enabled.includes(11)&&editorEnabled(env,cmd.org))row.assistant=true;
    }
  }
  if (cmd.op === 'receipt') {
    const op = data.operation;
    if (typeof op !== 'string' || !Object.hasOwn(commands, op) ||
        !permitsReceipt(enabled, data.operation)) return deny(404);
    if (op === 'newTask' || op === 'arm') {
      // V75's receipt RPC checks the original actor, organization, active
      // membership, certification and S12. Check the other live dependencies
      // too, without returning the organization, result, ticket or usage.
      if (data.recorded !== true || typeof data.at !== 'string' ||
          !Number.isFinite(Date.parse(data.at)) || Object.keys(data).length !== 3)
        return deny(503);
      const current = await send(env, token, { op: 'modules' }, false);
      if (!current.ok) return current;
      const live = await current.json<{ enterprise: boolean; stages: number[] }>();
      if (!live.enterprise || !permitsReceipt(live.stages, op)) return deny(403);
      return Response.json({ recorded: true, operation: op, at: data.at }, { headers });
    }
  }
  if (cmd.op === 'taskAccess') {
    if (!validTaskAccess(data)) return deny(503);
    const ttl = Date.parse(data.validUntil) - Date.now();
    if (ttl <= 0 || ttl > 15000) return deny(503);
    if (!enabled.includes(8) || !enabled.includes(10)) {
      data.prepare = false;
      data.execute = false;
    }
    return Response.json(data, { headers });
  }
  if (cmd.op === 'taskDetail' && !enabled.includes(10)) data.responses = null;
  if (
    ['browse', 'match', 'inspect'].includes(cmd.op) &&
    !enabled.includes(10)
  ) {
    for (const item of data.items) item.contact = false;
  }
  if (cmd.op === 'modules') {
    if (!Array.isArray(data.stages) || !data.stages.every(
      (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 8 && n <= 13,
    ) || new Set(data.stages).size !== data.stages.length) return deny(503);
    data.stages = data.stages.filter((n: number) => enabled.includes(n));
    if (!['operations', 'review', null].includes(data.duty)) return deny(503);
    delete data.companySite;
    if(data.duty===null&&data.stages.includes(9)&&companyConfiguration(env).length)data.companySite=true;
    // Absence is the V75 contract. Never forward a capability supplied by
    // the client or an unexpected field in an older RPC response.
    delete data.taskAccess;
    delete data.testRoom;
    if (includeBadge && data.duty === null && memberRead(env) && permits(data.stages, 'taskAccess'))
      data.taskAccess = true;
    // Only the internal navigation check needs to distinguish a masked duty.
    if (!includeBadge) data.enterprise = data.duty === null && data.stages.includes(9);
    if (!managementDuty(data)) data.duty = null;
    if (!data.stages.includes(10)) delete data.unread;
  }
  return Response.json(data, { headers });
}
type Duty = 'review' | 'operations';
function managementDuty(data: { duty?: unknown; stages: number[] }): Duty | null {
  if (data.duty === 'review' && data.stages.includes(9)) return 'review';
  if (data.duty === 'operations' && data.stages.includes(13)) return 'operations';
  return null;
}

// The signed RPC resolves the current workspace, account, duty expiry and
// rollout on each visit. No decision survives a session or workspace change.
export async function readWorkspaceAccess(
  env: RecruitEnv,
  session: Session,
  userId: string,
  workspace: string,
  resolveLanding = false,
): Promise<{ duty: Duty | null; enterprise: boolean; stages: number[]; member?:boolean } | null | 'unavailable'> {
  if (!enabledStages(env).length) return null;
  try {
    const { handle, uid, scope } = await authorizeDraft(env, session);
    if (uid !== userId || scope !== workspace) return null;
    if (configuredTrial(env)?.simulatedReviewer?.id===uid) return null;
    const response: Response = await withCredential(handle, (token: string) =>
      send(env, token, { op: 'modules' }, false),
    );
    if (!response.ok) return response.status >= 500 ? 'unavailable' : null;
    const modules = await response.json<{ stages: number[]; duty?: unknown; enterprise: boolean }>();
    const result={ duty: managementDuty(modules), enterprise: modules.enterprise, stages: modules.stages };
    if(!resolveLanding||!modules.enterprise||result.duty)return result;
    const trial=configuredTrial(env);
    // A named applicant remains in the enterprise shell when the appointment
    // or pilot ends. trialGateway still independently refuses expired commands.
    if(trial&&['owner','hr'].includes(roleOf(trial,uid)??''))return {...result,member:true};
    // Stage 9 is available to prospective founders, not proof of membership.
    // Project just the existence of a current, signed organization to routing.
    const orgs:Response=await withCredential(handle,(token:string)=>send(env,token,{op:'organizations',page:0},false));
    if(!orgs.ok)return result;
    const rows=await orgs.json<unknown>();
    const member=Array.isArray(rows)&&rows.some(row=>row&&typeof row.org==='string'&&
      ['owner','admin','hr','viewer'].includes(row.role));
    return {...result,member};
  } catch {
    // Allow a personal landing during a recruitment outage, never a staff view.
    return 'unavailable';
  }
}

// The landing page needs flags only. Do not send drafts, invitations, or
// blocked organizations to the browser while it displays these indicators.
async function projectStatus(env: RecruitEnv, token: string, cmd: Cmd) {
  // Older projections only carry blocked IDs. For a two-page inbox,
  // resolve the other page with the same account and permissions. Never
  // crawl the history, cache labels across reads or return the other rows.
  if (cmd.op === 'inbox' && typeof cmd.page === 'number') {
    type Page = {
      rows: { org: string; company?: string | null }[];
      more: boolean;
      blocked: string[];
      blockedCompanies?: Record<string, string | null>;
    };
    const response = await send(env, token, cmd);
    if (!response.ok) return response;
    const page = await response.json<Page>();
    if (!page.blockedCompanies && page.blocked?.length && (cmd.page || page.more)) {
      const current = new Set(page.rows.map((row) => row.org));
      const missing = new Set(page.blocked.filter((id) => !current.has(id)));
      if (missing.size) {
        const other = await send(env, token, { op: 'inbox', page: cmd.page ? 0 : 1 });
        if (!other.ok) return other;
        const next = await other.json<Page>();
        const stillBlocked = new Set(next.blocked);
        page.blockedCompanies = Object.fromEntries(next.rows
          .filter((row) => missing.has(row.org) && stillBlocked.has(row.org))
          .map((row) => [row.org, row.company ?? null]));
      }
    }
    return Response.json(page, { headers });
  }
  if (cmd.op === 'visibility') {
    const response = await send(env, token, { op: 'self' });
    if (!response.ok) return response;
    const row = await response.json<{ state: string; approved: unknown; contact: boolean; draft: unknown }>();
    if (!['not_joined', 'draft', 'active', 'paused', 'withdrawn'].includes(row.state) ||
        typeof row.contact !== 'boolean' || (row.state === 'active') !== !!row.approved)
      return deny(503);
    return Response.json({ state: row.state, contact: row.state === 'active' && row.contact, saved: !!row.draft }, { headers });
  }
  if (cmd.op === 'invitationPreference') {
    const response = await send(env, token, { op: 'inbox', page: 0 });
    if (!response.ok) return response;
    const { preferences } = await response.json<{ preferences?: { accepting?: boolean } }>();
    if (typeof preferences?.accepting !== 'boolean') return deny(503);
    return Response.json({ accepting: preferences.accepting }, { headers });
  }
  if (!memberRead(env) && (cmd.op === 'newTask' || cmd.op === 'arm')) {
    // A stale client must not start a metered action as a member. V75's
    // signed usage check is owner-only and enforces the live S13 gate.
    // Never forward its body. The write still checks quota under lock.
    const owner = await send(env, token, { op: 'usage', org: cmd.org });
    if (!owner.ok) return owner;
    const status = await owner.json<Parameters<typeof taskCapacity>[0]>();
    if (typeof status?.provisioned !== 'boolean') return deny(503);
    const { reason } = taskCapacity(status, Date.now());
    if (reason === 'unverified') return deny(503);
    if (reason === 'unavailable') return deny(429);
    // At the monthly limit the RPC still has to distinguish a replay or
    // an existing charged ticket from an attempt to spend another unit.
  }
  return send(env, token, cmd);
}

// Only the personal profile panel requests this shape. Both commands still
// pass their own signed database admission, using a single verified session.
async function profilePanel(env: RecruitEnv, token: string) {
  const modules = await send(env, token, { op: 'modules' });
  if (!modules.ok) return modules;
  const data = await modules.json<{ stages: number[] }>();
  if (!data.stages.includes(8)) return Response.json(data, { headers });
  const own = await send(env, token, { op: 'self' });
  if (!own.ok) return own;
  return Response.json({ ...data, personalProfile: await own.json() }, { headers });
}

type ArtService={run:(actor:string,input:unknown)=>Promise<{thumb?:Uint8Array}>};
export function artService(env:RecruitEnv,actor:string){
  const p=configuredTrial(env)
  const service=(env as RecruitEnv & {ECV_EXHIBIT_MEDIA?:ArtService}).ECV_EXHIBIT_MEDIA
  return p?.mode==='simulated'&&p.owner===actor&&p.simulatedReviewer&&env.ECV_REVIEW_MODE==='private-v1'&&
    env.ECV_REVIEW_ORGS===trialOrg&&typeof service?.run==='function'?service:null
}
export async function recruitApi(req: Request, env: RecruitEnv) {
  const enabled = enabledStages(env);
  const exchange=req.url===env.USERS_APP_ORIGIN+'/api/contact-exchange'&&exchangeEnabled(env);
  if (!enabled.length || (!exchange&&req.url !== env.USERS_APP_ORIGIN + '/api/recruitment'))
    return deny(404);
  if (
    req.method !== 'POST' ||
    req.headers.get('origin') !== env.USERS_APP_ORIGIN ||
    req.headers.get('content-type') !== 'application/json' ||
    !req.headers.has(workspaceScopeHeader) ||
    req.headers.get('sec-fetch-site') === 'cross-site'
  )
    return deny(403);
  // Only an explicitly enabled, authenticated enterprise editor can use its
  // larger body. Never pass that envelope to any existing recruitment command.
  const companyRequest=!exchange&&req.headers.get('x-company-site')==='v1';
  if(companyRequest&&(!enabled.includes(9)||!companyConfiguration(env).length&&!virtualPlan(env)))return deny(404);
  const maxRequest=companyRequest?720000:16384;
  if (!req.body || Number(req.headers.get('content-length')) > maxRequest)
    return deny(413);
  try {
    const session = createSession(
      env,
      req.headers.get('cookie') ?? '',
      'account',
      { allowRefresh: false },
    );
    const { handle, scope, uid } = await authorizeDraft(env, session);
    if (scope !== req.headers.get(workspaceScopeHeader)) return deny(403);
    const reader = req.body.getReader(),
      raw = new Uint8Array(maxRequest);
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (size + value.byteLength > raw.length) return deny(413);
        raw.set(value, size);
        size += value.byteLength;
      }
    } finally {
      await reader.cancel();
    }
    if(req.headers.has('X-Exhibit-Art')){
      const media=artService(env,uid),plan=configuredTrial(env)
      if(companyRequest||exchange||req.headers.get('X-Exhibit-Art')!=='v1'||!media||!plan||!enabled.includes(9))return deny(403)
      const cmd=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw.subarray(0,size)))
      if(!cmd||!['list','preview','publish','revoke'].includes(cmd.action)||size>1200)return deny(400)
      return withCredential(handle,async(token:string)=>{
        // The old trial confers no picture authority. The signed projection proves
        // the account is still separate; the media service checks the new grant.
        const reply=await send(env,token,{op:'simReviewerScope',reviewer:plan.simulatedReviewer.id},false)
        if(!reply.ok||!(await reply.json<{actorClear:boolean}>()).actorClear)return deny(403)
        try{
          const out=await media.run(uid,cmd)
          return Response.json(out.thumb?{...out,thumb:Buffer.from(out.thumb).toString('base64')}:out,{headers})
        }catch(error){
          if(error instanceof Error&&error.message.includes('MEDIA_CONFLICT'))return deny(409)
          return deny(503)
        }
      })
    }
    if(companyRequest){

      let cmd;
      try{cmd=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw.subarray(0,size)));}
      catch(error){if(error instanceof SyntaxError||error instanceof TypeError)return deny(400);throw error;}
      if(cmd?.op!=='companySite')return deny(400);
      if(cmd.org===trialOrg||trialMember(env,uid)){
        const plan=virtualPlan(env);
        if(!plan||cmd.org!==trialOrg||uid!==plan.owner)return deny(403);
        return await withCredential(handle,async(token:string)=>{
          // Authoritative #335 projection; no synthetic approval in the employer table.
          const check=async()=>{
            const result=await trialGateway(env,uid,{op:'modules'},async(query:Cmd|TrialScope)=>{
              const response=await send(env,token,query,false);
              if(!response.ok)throw new BusinessError('TRIAL_DENIED',response.status);
              return response.json();
            });
            return result.status===200?result.body?.testRoom:null;
          };
          const status=await check();
          if(!publisherAllowed(plan,uid,status))return deny(403);
          const result=await companyApi(env,uid,cmd,()=>{throw Error('NO_EMPLOYER_READ');},status);
          if(!publisherAllowed(plan,uid,await check()))return deny(403);
          return Response.json(result.body??{unavailable:true},{status:result.status,headers});
        });
      }
      return await withCredential(handle,async(token:string)=>{
        const result=await companyApi(env,uid,cmd,async(query:Cmd)=>{
          const response=await send(env,token,query,false);
          if(!response.ok)throw new BusinessError('COMPANY_DENIED',response.status);
          return response.json();
        });
        return Response.json(result.body??{unavailable:true},{status:result.status,headers});
      });
    }
    if(exchange&&trialMember(env,uid))return deny(403);
    if(exchange){
      try{
        const text=new TextDecoder('utf-8',{fatal:true}).decode(raw.subarray(0,size));
        const x=JSON.parse(text);
        const uuid=(id:unknown)=>typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
        if(!x||typeof x!=='object'||JSON.stringify(x)!==text||Object.keys(x).some(k=>!['action','record','intent','revision','job','choice'].includes(k))||
          !uuid(x.record)||!uuid(x.intent)||!Number.isSafeInteger(x.revision)||x.revision<0||
          !['read','request','agree','choose','confirm','approve','edit','decline','withdraw','stop','renew'].includes(x.action)||
          (x.action==='choose'?x.choice!==1:x.choice!==undefined)||(x.action==='request'?!uuid(x.job):x.job!==undefined))return deny(400);
        return await withCredential(handle,(token:string)=>send(env,token,{op:'workspaceExchange',...x}));
      }catch(error){return deny(error instanceof SyntaxError?400:503);}
    }
    let cmd: Cmd | null;
    try {
      const input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw.subarray(0,size)));
      if(trialCommand(env,uid,input)){
        if(!input||typeof input!=='object'||Array.isArray(input))return deny(400);
        return await withCredential(handle,async(token:string)=>{
          const result=await trialGateway(env,uid,input,async(query:Cmd|TrialScope)=>{
            const response=await send(env,token,query,false);
            if(!response.ok)throw new BusinessError('TRIAL_DENIED',response.status);
            return response.json();
          });
          if(input.op==='modules'&&result.status===200&&publisherAllowed(virtualPlan(env),uid,result.body?.testRoom)){
            result.body.testRoom.virtualPublisher=true;
          }
          return Response.json(result.body,{status:result.status,headers});
        });
      }
      if(input?.op==='selfGuide'){
        if(!permits(enabled,'compare')||!personalPlan(env,uid))return deny(404);
        return await withCredential(handle,async(token:string)=>{
          const result=await selfGuide(env,uid,input,async(query:Cmd)=>{
            const r=await send(env,token,query,false);
            if(!r.ok)throw new BusinessError('COMPARE_UNAVAILABLE',r.status);
            return r.json();
          });
          return Response.json(result.body,{status:result.status,headers});
        });
      }
      if(input?.op==='reviewMaterial'){
        return await withCredential(handle, async (token:string)=>{
          try{
            const response=await editorGateway(env,uid,input,enabled,async (query:Cmd)=>{
              const reply=await send(env,token,query);
              if(!reply.ok)throw Error(String(reply.status));
              return reply.json();
            });
            return new Response(response.body,{status:response.status,headers:{...headers,'Content-Type':'application/json'}});
          }catch(error){return deny(error instanceof Error&&error.message==='403'?403:503);}
        });
      }
      cmd = parseCommand(input);
    } catch {
      return deny(400);
    }
    if (!cmd) return deny(400);
    if (
      // V76: reject all new charges, even from an older client. Receipt reads remain independent.
      cmd.op === 'newTask' || cmd.op === 'arm' ||
      !permits(enabled, cmd.op) ||
      (cmd.op === 'taskAccess' && !memberRead(env)) ||
      (cmd.op === 'report' && cmd.id && !enabled.includes(10)) ||
      (cmd.org && !enabled.includes(9) && cmd.op === 'usage')
    )
      return deny(404);
    const personal = cmd.op === 'modules' && req.headers.get('X-Career-Panel') === 'profile';
    return await withCredential(handle, (token: string) =>
      personal ? profilePanel(env, token) : projectStatus(env, token, cmd!),
    );
  } catch (e) {
    return deny(e instanceof BusinessError ? e.status : 503);
  }
}
