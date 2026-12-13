// Creates a private directory of reviewable SQL. Never connects or invokes psql.
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {renderPhaseOne} from '../../scripts/s36-hosted/render-goal-c-phase1.mjs';
import {v5Target} from '../../lib/v5-target.ts';

const sha=value=>createHash('sha256').update(value).digest('hex');
function guard(t,live){
  return `DO $v5_target$
BEGIN
 IF current_database()<>'postgres' OR session_user<>'postgres' OR current_user<>session_user
 OR current_setting('server_version_num')<>'${t.database.serverVersionNum}'
 OR current_setting('cluster_name')<>'${t.cluster}'
 OR inet_client_addr() IS NULL OR NOT EXISTS(SELECT FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
 ${live?`OR clock_timestamp()<to_timestamp(${t.createdAt}/1000.0) OR clock_timestamp()>=to_timestamp(${t.expiresAt}/1000.0)`:''}
 THEN RAISE EXCEPTION 'V5_WRONG_TARGET'; END IF;
END $v5_target$;`;
}

export function renderV5(stagesDirectory){
  const t=v5Target();
  const {files,manifest}=renderPhaseOne({stagesDirectory,projectRef:t.project,
    serverVersionNum:t.database.serverVersionNum,includePlatformAcl:t.platformAcl});
  if(manifest.installOrder.length!==20||manifest.platformAclIncluded!==t.platformAcl)throw Error('V5_BASELINE');
  // The legacy identity-restoration overlay is not a disposable V5 exit path.
  files.delete(manifest.roleAndProofRetirement);
  delete manifest.roleAndProofRetirement;
  for(const part of ['install','enable','disable','observe','monitor','release','retired']){
    const sql=readFileSync(new URL('./sql/'+part+'.sql.in',import.meta.url),'utf8')
      .replaceAll('@cluster@',t.cluster).replaceAll('@project@',t.project)
      .replaceAll('@version@',String(t.database.serverVersionNum)).replaceAll('@deadline@',String(t.expiresAt));
    if(/@[a-z]+@|ecv-b2-local|pg_sleep|b2_abort|ecv_b2_observer/.test(sql))throw Error('V5_BAD_TEMPLATE');
    files.set('v5-'+part+'.sql',sql);
  }
  // Exercise the exact observer query under the operator's existing rights
  // before committing the closed install, then again just before setup opens.
  const observe=files.get('v5-observe.sql');
  const query=observe.match(/^SELECT clock_timestamp\(\) AS observed_at,[^;]+;/m)?.[0];
  if(!query)throw Error('V5_OBSERVER_QUERY');
  const probe=query.slice(0,-1).replace(/:'(actor_id|session_id|site_id|operation_id)'/g,'NULL')+'\nLIMIT 0;';
  if(probe.includes(":'"))throw Error('V5_OBSERVER_PARAMS');
  for(const part of ['install','enable']){
    const name='v5-'+part+'.sql',source=files.get(name);
    if(source.split('@observer_probe@').length!==2)throw Error('V5_OBSERVER_ANCHOR');
    files.set(name,source.replace('@observer_probe@',()=>probe));
  }
  manifest.installOrder.push('v5-install.sql');
  manifest.separateApprovals.setupOpening='v5-enable.sql';
  manifest.readOnly.beforeRelease='v5-monitor.sql';
  manifest.readOnly.setupReceipt='v5-observe.sql';
  manifest.readOnly.afterClosure='v5-retired.sql';
  manifest.shutdownOrder=['v5-disable.sql','phase1-stop.sql','v5-release.sql','v5-retired.sql'];
  manifest.expiresAt=t.expiresAt;
  manifest.cluster=t.cluster;
  for(const [name,sql] of files){
    const live=manifest.installOrder.includes(name)||['phase1-watermark-activation.sql','phase1-open.sql','v5-enable.sql'].includes(name);
    if(/@[a-z_]+@/.test(sql))throw Error('V5_UNRESOLVED_TEMPLATE');
    if(!/^BEGIN( READ ONLY)?;$/m.test(sql))throw Error('V5_TRANSACTION_REQUIRED');
    let checked=sql.replace(/^BEGIN( READ ONLY)?;$/m,begin=>begin+'\n'+guard(t,live));
    if(name==='phase1-open.sql'){
      const anchor='DO $open$';
      if(checked.split(anchor).length!==2)throw Error('V5_PHASE1_OPEN');
      checked=checked.replace(anchor,()=>`DO $pilot$
BEGIN
 IF (SELECT count(*) FROM goal_c_r3_private.pilot)<>2
 OR EXISTS(SELECT FROM goal_c_r3_private.pilot WHERE activity_enabled OR approved_until>to_timestamp(${t.expiresAt}/1000.0))
 OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('goal_c_r3_probe_api','goal_c_r3_probe_verifier','goal_c_r3_probe_registrar')
    AND (rolvaliduntil IS NULL OR rolvaliduntil>to_timestamp(${t.expiresAt}/1000.0)))
 OR NOT EXISTS(SELECT FROM site_private.staging_setup_runtime WHERE singleton AND NOT enabled)
 THEN RAISE EXCEPTION 'V5_PILOT_DENIED'; END IF;
END $pilot$;
`+anchor);
    }
    files.set(name,checked);
  }
  manifest.files=Object.fromEntries([...files].map(([name,sql])=>[name,sha(sql)]));
  return {files,manifest};
}

if(import.meta.main){
  const [stages,out,...extra]=process.argv.slice(2);
  if(!stages||!out||extra.length)throw Error('Expected sealed stages and a new private output path');
  const {files,manifest}=renderV5(stages);
  mkdirSync(out,{mode:0o700});
  for(const [name,sql] of files)writeFileSync(join(out,name),sql,{mode:0o600,flag:'wx'});
  writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{mode:0o600,flag:'wx'});
}
