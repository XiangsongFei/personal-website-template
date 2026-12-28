import {withActivitySave} from './activity.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {jsonSQL} from '../../../scripts/s5/postgres-repository.mjs';

const local=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const candidate=file=>local('../../../supabase/candidates/'+file);

// Load application definitions with test-only activity provenance in an empty,
// socket-only test predecessor. The production installation is never run.
export async function prepareManagedFixture(db,secret){
  const guard="SET ecv.s5_target='local-text-only';\n";
  for(const file of ['00-local-fixture.sql','00-local-gate.sql'])await db.sql(guard+local(file));
  const source=candidate('admin-session/text.sql');
  const begin=source.indexOf('CREATE FUNCTION cv_product_api.prepare_private_workspace()');
  const end=source.indexOf('RESET ROLE;',begin);
  assert.ok(begin>0&&end>begin);
  const definitions=withActivitySave(source.slice(begin,end));
  assert.equal(definitions.match(/CREATE FUNCTION /g).length,12);
  await db.sql(`BEGIN;
    DO $$ BEGIN
      IF current_database()<>'ecv_s49_r02' OR current_setting('listen_addresses')<>''
         OR inet_server_addr() IS NOT NULL OR to_regclass('cv_product_private.s5_test_sessions') IS NULL
      THEN RAISE insufficient_privilege; END IF;
    END $$;
    GRANT CREATE ON SCHEMA cv_product_private,cv_product_api TO ecv_product_writer;
    SET LOCAL ROLE ecv_product_writer;
    ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
    ${definitions}
    RESET ROLE;
    REVOKE CREATE ON SCHEMA cv_product_private,cv_product_api FROM ecv_product_writer;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA cv_product_api TO s5_gateway;
    ${secret===undefined?'':"INSERT INTO cv_product_gate.signing_key VALUES(true,"+jsonSQL(secret)+"#>>'{}');"}
    COMMIT;`);
}
export async function installManaged(db){
  for(const file of ['01-managed-release.sql','02-managed-gate.sql']){
    await db.sql("SET ecv.s5_target='local-text-only';\n"+candidate('s5-managed/'+file));
  }
}
export const activateManaged=db=>db.sql("SET ecv.s5_target='local-text-only';\n"+local('02-local-open.sql'));
