// SSH-forwarded HTTPS preview for the synthetic account Worker.
import {readFileSync} from 'node:fs';
import {createServer} from 'node:https';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {runtime} from '../tests/runtime.mjs';
import {realAuthority, TEST_KEY} from '../tests/auth-fixture.mjs';
import {authorizeLocalRequest, HTTPS_ORIGIN, outgoingHeaders} from './local-https-boundary.mjs';

const tlsDirectory = new URL('../.runtime/dev-preview/', import.meta.url);
const key = readFileSync(new URL('server.key', tlsDirectory));
const cert = readFileSync(new URL('server.pem', tlsDirectory));
const address = new URL(HTTPS_ORIGIN);
const accountActions = new Set([
  'login', 'logout', 'refresh', 'register', 'verify-email', 'resend-confirmation',
  'recovery-otp-send', 'recovery-otp-verify', 'recovery-logout', 'reset-password', 'change-password',
].map(action => '/api/account/' + action));
const authority = await realAuthority();
const worker = runtime({
  unsafeInspectDurableObjects: false,
  bindings: {
    USERS_CURRENT_PASSWORD_POLICY: 'ON',
    USERS_MODE: 'isolated',
    USERS_PROJECT_REF: 'isolated-users',
    USERS_SUPABASE_URL: 'https://users.auth.example.invalid',
    USERS_PUBLISHABLE_KEY: TEST_KEY,
    USERS_APP_ORIGIN: address.origin,
  },
  outboundService: async request => {
    if (request.method === 'POST') {
      const {email} = await request.clone().json().catch(() => ({}));
      if (email !== undefined && (typeof email !== 'string' || !/@[^@]+\.invalid$/i.test(email))) {
        return Response.json({code: 'invalid_credentials'}, {status: 400});
      }
    }
    return authority.fetch(request);
  },
});

async function respond(incoming, outgoing) {
  let request;
  try {
    request = authorizeLocalRequest(incoming, accountActions);
  } catch {
    outgoing.writeHead(403, {'Cache-Control': 'private, no-store'}).end();
    return;
  }

  try {
    let body;
    if (request.method === 'POST') {
      const chunks = [];
      let length = 0;
      for await (const chunk of incoming) {
        length += chunk.length;
        if (length > 4096) {
          outgoing.writeHead(413, {'Cache-Control': 'private, no-store'}).end();
          return;
        }
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks);
    }
    const response = await worker.dispatchFetch(request.url, {
      method: request.method, headers: request.headers, body, redirect: 'manual',
    });
    outgoing.writeHead(response.status, outgoingHeaders(response));
    if (request.method === 'HEAD' || !response.body) {
      await response.body?.cancel();
      outgoing.end();
    } else {
      await pipeline(Readable.fromWeb(response.body), outgoing);
    }
  } catch {
    if (outgoing.headersSent) outgoing.destroy();
    else outgoing.writeHead(502, {'Cache-Control': 'private, no-store'}).end();
  }
}

const server = createServer({key, cert, minVersion: 'TLSv1.2'}, respond);
server.requestTimeout = 20000;
server.headersTimeout = 10000;
try {
  await worker.ready;
  await new Promise((ready, reject) => {
    server.once('error', reject);
    server.listen(Number(address.port), address.hostname, ready);
  });
} catch (error) {
  await worker.dispose();
  throw error;
}
console.log(`Synthetic account preview ready at ${address.origin}/login`);
