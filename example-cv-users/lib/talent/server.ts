import { productionBuild } from '../production-build';
import type { UsersEnv } from '../config';
import { createSession } from '../auth/session';
import { authorizeDraft } from '../site/introduction-server';
import { workspaceScopeHeader } from '../editor/introduction-dto';
import { withCredential } from '../business/identity.mjs';
import { BusinessError } from '../business/protocol.mjs';
type LocalEnv = UsersEnv & {
  USERS_S12_MODE?: string;
  USERS_S13_MODE?: string;
  USERS_S11_MODE?: string;
  USERS_S10_MODE?: string;
  USERS_S9_MODE?: string;
  USERS_S8_MODE?: string;
  USERS_S8_RPC?: Fetcher;
};
export function enabled(env: LocalEnv) {
  return (
    !productionBuild &&
    env.USERS_MODE === 'isolated' &&
    env.USERS_PROJECT_REF === 'isolated-users' &&
    env.USERS_SUPABASE_URL === 'https://users.auth.example.invalid' &&
    /^http:\/\/127\.0\.0\.1:[1-9][0-9]{3,4}$/.test(env.USERS_APP_ORIGIN) &&
    env.USERS_S5_MANAGED_MODE === undefined &&
    env.USERS_PRODUCT_TEXT_MODE === undefined &&
    env.USERS_PRODUCT_TEXT_RPC === undefined &&
    env.USERS_PRODUCT_RPC_SECRET === undefined &&
    env.USERS_S8_MODE === 'synthetic-only' &&
    typeof env.USERS_S8_RPC?.fetch === 'function'
  );
}
export async function talentAPI(req: Request, env: LocalEnv) {
  const headers = {
    'Cache-Control': 'private, no-store',
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
  };
  const fail = (status: number) =>
    Response.json({ error: 'unavailable' }, { status, headers });
  if (!enabled(env) || req.url !== env.USERS_APP_ORIGIN + '/api/talent')
    return fail(404);
  if (
    req.method !== 'POST' ||
    req.headers.get('origin') !== env.USERS_APP_ORIGIN ||
    req.headers.get('content-type') !== 'application/json' ||
    !req.headers.has(workspaceScopeHeader)
  )
    return fail(403);
  if (!req.body || Number(req.headers.get('content-length')) > 32768)
    return fail(413);
  try {
    const session = createSession(
      env,
      req.headers.get('cookie') ?? '',
      'account',
      { allowRefresh: false },
    );
    const { handle, scope } = await authorizeDraft(env, session);
    if (scope !== req.headers.get(workspaceScopeHeader)) return fail(403);
    const bytes = new Uint8Array(32768);
    let length = 0;
    const reader = req.body.getReader();
    for (;;) {
      const { done, value: part } = await reader.read();
      if (done) break;
      if (length + part.length > bytes.length) return fail(413);
      bytes.set(part, length);
      length += part.length;
    }
    let command: unknown;
    try {
      command = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(
          bytes.subarray(0, length),
        ),
      );
    } catch {
      return fail(400);
    }
    if (!command || typeof command !== 'object' || !('action' in command))
      return fail(400);
    const action = command.action;
    if (typeof action !== 'string') return fail(400);
    const permitted =
      (action === 'platform' && platformEnabled(env)) ||
      (action === 'agent' && agentEnabled(env)) ||
      (action === 'matching' && matchEnabled(env)) ||
      (action === 'notifications' && inboxEnabled(env)) ||
      (action === 'enterprise' && enterpriseEnabled(env)) ||
      [
        'read',
        'sources',
        'save',
        'pause',
        'revoke',
        'withdraw',
        'confirm',
        'search',
        'detail',
      ].includes(action);
    if (
      (action === 'search' || action === 'detail') &&
      'org' in command &&
      !enterpriseEnabled(env)
    )
      return fail(404);
    // Legacy enterprise buttons dispatch these two commands through the inbox.
    if (
      action === 'enterprise' &&
      !inboxEnabled(env) &&
      'payload' in command &&
      command.payload &&
      typeof command.payload === 'object' &&
      'action' in command.payload &&
      (command.payload.action === 'intent' ||
        command.payload.action === 'respond')
    )
      return fail(404);
    if (!permitted) return fail(404);
    const result: Response = await withCredential(handle, (token: string) =>
      env.USERS_S8_RPC!.fetch('https://talent.example.invalid/command', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token },
        body: bytes.slice(0, length),
      }),
    );
    if (
      action === 'enterprise' &&
      !inboxEnabled(env) &&
      result.ok &&
      'payload' in command &&
      command.payload &&
      typeof command.payload === 'object' &&
      'action' in command.payload &&
      (command.payload.action === 'home' ||
        command.payload.action === 'activity')
    ) {
      const data = await result.json<Record<string, unknown>>();
      return Response.json(
        {
          ...data,
          [command.payload.action === 'home' ? 'requests' : 'sent']: [],
        },
        { headers },
      );
    }
    return new Response(result.body, { status: result.status, headers });
  } catch (error) {
    return fail(error instanceof BusinessError ? error.status : 503);
  }
}

export function enterpriseEnabled(env: LocalEnv) {
  return enabled(env) && env.USERS_S9_MODE === 'synthetic-only';
}

export function inboxEnabled(env: LocalEnv) {
  return enterpriseEnabled(env) && env.USERS_S10_MODE === 'synthetic-only';
}

export function matchEnabled(env: LocalEnv) {
  return inboxEnabled(env) && env.USERS_S11_MODE === 'synthetic-only';
}

export function agentEnabled(env: LocalEnv) {
  return matchEnabled(env) && env.USERS_S12_MODE === 'synthetic-only';
}

export function platformEnabled(env: LocalEnv) {
  return agentEnabled(env) && env.USERS_S13_MODE === 'synthetic-only';
}
