import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import assert from 'node:assert/strict';
import {jsonSQL} from '../../scripts/s5/postgres-repository.mjs';
export const projection="SET ecv.s5_target='closed-site-projection';\n"+readFileSync('supabase/candidates/s5-general/04-projection.sql','utf8');
export async function isolatedVisibility(f){
 // These grants are intentionally outside the deployment migration. The
 // local-only principals must be from the disposable mTLS harness.
 await f.sql(`BEGIN;
 DO $$ BEGIN
  IF inet_server_addr()<>'127.0.0.1' OR current_setting('listen_addresses')<>'127.0.0.1'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl AND client_dn='/CN=postgres')
    OR to_regclass('cv_product_private.s5_test_sessions') IS NULL OR to_regrole('s5_visitor') IS NULL
   THEN RAISE insufficient_privilege; END IF;
 END $$;
 GRANT INSERT ON cv_product_private.s5_addresses,cv_product_private.s5_events TO ecv_product_writer;
 GRANT UPDATE(publication_revision) ON cv_product_private.s5_addresses TO ecv_product_writer;
 UPDATE cv_product_private.s5_domains SET state='verified' WHERE state='reserved';
 UPDATE cv_product_private.s5_policy SET publish_enabled=true,visitor_enabled=true;
 COMMIT;`);
}
export async function authorizeLocalReader(f){
 await assert.rejects(f.sql("SELECT cv_s5_gate.current_site('paper-river-p7')",'s5_visitor'),{code:'42501'});
 await f.sql(`BEGIN;
 DO $$ BEGIN
  IF inet_server_addr()<>'127.0.0.1' OR current_setting('listen_addresses')<>'127.0.0.1'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl AND client_dn='/CN=postgres')
    OR to_regclass('cv_product_private.s5_test_sessions') IS NULL OR to_regrole('s5_visitor') IS NULL
   THEN RAISE insufficient_privilege; END IF;
 END $$;
 GRANT USAGE ON SCHEMA cv_s5_gate TO s5_visitor;
 GRANT ecv_s5_projection TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
 SET LOCAL ROLE ecv_s5_projection;
 GRANT EXECUTE ON FUNCTION cv_s5_gate.current_site(text) TO s5_visitor;
 RESET ROLE;
 REVOKE ecv_s5_projection FROM postgres GRANTED BY postgres RESTRICT;
 COMMIT;`);
}
export async function visitor(t,f){
 await authorizeLocalReader(f);
 const errors=[];
 const app=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,modules:true,scriptPath:resolve('.runtime/s5-visitor/index.js'),
  compatibilityDate:'2026-08-15',compatibilityFlags:['nodejs_compat'],cf:false,
  bindings:{SITE_VISIBILITY:'confirmed-snapshots-v1'},
  outboundService(){errors.push('network');return new Response(null,{status:503});},
  serviceBindings:{async SITE_READER(req){
    try{
      assert.equal(req.url,'https://reader.internal/current');
      assert.ok(!req.headers.has('authorization')&&!req.headers.has('cookie'));
      const data=await req.json();assert.deepEqual(Object.keys(data),['label']);
      const json=await f.sql(`SELECT cv_s5_gate.current_site(${jsonSQL(data)}->>'label')`,'s5_visitor');
      return Response.json(JSON.parse(json));
    }catch(e){
      if(e.code==='PT404')return new Response(null,{status:404});
      errors.push(e.code??e.name);return new Response(null,{status:503});
    }
  }} }));
 t.after(async()=>{await app.dispose();assert.deepEqual(errors,[]);});
 await app.ready;return app;
}
