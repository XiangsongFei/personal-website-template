// Offline only. No connection or implicit deployment. Do not use this variant on staging.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {renderPhaseOne} from './render-goal-c-phase1.mjs';

const target='makwjnbubmrmopjhzror';
const hash=text=>createHash('sha256').update(text).digest('hex');
const template=new URL('../../supabase/candidates/goal-c-hosted-text/platform-rls-acl.sql',import.meta.url);

export function adminOverlay(sql) {
  const source=readFileSync(template,'utf8');
  if(hash(source)!=='c3f29da7fe12eff7d0f8ee0db2f410d562620515815d8851df9066bc4ea085c6'||
    sql.split(source).length!==2||!sql.includes("project_ref = '"+target+"'")||
    !sql.includes("current_setting('server_version_num') <> '170012'"))
    throw Error('Unexpected admin overlay baseline');

  // The managed event trigger has NULL proacl on this project. PUBLIC EXECUTE
  // is implicit. Do not grant the named privileges seen on a different project.
  const start=source.indexOf('     AND (SELECT array_agg(a.grantee');
  const end=source.indexOf(' THEN RAISE EXCEPTION',start);
  if(start<0||end<start)throw Error('Missing platform ACL guard');
  const guard=`     AND p.proacl IS NULL AND p.prokind='f'
     AND p.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
     AND p.proconfig=ARRAY['search_path=pg_catalog']::text[]
     AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='325ae266d9b166715ef5230ceaf7ff9d523e483cf5610dfb9779ab3f183f4af9'
     AND (SELECT count(*) FROM pg_event_trigger WHERE evtfoid=p.oid)=1)`;
  const updated=source.slice(0,start)+guard+source.slice(end);
  return sql.replace(source,()=>updated);
}

export function renderAdminDatabase({projectRef,serverVersionNum,stagesDirectory}) {
  if(projectRef!==target||serverVersionNum!==170012)throw Error('Unexpected admin database');
  const {files,manifest}=renderPhaseOne({projectRef,stagesDirectory,serverVersionNum,includePlatformAcl:true});
  const name='overlay-01.sql';
  const sql=adminOverlay(files.get(name));
  files.set(name,sql);
  return {files,manifest:{...manifest,platformAclProfile:'admin-default-170012',
    files:{...manifest.files,[name]:hash(sql)}}};
}
