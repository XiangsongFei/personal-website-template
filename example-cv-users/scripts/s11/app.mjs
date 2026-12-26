import { jointApp } from '../s10/app.mjs';
import { schema, sql } from './install.mjs';
import { dispatch } from './store.mjs';

export const matchingApp = (port, count = 30, agent) =>
  jointApp(port, count, {
    dispatch,
    agent,
    async prepare(db, auth) {
      await schema(db);
      await db.sql(sql('02-jobs'));
      await db.sql(sql('03-results'));
      await db.sql('UPDATE matching.runtime SET enabled=true');
      if (agent) await agent.prepare(db, auth);
    },
  });
