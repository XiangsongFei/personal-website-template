import { app } from '../s8/app.mjs';
import {
  TEST_KEY,
  TEST_PASSWORD,
  TEST_OTP,
} from '../../tests/auth-fixture.mjs';
import { uuid } from '../../lib/business/protocol.mjs';
import { schema, operations } from './store.mjs';
import { dispatch } from './service.mjs';
export async function prepare(db, auth, operator = false) {
  await db.sql(schema);
  await db.sql(operations);
  const ids = { ...auth.ids };
  for (const tag of operator ? 'CDEFRGHO' : 'CDEFRGH') {
    const email = 'user-' + tag.toLowerCase() + '@example.invalid';
    const call = async (op, data) => {
      const r = await auth.fetch(
        'https://users.auth.example.invalid/auth/v1/' + op,
        {
          method: 'POST',
          headers: { apikey: TEST_KEY },
          body: JSON.stringify({ email, ...data }),
        },
      );
      if (!r.ok) throw Error('Synthetic enrollment failed');
      return r.json();
    };
    await call('signup', { password: TEST_PASSWORD });
    const result = await call('verify', { token: TEST_OTP, type: 'signup' });
    if (!uuid(result.user.id)) throw Error('Invalid synthetic identity');
    ids[tag] = result.user.id;
  }
  await db.sql(`BEGIN;
 INSERT INTO site_data.sites(owner_auth_user_id) VALUES ${Object.values(ids)
   .map((id) => "('" + id + "')")
   .join(',')} ON CONFLICT DO NOTHING;
 INSERT INTO site_data.site_publications(site_id) SELECT id FROM site_data.sites WHERE owner_auth_user_id IN (${Object.values(
   ids,
 )
   .map((id) => "'" + id + "'")
   .join(',')}) ON CONFLICT DO NOTHING;
 INSERT INTO hr.people(uid,tag) VALUES ${Object.entries(ids)
   .map(([tag, id]) => "('" + id + "','" + tag + "')")
   .join(',')};
 UPDATE hr.runtime SET enabled=true,reviewer='${ids.R}';
 INSERT INTO talent.frozen SELECT id FROM site_data.sites WHERE owner_auth_user_id='${ids.F}';
 INSERT INTO hr.organizations(owner_id,profile,status,valid_until)
 SELECT uid,jsonb_build_object('zh','合成企业 '||tag,'en','Demo '||tag,'size','20','city','上海','industry','Design','about','Sample','website','','responsibility','HR'),
 CASE WHEN tag='G' THEN 'VERIFIED' ELSE 'DRAFT' END,CASE WHEN tag='G' THEN clock_timestamp()+interval '1 day' END FROM hr.people WHERE tag IN ('G','H');
 INSERT INTO hr.members SELECT o.id,p.uid,'HR' FROM hr.organizations o JOIN hr.people a ON o.owner_id=a.uid
 JOIN hr.people p ON (a.tag='G' AND p.tag IN ('D','F')) OR (a.tag='H' AND p.tag='E');
 COMMIT;`);
}
export const enterpriseApp = (port, count) =>
  app(port, count, { prepare, dispatch });
