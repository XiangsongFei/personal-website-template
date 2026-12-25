import {productionBuild} from './production-build.ts';
import type {UsersEnv} from './config.ts';

// Reserved names for the in-process Staging candidate. There is no Hosted target here.
export const STAGING_CANDIDATE = Object.freeze({
  mode: 'staging-candidate',
  project: 'staging-candidate',
  origin: 'https://app.staging.example.invalid',
  authOrigin: 'https://auth.staging.example.invalid',
  issuer: 'https://auth.staging.example.invalid/auth/v1',
  publishableKey: productionBuild?'': 'sb_publishable_STAGING_CANDIDATE_ONLY',
  qualification: 'https://qualification.staging.example.invalid',
  setup: 'https://owner.staging.example.invalid',
  text: 'https://draft.staging.example.invalid',
  registrarHost: 'db.staging.example.invalid',
  socketPath: '/run/ecv-staging-candidate/postgrest.sock',
});

export function stagingCandidate(env: UsersEnv) {
  const target = STAGING_CANDIDATE;
  if(productionBuild)return;
  const {USERS_STAGING_AUTH: auth, USERS_STAGING_QUALIFICATION: qualification,
    USERS_STAGING_SITE_SETUP: setup, USERS_STAGING_DRAFT_TEXT: text} = env;
  if (env.USERS_MODE !== target.mode || env.USERS_PROJECT_REF !== target.project ||
      env.USERS_APP_ORIGIN !== target.origin || env.USERS_SUPABASE_URL !== target.authOrigin ||
      env.USERS_PUBLISHABLE_KEY !== target.publishableKey || typeof auth?.fetch !== 'function' ||
      typeof qualification?.fetch !== 'function' || typeof setup?.fetch !== 'function' || typeof text?.fetch !== 'function') return;
  return {auth, qualification, setup, text};
}

export function stagingCandidateScope(scope: {
  testOnly: boolean; project: string; authIssuer: string; privateOrigin: string; registrarHost: string; socketPath: string;
} | undefined, service: 'qualification' | 'setup' | 'text') {
  const target = STAGING_CANDIDATE;
  return scope?.testOnly === true && scope.project === target.project && scope.authIssuer === target.issuer &&
    scope.privateOrigin === target[service] && scope.registrarHost === target.registrarHost && scope.socketPath === target.socketPath;
}
