import { jointApp } from '../s10/app.mjs';
import { schema, sql } from './install.mjs';
import { dispatch } from './store.mjs';

export const matchingApp = (port, count = 30) =>
  jointApp(port, count, {
    dispatch,
    async prepare(db) {
      await schema(db);
      await db.sql(sql('02-jobs'));
      await db.sql(sql('03-results'));
      await db.sql('UPDATE matching.runtime SET enabled=true');
    },
  });
