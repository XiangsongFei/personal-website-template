// Offline assembly. Pin reviewed sources before selecting the reusable schema,
// SQL services and signature verifier. No accounts or credentials are embedded.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const read=name=>readFileSync(new URL('../../supabase/candidates/'+name+'.sql',import.meta.url),'utf8');
const part=name=>read('s5-production/'+name);
const sha=value=>createHash('sha256').update(value).digest('hex');
function segment(sql,a,b){
  const from=sql.indexOf(a),to=sql.indexOf(b,from+a.length);
  if(from<0||to<=from)throw Error('Source boundary changed');
  return sql.slice(from,to);
}
export function productionInstall({actorHash,dispatchHash}){
  for(const pin of [actorHash,dispatchHash])if(!/^[a-f0-9]{64}$/.test(pin))throw Error('Invalid function pin');
  const release=read('s5-managed/01-managed-release'),gate=read('s5-managed/02-managed-gate');
  if(sha(release)!=='75d835006a8e521cf64205073c8fec2fcf12c6e2b1618c99babdde76b13262f8'||
     sha(gate)!=='5919a7f59ebccef991b6d3486d4f64ecee13301c0abd1dd9b98f3424aef3be99')throw Error('Re-review managed sources');
  const guard=part('03-install-guard').replace('BEGIN;',`BEGIN;
SET LOCAL ecv.s5_target='owner-private-closed-v1';
SET LOCAL ecv.s5_actor_sha256='${actorHash}';
SET LOCAL ecv.s5_dispatch_sha256='${dispatchHash}';`);
  const admission=segment(part('02-private-admission'),'CREATE TABLE cv_product_private.s5_private_admission','COMMIT;');
  const tables=segment(release,'CREATE TABLE cv_product_private.s5_appearances','GRANT SELECT ON cv_product_private.s5_runtime')
    .replace("'s5_runtime',",'').replace("   IF tab='s5_runtime' THEN CONTINUE; END IF;",'');
  // The transition code remains reviewable. P6 permits no commit, even via
  // direct RPC. The writer also lacks database DML grants on both public tables.
  const services=segment(release,'CREATE FUNCTION cv_product_api.s5_appearance','COMMIT;')
    .replaceAll('.sites.example.test','.sites.example-cv.com')
    .replace('FROM ecv_product_writer,ecv_s5_public_reader;', 'FROM ecv_product_writer;')
    .replace("IF view_key='source' THEN",`IF view_key IS NULL OR view_key NOT IN ('source','details','status','review','receipt')
 THEN RAISE insufficient_privilege; END IF;
 IF view_key='source' THEN`)
    .replace("desired:=command->>'slug';",`desired:=command->>'slug';
  IF desired COLLATE "C" IS DISTINCT FROM 'xiangsongfei' THEN RAISE insufficient_privilege; END IF;`);
  const verifier=segment(gate,'CREATE SCHEMA cv_s5_gate;', 'CREATE FUNCTION public.ecv_s5_public_v1')
    .replace("caller NOT IN ('authenticated','anon')","caller<>'authenticated'")
    .replace(/ IF caller='anon' THEN[\s\S]*? ELSE\n   claims:=/," IF caller='authenticated' THEN\n   claims:=")
    .replace(/ IF caller='anon' THEN\n   RETURN cv_product_api\.s5_public[^;]*;\n END IF;/,'')
    .replaceAll('TO authenticated,anon;', 'TO authenticated;')
    .replace('public.ecv_s5_text_v1','public.ecv_s5_owner_v1');
  const sql=[guard,admission,tables,
    'REVOKE INSERT ON cv_product_private.s5_addresses,cv_product_private.s5_events FROM ecv_product_writer;',
    'REVOKE UPDATE(publication_revision) ON cv_product_private.s5_addresses FROM ecv_product_writer;',
    part('04-owner-lock'),services,verifier,
    'REVOKE ALL ON FUNCTION public.ecv_s5_owner_v1(text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;',
    'GRANT EXECUTE ON FUNCTION public.ecv_s5_owner_v1(text,text) TO authenticated;',
    part('05-seal')].join('\n');
  if(/s5_runtime|ecv_s5_public|s5_public\(|isolated-users|sites\.example\.test|s5_test_sessions|TO authenticated,anon/.test(sql)||
    !sql.includes("view_key NOT IN ('source','details'")||!sql.includes("caller<>'authenticated'")||
    sql.match(/^BEGIN;/gm)?.length!==1||sql.match(/^COMMIT;/gm)?.length!==1)throw Error('Unexpected production packet');
  return sql;
}
