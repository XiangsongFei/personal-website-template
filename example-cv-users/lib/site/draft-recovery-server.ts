import {createSession} from '../auth/session';
import type {UsersEnv} from '../config';
import {draftRecoveryPath, recoveryBytes, recoveryHex} from '../editor/draft-recovery';
import {workspaceScopeHeader} from '../editor/introduction-dto';
import {BusinessError} from '../business/protocol.mjs';
import {authorizeDraft, introductionEnabled, introductionService} from './introduction-server';
import {hasEmptyBody} from './owner-qualification-activity-server';
import {resumeTextEnabled} from './resume-text-server';

const hex = /^[a-f0-9]{64}$/;
const headers = {'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',Vary:'Cookie'};
export const draftRecoveryEnabled = (env: UsersEnv) => env.USERS_MODE!=='staging-candidate'&&hex.test(env.USERS_TEXT_RECOVERY_KEY ?? '') &&
  introductionEnabled(env) && resumeTextEnabled(env);

export async function draftRecoveryKeyAPI(request: Request, env: UsersEnv) {
  const response = (status: number) => new Response(null,{status,headers});
  const url = new URL(request.url);
  if (!draftRecoveryEnabled(env) || request.method !== 'POST' || url.pathname !== draftRecoveryPath ||
      url.origin !== env.USERS_APP_ORIGIN || url.search) return response(404);
  if (request.headers.get('Origin') !== url.origin || request.headers.get('Sec-Fetch-Site') === 'cross-site' ||
      !hex.test(request.headers.get(workspaceScopeHeader) ?? '')) return response(403);
  try {
    if (!await hasEmptyBody(request)) return response(403);
    const session = createSession(env,request.headers.get('Cookie') ?? '','account',{allowRefresh:false});
    const auth = await authorizeDraft(env,session);
    if (request.headers.get(workspaceScopeHeader) !== auth.scope) return response(409);
    const siteId = await introductionService(env,auth).mine(auth.handle);
    if (!siteId) return response(403);
    const master = await crypto.subtle.importKey('raw',recoveryBytes(env.USERS_TEXT_RECOVERY_KEY!),
      {name:'HMAC',hash:'SHA-256'},false,['sign']);
    const key = await crypto.subtle.sign('HMAC',master,new TextEncoder().encode(JSON.stringify(
      ['example-cv-editor-recovery-v1',auth.project,url.origin,auth.uid,siteId])));
    return Response.json({key:recoveryHex(new Uint8Array(key))},{headers:{...headers,[workspaceScopeHeader]:auth.scope}});
  } catch (error) {
    return response(error instanceof BusinessError ? error.status : 503);
  }
}
