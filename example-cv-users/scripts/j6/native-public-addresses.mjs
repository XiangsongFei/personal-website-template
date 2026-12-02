import assert from 'node:assert/strict';
import {lstatSync,realpathSync} from 'node:fs';
import {uuid} from '../../lib/business/protocol.mjs';
import {literal} from '../j1-a/sql.mjs';
import {openPublicationIngress} from '../s411/public-ingress.mjs';
import {j6aNativeTarget} from './native-target.mjs';

const hostnamePattern=/^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example\.test$/;

// Verify the two public addresses through an independent connection before
// admitting either host at the TLS or Worker boundary.
export async function openJ6NativePublicIngress({run,identity,owners,observe,root,dispatch,take,record}){
  const target=j6aNativeTarget(run);
  assert.match(identity,/^[a-f0-9]{64}$/,'J6_PUBLIC_ADDRESS_CATALOG');
  assert.equal(root,target.root,'J6_PUBLIC_ADDRESS_ROOT');
  const workspace=lstatSync(root);
  assert.ok(realpathSync(root)===root&&workspace.isDirectory()&&workspace.uid===process.getuid()&&(workspace.mode&0o777)===0o700,
    'J6_PUBLIC_ADDRESS_PRIVATE_ROOT');
  assert.equal(owners.length,2,'J6_PUBLIC_ADDRESS_OWNERS');
  assert.ok(owners.every(({siteId,uid,hostname})=>uuid(siteId)&&uuid(uid)&&hostnamePattern.test(hostname)),
    'J6_PUBLIC_ADDRESS_SCOPE');
  for(const field of ['siteId','uid','hostname'])assert.equal(new Set(owners.map(owner=>owner[field])).size,2,'J6_PUBLIC_ADDRESS_ALIAS');
  const expected=owners.map(({siteId,uid,hostname})=>'('+[literal(siteId)+'::uuid',literal(uid)+'::uuid',literal(hostname)].join(',')+')').join(',');
  const observed=JSON.parse(await observe(`BEGIN READ ONLY;
    SET LOCAL search_path=pg_catalog;
    WITH expected(site_id,uid,hostname) AS (VALUES ${expected})
    SELECT json_build_object(
      'pinned',session_user='supabase_admin' AND current_user=session_user
        AND current_database()='ecv_s49_r02' AND inet_server_addr() IS NULL AND current_setting('listen_addresses')=''
        AND current_setting('j1a.run',true)=${literal(run)}
        AND current_setting('port')=${literal(String(target.postgresSocketPort))}
        AND current_setting('server_version_num')='170012'
        AND current_setting('data_directory')=${literal(root+'/pg')}
        AND current_setting('unix_socket_directories')=${literal(root+'/pgsock')}
        AND (SELECT encode(sha256(convert_to(system_identifier::text||'/'||
          (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex')
          FROM pg_control_system())=${literal(identity)},
      'addresses',(SELECT coalesce(json_agg(json_build_object('siteId',s.id,'uid',m.auth_user_id,
        'hostname',d.hostname_normalized) ORDER BY d.hostname_normalized),'[]') FROM expected e
        JOIN site_data.sites s ON (s.id,s.owner_auth_user_id)=(e.site_id,e.uid)
        JOIN site_data.site_members m ON (m.site_id,m.auth_user_id)=(e.site_id,e.uid)
        JOIN site_data.site_domains d ON (d.site_id,d.hostname_normalized)=(e.site_id,e.hostname)
        WHERE s.status='active' AND s.deleted_at IS NULL AND m.role='owner' AND m.state='active'
          AND d.kind='test' AND d.is_primary AND d.state='active'
          AND d.verified_at IS NOT NULL AND d.verified_at<=clock_timestamp()));
    ROLLBACK;`));
  const addressOrder=(a,b)=>a.hostname<b.hostname?-1:a.hostname>b.hostname?1:0;
  assert.deepEqual(observed,{pinned:true,addresses:owners.map(({siteId,uid,hostname})=>({siteId,uid,hostname})).sort(addressOrder)},
    'J6_PUBLIC_ADDRESS_NOT_VERIFIED');
  const hosts=observed.addresses.map(row=>row.hostname);
  return openPublicationIngress({root,hosts,dispatch,take,record});
}
