import { app } from '../s8/app.mjs';
import { prepare as organizations } from '../s9/app.mjs';
import { dispatch as enterprise } from '../s9/service.mjs';
import { dispatch, install } from './store.mjs';

export const jointApp = (port, count = 30, matching) =>
  app(port, count, {
    notifications: true,
    matching,
    async prepare(db, auth) {
      await organizations(db, auth, !!matching?.agent?.platform);
      await install(db);
      await db.sql('UPDATE inbox.runtime SET enabled=true');
      if (matching) await matching.prepare(db, auth);
    },
    dispatch(db, actor, cmd) {
      if (
        cmd.action === 'notifications' ||
        (cmd.action === 'enterprise' &&
          ['intent', 'respond'].includes(cmd.payload?.action))
      )
        return dispatch(db, actor, cmd);
      return enterprise(db, actor, cmd);
    },
  });
