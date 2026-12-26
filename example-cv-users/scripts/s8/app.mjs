import { runtime } from '../../tests/runtime.mjs';
import { realAuthority, TEST_KEY } from '../../tests/auth-fixture.mjs';
import { postgresRepository } from '../s5/postgres-repository.mjs';
import { textPostgresBindings } from '../../lib/publication/postgres-text.node.mjs';
import { database, owner } from './database.mjs';
import { execute, failure } from './commands.mjs';
import { search } from './search.mjs';
import { seed } from './seed.mjs';
import { deny, uuid } from '../../lib/business/protocol.mjs';

export async function app(port, count = 30, enterprise) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error('Invalid local port');
  const origin = 'http://127.0.0.1:' + port;
  const auth = await realAuthority();
  const db = await database([auth.ids.A, auth.ids.B]);
  let worker;
  const pending = new Set(),
    failures = [];
  // A page can close while dashboard appearance reads are still using psql.
  function track(fn) {
    return async (...args) => {
      const task = fn(...args);
      pending.add(task);
      try {
        return await task;
      } finally {
        pending.delete(task);
      }
    };
  }
  async function close() {
    try {
      await worker?.dispose();
    } finally {
      try {
        await Promise.all([...pending]);
      } finally {
        await db.close();
      }
    }
    if (failures.length) throw new AggregateError(failures, 'S5 service error');
  }
  try {
    await seed(db, count);
    await db.sql('UPDATE talent.runtime SET enabled=true');
    if (enterprise) await enterprise.prepare(db, auth);
    const repository = postgresRepository(db);
    const bindings = textPostgresBindings({
      identify: auth.principal,
      ...repository,
      reportError: (op, e) => {
        failures.push(new Error(op));
        console.error('S5 unavailable', op, e.code ?? e.name);
      },
    });
    async function boot() {
      worker = runtime({
        port,
        unsafeInspectDurableObjects: false,
        compatibilityFlags: ['nodejs_compat', 'enable_request_signal'],
        bindings: {
          USERS_MODE: 'isolated',
          USERS_PROJECT_REF: 'isolated-users',
          USERS_APP_ORIGIN: origin,
          USERS_SUPABASE_URL: 'https://users.auth.example.invalid',
          USERS_PUBLISHABLE_KEY: TEST_KEY,
          USERS_CURRENT_PASSWORD_POLICY: 'ON',
          USERS_J5_METADATA_MODE: 'candidate',
          USERS_INTRODUCTION_MODE: 'synthetic',
          USERS_RESUME_TEXT_MODE: 'synthetic',
          USERS_RESUME_TEXT_PREVIEW_MODE: 'batched-private',
          USERS_J6_OWNER_MODE: 'text-postgres',
          USERS_PUBLICATION_PUBLIC_MODE: 'j6-candidate',
          USERS_S8_MODE: 'synthetic-only',
          ...(enterprise ? { USERS_S9_MODE: 'synthetic-only' } : {}),
          ...(enterprise?.matching?.agent?.platform
            ? { USERS_S13_MODE: 'synthetic-only' }
            : {}),
          ...(enterprise?.matching?.agent
            ? { USERS_S12_MODE: 'synthetic-only' }
            : {}),
          ...(enterprise?.matching ? { USERS_S11_MODE: 'synthetic-only' } : {}),
          ...(enterprise?.notifications
            ? { USERS_S10_MODE: 'synthetic-only' }
            : {}),
          ...(enterprise?.matching?.agent?.platform?.closeInbox
            ? { USERS_S10_MODE: 'off' }
            : {}),
          // Rehearse a missing dependency while keeping the real synthetic RPC installed.
          ...(enterprise?.matching?.agent?.platform?.closeMatching
            ? { USERS_S11_MODE: 'off' }
            : {}),
        },
        serviceBindings: {
          ...Object.fromEntries(
            Object.entries(bindings).map(([key, fn]) => [key, track(fn)]),
          ),
          USERS_S8_RPC: track(async (req) => {
            try {
              const actor = auth.principal(req);
              if (
                !actor ||
                actor.recovery ||
                req.url !== 'https://talent.example.invalid/command'
              )
                deny();
              const simulator = !enterprise && actor.id === auth.ids.B;
              let cmd;
              try {
                cmd = await req.json();
              } catch {
                return Response.json({ error: 'invalid' }, { status: 400 });
              }
              if (
                enterprise?.matching?.agent?.platform &&
                cmd?.action === 'platform'
              )
                return Response.json(
                  await enterprise.matching.agent.platform.dispatch(
                    db,
                    actor,
                    cmd,
                  ),
                );
              if (enterprise?.matching?.agent && cmd?.action === 'agent')
                return Response.json(
                  await enterprise.matching.agent.dispatch(db, actor, cmd),
                );
              if (enterprise?.matching && cmd?.action === 'matching')
                return Response.json(
                  await enterprise.matching.dispatch(db, actor, cmd),
                );
              if (
                enterprise &&
                (['search', 'detail', 'enterprise'].includes(cmd?.action) ||
                  (enterprise.notifications && cmd?.action === 'notifications'))
              )
                return Response.json(await enterprise.dispatch(db, actor, cmd));
              if (['search', 'detail'].includes(cmd?.action)) {
                if (!simulator) deny();
                await owner(db, actor, { action: 'read' });
                return Response.json(await search(db, cmd));
              }
              return Response.json(await execute(db, actor, cmd, simulator));
            } catch (e) {
              const response = failure(e);
              if (response.status === 503)
                failures.push(new Error('Local RPC unavailable'));
              return response;
            }
          }),
        },
        outboundService: track(async (req) => {
          const url = new URL(req.url);
          if (url.origin !== 'https://users.auth.example.invalid')
            throw Error('No external network');
          if (
            req.method === 'POST' &&
            ['/auth/v1/signup', '/auth/v1/token'].includes(url.pathname)
          ) {
            const { email } = await req.clone().json();
            if (email && !/^[a-z0-9._+-]+@example\.invalid$/i.test(email))
              return Response.json(
                { message: 'Synthetic only' },
                { status: 400 },
              );
          }
          const prior = auth.principal(req);
          const response = await auth.fetch(req);
          if (
            response.ok &&
            url.pathname === '/auth/v1/token' &&
            url.search === '?grant_type=password'
          ) {
            const session = await response.clone().json();
            const actor = auth.principal(
              new Request(req.url, {
                headers: { Authorization: 'Bearer ' + session.access_token },
              }),
            );
            if (!actor || actor.recovery || !uuid(actor.id))
              throw Error('Invalid session');
            if (!Object.values(auth.ids).includes(actor.id))
              await db.sql(`WITH fresh AS (
 INSERT INTO site_data.sites(owner_auth_user_id) VALUES ('${actor.id}') ON CONFLICT DO NOTHING RETURNING id)
 INSERT INTO site_data.site_publications(site_id) SELECT id FROM fresh;`);
            if (enterprise)
              await db.sql(
                `INSERT INTO hr.people(uid) VALUES ('${actor.id}') ON CONFLICT DO NOTHING`,
              );
            await repository.register(actor);
          }
          if (response.ok && url.pathname === '/auth/v1/logout' && prior)
            await repository.revoke(prior);
          return response;
        }),
      });
      const url = await worker.ready;
      if (url.origin !== origin) throw Error('Unexpected binding');
    }
    await boot();
    return {
      get worker() {
        return worker;
      },
      db,
      origin,
      close,
      async restart() {
        await worker.dispose();
        await Promise.all([...pending]);
        await db.restart();
        await boot();
      },
    };
  } catch (e) {
    await close();
    throw e;
  }
}
