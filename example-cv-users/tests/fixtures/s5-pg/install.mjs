import {readFileSync} from 'node:fs';
import {uuid} from '../../../lib/business/protocol.mjs';

const root=new URL('../../../supabase/candidates/',import.meta.url);
const sql=path=>readFileSync(new URL(path,root),'utf8');
export async function install(db,ids){
  if(ids.length!==2||ids[0]===ids[1]||!ids.every(uuid))throw Error('Expected two synthetic identities');
  const setup="SET ecv.s5_target='local-text-only'; SET ecv.j5_target='j5-closed-local-candidate'; SET ecv.j6_target='j6-closed-local-candidate';\n";
  for(const file of [new URL('foundation.sql',import.meta.url),'j5/20261202071330_j5_closed_draft_metadata.sql',
    'j5/02-closed-appearance-service.sql','j6/01-closed-public-release.sql',new URL('draft.sql',import.meta.url),
    's5/01-text-release.sql']){
    await db.sql(setup+sql(file));
  }
  // Only empty private test sites are provisioned. All text, settings,
  // addresses, pointers, reviews and receipts come from authenticated writes.
  await db.sql(`BEGIN;
    INSERT INTO site_data.sites(owner_auth_user_id) VALUES ('${ids[0]}'),('${ids[1]}');
    INSERT INTO site_data.site_publications(site_id) SELECT id FROM site_data.sites;
    UPDATE site_private.business_runtime SET enabled=true;
    UPDATE site_private.resume_text_runtime SET enabled=true;
    UPDATE site_private.text_publication_runtime SET write_enabled=true;
    COMMIT;`);
}
export async function openPublication(db){
  await db.sql(`BEGIN;
    UPDATE site_private.s411_publication_runtime SET enabled=true;
    UPDATE site_private.text_publication_runtime SET public_read_enabled=true;
    UPDATE site_private.j6_runtime SET owner_enabled=true,read_enabled=true,closes_at=clock_timestamp()+interval '1 hour';
    COMMIT;`);
}
