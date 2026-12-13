import {v5Target} from '../v5-target.ts';
import { AuthClient } from '@supabase/supabase-js';
import { TARGET } from '../config.ts';
import { createIdentityAdapter } from './identity.mjs';
import { deny } from './protocol.mjs';


const allowedPaths = new Set(['/auth/v1/user', '/auth/v1/.well-known/jwks.json']);
const bearer = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export function createOwnerAuth({ publishableKey, fetcher = globalThis.fetch, hostedV5 = false } = {}) {
  const target = hostedV5 === true ? v5Target() : undefined;
  if (target && publishableKey !== target.publishableKey) return deny('NOT_CONFIGURED',503);
  const origin = target?.authOrigin ?? `https://${TARGET}.supabase.co`;
  const issuer = origin + '/auth/v1';
  if (typeof publishableKey !== 'string' || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey) ||
      typeof fetcher !== 'function') {
    return deny('NOT_CONFIGURED', 503);
  }

  const client = new AuthClient({
    url: issuer,
    headers: { apikey: publishableKey },
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    skipAutoInitialize: true,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const authorization = request.headers.get('authorization');
      if (url.origin !== origin || url.search || url.hash || !allowedPaths.has(url.pathname) ||
          request.method !== 'GET' || request.headers.has('cookie') ||
          request.headers.get('apikey') !== publishableKey ||
          (url.pathname === '/auth/v1/user' &&
            (!authorization?.startsWith('Bearer ') || !bearer.test(authorization.slice(7))))) {
        return deny('AUTH_TARGET_DENIED', 503);
      }
      try {
        const response = await fetcher(request, {
          redirect: 'error',
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(4000)]),
        });
        if (!response.redirected && (response.status < 300 || response.status >= 400)) return response;
      } catch {
        // Return a bounded error response without exposing an upstream error or credential.
      }
      return new Response(null, { status: 503 });
    },
  });

  const read = method => async token => {
    if (typeof token !== 'string' || token.length > 16384 || !bearer.test(token)) {
      return deny('IDENTITY_REQUIRED', 401);
    }
    const result = await client[method](token);
    const status = result.error?.status;
    if (status === 0 || status === 408 || status === 429 || status >= 500) {
      return deny('IDENTITY_UNAVAILABLE', 503);
    }
    return result;
  };
  const auth = Object.freeze({ getClaims: read('getClaims'), getUser: read('getUser') });
  return Object.freeze({ auth, identity: createIdentityAdapter({ issuer, auth }) });
}
