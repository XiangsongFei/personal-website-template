import {workspaceOrigin} from './workspace-origin.ts';
import {createHash} from 'node:crypto';
import {v5Worker} from './v5-target.ts';
import type { RecoveryState } from '../worker/recovery-state';
import { normalizeEmail } from './account/policy.ts';
import { stagingCandidate } from './staging-candidate.ts';
export { normalizeEmail } from './account/policy.ts';
export interface UsersEnv {
  ECV_FILE_WORKSPACE?:string;
  ECV_FILE_PHOTO_MODE?:string;
    ECV_WORKSPACE_PREVIEW?: 'hr'|'ops';
    USERS_MODE: string;
    USERS_PROJECT_REF: string;
    USERS_SUPABASE_URL: string;
    USERS_APP_ORIGIN: string;
    USERS_PUBLISHABLE_KEY?: string;
    USERS_CURRENT_PASSWORD_POLICY?: string;
    // Dedicated in-process Staging bindings, with no fallback to global fetch.
    USERS_V5_QUALIFICATION_VPC?: Fetcher;
    USERS_V5_SETUP_VPC?: Fetcher;
    USERS_V5_TEXT_VPC?: Fetcher;
    USERS_V5_BUSINESS_WINDOW?: string;
    USERS_STAGING_QUALIFICATION_MTLS?: Fetcher;
    USERS_STAGING_SETUP_MTLS?: Fetcher;
    USERS_STAGING_TEXT_MTLS?: Fetcher;
    USERS_STAGING_AUTH?: Fetcher;
    USERS_STAGING_QUALIFICATION?: Fetcher;
    USERS_STAGING_SITE_SETUP?: Fetcher;
    USERS_STAGING_DRAFT_TEXT?: Fetcher;
    // Trusted startup bindings only; never populated from a request or browser cookie.
    USERS_CONTROLLED_EXECUTOR?: string;
    USERS_CONTROLLED_BATCH?: string;
    USERS_CONTROLLED_BUILD?: string;
    USERS_CONTROLLED_APPROVAL?: string;
    USERS_CONTROLLED_EXPIRES_AT?: string;
    USERS_CONTROLLED_EGRESS?: Fetcher;
    USERS_S5_SITE_MODE?: string;
    USERS_S5_PUBLISH_MODE?: string;
    USERS_S5_OWNER_PIN?: string;
    USERS_S5_MANAGED_MODE?: string;
    USERS_S5_PRIVATE_UNTIL?: string;
    USERS_S5_OWNER_PINS?: string;
    USERS_PRODUCT_TEXT_MODE?: string;
    USERS_PRIVATE_TEXT_HISTORY?: string;
    USERS_PRODUCT_TEXT_RPC?: Fetcher;
    USERS_PRODUCT_RPC_SECRET?: string;
    USERS_OWNER_TEXT_AUDIENCE?: string;
    USERS_OWNER_QUALIFICATION_HANDOFF_MODE?: string;
    USERS_OWNER_QUALIFICATION_ACTIVITY_MODE?: string;
    USERS_TEXT_RECOVERY_KEY?: string;
    USERS_OWNER_QUALIFICATION_HANDOFF?: Fetcher;
    USERS_INTRODUCTION_MODE?: string;
    USERS_INTRODUCTION_RPC?: Fetcher;
    USERS_OWNER_DRAFT_TEXT_RPC?: Fetcher;
    USERS_OWNER_SITE_SETUP_MODE?: string;
    USERS_OWNER_SITE_SETUP_RPC?: Fetcher;
    USERS_RESUME_TEXT_MODE?: string;
    USERS_RESUME_TEXT_RPC?: Fetcher;
    USERS_RESUME_TEXT_PREVIEW_MODE?: string;
    USERS_J5_METADATA_MODE?: string;
    USERS_J5_METADATA_RPC?: Fetcher;
    USERS_OWNER_DRAFT_METADATA_RPC?: Fetcher;
    USERS_AI_MODE?: string;
    USERS_AI_AUDIENCE?: string;
    USERS_AI_INLINE_FAST?: string;
    USERS_AI_ADMISSION?: Fetcher;
    USERS_AI_PROVIDER_REHEARSAL?: Fetcher;
    USERS_OWNER_AI_ADMISSION?: Fetcher;
    USERS_OWNER_AI_OPENAI_KEY?: string;
    USERS_HISTORY_MODE?: string;
    USERS_HISTORY_RPC?: Fetcher;
    USERS_OWNER_HISTORY_RPC?: Fetcher;
    USERS_PUBLICATION_MODE?: string;
    USERS_PUBLICATION_HISTORY_MODE?: string;
    USERS_PUBLICATION_PUBLIC_MODE?: string;
    USERS_J6_OWNER_MODE?: string;
    USERS_J6_OWNER_RPC?: Fetcher;
    USERS_OWNER_RELEASE_RPC?: Fetcher;
    USERS_OWNER_RELEASE_PUBLIC?: Fetcher;
    USERS_OWNER_RELEASE_PUBLIC_FILE?: Fetcher;
    USERS_J6_PUBLIC_RELEASE?: Fetcher;
    USERS_J6_PUBLIC_FILE?: Fetcher;
    USERS_PUBLICATION_PUBLIC_RPC?: Fetcher;
    USERS_PUBLICATION_RPC?: Fetcher;
    USERS_PRIVATE_ASSETS_MODE?: string;
    USERS_PRIVATE_ASSETS?: Fetcher;
    USERS_PRIVATE_ASSET_CONTENT_MODE?: string;
    USERS_PRIVATE_ASSET_CONTENT?: Fetcher;
    USERS_OWNER_FILE_MANAGED_MODE?: string;
    USERS_PRIVATE_FILE_R2?: R2Bucket;
    USERS_OWNER_FILE_CATALOG_MODE?: string;
    USERS_OWNER_FILE_CATALOG_RPC?: Fetcher;
    USERS_OWNER_FILE_UPLOAD_MODE?: string;
    USERS_OWNER_FILE_UPLOAD?: Fetcher;
    USERS_OWNER_FILE_REFERENCE_MODE?: string;
    USERS_OWNER_FILE_REFERENCE_RPC?: Fetcher;
    USERS_PDF_SHARE_MODE?: string;
    USERS_PDF_SHARE_ORIGIN?: string;
    USERS_PDF_SHARE_OWNER?: Fetcher;
    USERS_PDF_SHARE_READER?: Fetcher;
    USERS_PDF_SHARE_RECIPIENT_MODE?: string;
    USERS_OWNER_PDF_SHARE?: Fetcher;
    USERS_VERIFIED_PDF_SHARE_READER?: Fetcher;
    USERS_RECOVERY_STATE: DurableObjectNamespace<RecoveryState>;
    ASSETS: Fetcher;
}
export const TARGET = 'makwjnbubmrmopjhzror';
export const COOKIE = { account: '__Host-ecv-users-session', recovery: '__Host-ecv-users-recovery', tx: '__Host-ecv-users-tx', grant: '__Host-ecv-users-grant' } as const;
export const POLICY = { path: '/', secure: true, httpOnly: true, sameSite: 'lax' as const };
export function configuration(env: UsersEnv) {
    if (env.USERS_MODE === 'production') {
        if (env.USERS_PROJECT_REF !== TARGET || env.USERS_SUPABASE_URL !== `https://${TARGET}.supabase.co` || !workspaceOrigin(env))
            throw Error('configuration_denied');
    }
    else if (env.USERS_MODE === 'isolated') {
        const origin = new URL(env.USERS_APP_ORIGIN);
        if (env.USERS_PROJECT_REF !== 'isolated-users' || env.USERS_SUPABASE_URL !== 'https://users.auth.example.invalid' || !['localhost', '127.0.0.1'].includes(origin.hostname) || origin.origin !== env.USERS_APP_ORIGIN || !['http:', 'https:'].includes(origin.protocol))
            throw Error('configuration_denied');
    }
    else if(env.USERS_MODE==='s5-private'){
        // Separately approved, short-lived loopback pilot only. The SHA pin
        // matches both closed SQL increments. A user URL cannot pick a project.
        const until=Number(env.USERS_S5_PRIVATE_UNTIL);
        if(env.USERS_S5_MANAGED_MODE!=='signed-v1'||env.USERS_APP_ORIGIN!=='https://localhost:8795'||
           env.USERS_PROJECT_REF===TARGET||!(/^[a-z0-9]{20}$/).test(env.USERS_PROJECT_REF)||
           createHash('sha256').update(env.USERS_PROJECT_REF).digest('hex')!=='d9d0b83f96ee87a9c178a19489dab2276944294ffa552857be51caba53836450'||
           env.USERS_SUPABASE_URL!=='https://'+env.USERS_PROJECT_REF+'.supabase.co'||
           !/^[a-f0-9]{64}(,[a-f0-9]{64})?$/.test(env.USERS_S5_OWNER_PINS??'')||
           !Number.isSafeInteger(until)||until<=Date.now()||until>Date.now()+7200000)
            throw Error('configuration_denied');
    }
    else if (env.USERS_MODE === 'controlled-real') {
        const until = Number(env.USERS_CONTROLLED_EXPIRES_AT);
        if (env.USERS_PROJECT_REF !== TARGET || env.USERS_SUPABASE_URL !== `https://${TARGET}.supabase.co`
            || env.USERS_APP_ORIGIN !== 'https://127.0.0.1:8787'
            || env.USERS_CONTROLLED_EXECUTOR !== 's2-users-real-v1'
            || !/^S2-USERS-REAL-[A-Za-z0-9-]{8,80}$/.test(env.USERS_CONTROLLED_BATCH ?? '')
            || !/^[a-f0-9]{64}$/.test(env.USERS_CONTROLLED_BUILD ?? '')
            || !/^[a-f0-9]{64}$/.test(env.USERS_CONTROLLED_APPROVAL ?? '')
            || !Number.isSafeInteger(until) || until <= Date.now() || until > Date.now() + 40 * 60_000
            || typeof env.USERS_CONTROLLED_EGRESS?.fetch !== 'function')
            throw Error('configuration_denied');
    }
    else if (env.USERS_MODE === 'hosted-staging-v5') {
        if (!v5Worker(env)) throw Error('configuration_denied');
    }
    else if (env.USERS_MODE === 'staging-candidate') {
        if (!stagingCandidate(env)) throw Error('configuration_denied');
    }
    else
        throw Error('configuration_disabled');
    if (!env.USERS_PUBLISHABLE_KEY || !env.USERS_PUBLISHABLE_KEY.startsWith('sb_publishable_'))
        throw Error('configuration_key_denied');
    return { url: env.USERS_SUPABASE_URL, key: env.USERS_PUBLISHABLE_KEY, origin: env.USERS_APP_ORIGIN, project: env.USERS_PROJECT_REF };
}
export async function digest(s: string) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(n => n.toString(16).padStart(2, '0')).join(''); }
// Presentation and handoff selection only. The API and database still independently
// authorize the verified session. Never derive the audience from browser input.
export function restrictedPilot(env:UsersEnv){
    return env.USERS_MODE==='s5-private'||(env.USERS_MODE==='isolated'&&
        env.USERS_S5_MANAGED_MODE==='signed-v1'&&env.USERS_S5_OWNER_PINS!==undefined);
}
export async function usesOwnerText(env: UsersEnv, verifiedId: string) {
    if(restrictedPilot(env)){
        configuration(env);
        const pin=await digest(env.USERS_PROJECT_REF+'\0s5-owner\0'+verifiedId);
        return env.USERS_S5_OWNER_PINS!.split(',').includes(pin);
    }
    const list = env.USERS_OWNER_TEXT_AUDIENCE;
    if (env.USERS_MODE !== 'production') return true;
    // The combined admin rollout must never opt every existing account in
    // when a release omits its audience. Preserve standalone integrations.
    if (list === undefined) return !(env.USERS_OWNER_SITE_SETUP_MODE === 'owner-workspace-v1' &&
        env.USERS_OWNER_QUALIFICATION_HANDOFF_MODE === 'owner-r3-v1' &&
        env.USERS_INTRODUCTION_MODE === 'owner-v1' && env.USERS_RESUME_TEXT_MODE === 'owner-v1');
    if (typeof list !== 'string' || !/^[a-f0-9]{64}(,[a-f0-9]{64})?$/.test(list)) return false;
    const pins = list.split(',');
    return new Set(pins).size === pins.length &&
        pins.includes(await digest('admin-text:' + TARGET + ':' + verifiedId));
}
export async function accountKey(project: string, email: string) { return digest(project + '\0' + normalizeEmail(email)); }
export function safeReturn(value: unknown) { return value === undefined || value === '/account'; }
