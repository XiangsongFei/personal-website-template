"""J5 ordinary retention regression against a fresh, network-disabled synthetic PostgreSQL 17.12."""
import argparse
import ast
from pathlib import Path
import os
import subprocess
import tempfile
import time
import uuid

APP=Path(__file__).resolve().parents[3]
BASE='sha256:2c8b5bd9fc09bfde001dd6a6f7cd19294a20be098d555b64c945a1de8a233a49'
NAME='ecv-j5-retention-fixture-'+uuid.uuid4().hex[:10]
for key in ('DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'):
    os.environ.pop(key,None)
DOCKER=['docker','--context','desktop-linux']


def docker(*args, data=None, check=True):
    return subprocess.run(DOCKER+list(args), input=data, text=True, capture_output=True, check=check)


def sql(*options, data=None, tls=True):
    args=['exec','-i']
    if tls:
        args+=['-e','PGSSLMODE=verify-full','-e','PGSSLROOTCERT=/tmp/ecv-cert.pem']
    args += [NAME,'psql','-X','-qAt','-v','ON_ERROR_STOP=1']
    args += ['-U','postgres','-h','localhost'] if tls else ['-U','ecv_test_boot']
    r=docker(*args,'-d','postgres',*options,data=data,check=False)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


def main(fixture_root):
    prior=fixture_root/'v58-production-integration'
    bootstrap=fixture_root/'v58-recovery-execution'/'synthetic-v58-proof.py'
    endpoint=docker('context','inspect','--format','{{.Endpoints.docker.Host}}').stdout.strip()
    assert endpoint=='unix://'+str(Path.home()/'.docker/run/docker.sock')
    docker('image','inspect',BASE)
    before=docker('inspect',NAME,check=False)
    assert before.returncode!=0
    docker('run','--pull=never','--network=none','--log-driver=none','--rm','-d','--name',NAME,
           '--tmpfs','/var/lib/postgresql/data:rw,size=1024m,mode=0700',
           '-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_DB=postgres','-e','POSTGRES_USER=ecv_test_boot',
           BASE,'-c','listen_addresses=127.0.0.1','-c','log_statement=none','-c','log_min_error_statement=panic')
    try:
        import json
        info=json.loads(docker('inspect',NAME).stdout)[0]
        assert info['HostConfig']['NetworkMode']=='none' and not info['HostConfig']['PortBindings']
        assert not info['HostConfig']['Binds'] and all(m['Type']=='tmpfs' for m in info['Mounts'])
        for _ in range(50):
            ping=docker('exec',NAME,'pg_isready','-h','127.0.0.1','-U','ecv_test_boot','-d','postgres',check=False)
            if ping.returncode==0:
                break
            time.sleep(.25)
        else:
            raise RuntimeError('fixture did not start')
        with tempfile.TemporaryDirectory() as tmp:
            key=Path(tmp)/'key.pem'
            cert=Path(tmp)/'cert.pem'
            subprocess.run(['/usr/bin/openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1',
                            '-subj','/CN=localhost','-keyout',str(key),'-out',str(cert)],
                           stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True)
            docker('cp',str(cert),NAME+':/tmp/ecv-cert.pem')
            docker('cp',str(key),NAME+':/tmp/ecv-key.pem')
        docker('exec','-u','root',NAME,'sh','-c',
               'chown postgres:postgres /tmp/ecv-key.pem /tmp/ecv-cert.pem && chmod 600 /tmp/ecv-key.pem')
        src=ast.parse(bootstrap.read_text())
        boot=next(ast.literal_eval(n.value) for n in src.body if isinstance(n,ast.Assign) and n.targets[0].id=='BOOT')
        sql(data=boot,tls=False)
        for _ in range(35):
            try:
                if sql('-c','SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()')=='t': break
            except RuntimeError:
                time.sleep(.2)
        else:
            raise RuntimeError('fixture TLS did not start')
        for part in ('authority','text','managed','history-predecessor','restore-activity','ai','activate'):
            sql(data=(prior/f'fixture-{part}.sql').read_text())
        docker('cp',str(APP/'supabase/candidates/v58-owner-files')+'/.',NAME+':/tmp/file-base')
        for stage in ('00-preflight','01-install.closed','02-readback.closed'):
            out=sql('-f','/tmp/file-base/'+stage+'.psql')
        assert 'V58_FILE_INCREMENT_CLOSED' in out
        src=(prior/'isolated-pg-regression.py').read_text()
        prefix=src[:src.index('a, b = seed(), seed()')]
        h={}
        exec(compile(prefix.replace('ecv-v58-png-pdf-20261220',NAME),'synthetic-v58-helpers','exec'),h)
        scenarios(h)
    finally:
        docker('stop','-t','4',NAME,check=False)
        removal_deadline=time.monotonic()+5
        while docker('ps','-aq','--filter','name=^/'+NAME+'$').stdout.strip():
            if time.monotonic()>=removal_deadline:
                raise RuntimeError('fixture removal not confirmed')
            time.sleep(.1)
        print('CLEAN isolated container removed',flush=True)


def scenarios(h):
    call,action,uid,local,js,digest=(h[name] for name in ('call','action','uid','local','js','digest'))
    a,b=h['seed'](),h['seed']()
    site=call(a,'prepare_private_workspace',{})['siteId']
    assert site!=call(b,'prepare_private_workspace',{})['siteId']
    project=uid()
    project_slot='project:'+project

    def projects(basis,items):
        payload={'siteId':site,'section':'projects','requestId':uid(),'expectedRevision':basis,
                 'content':{'entries':items}}
        reply=call(a,'save_resume_text',{'input':payload,'canonical':js(payload)})
        assert reply['state']=='saved',reply

    def upload(kind,label):
        request=uid()
        file_digest=digest(label)
        claim=action(a,'owner_upload_admission','prepare',{
            'requestId':request,'kind':kind,'name':label+'.png','size':len(label),'digest':file_digest,
            'fingerprint':digest(request)})['claim']
        pinned={'assetId':claim['id'],'objectVersion':claim['objectVersion'],'sha256':file_digest,'nativeVersion':uid()}
        identity={**pinned,'kind':kind,'uid':a['sub'],'sid':a['session_id'],
            'siteId':site,'requestId':request,'size':len(label)}
        reservation={k:v for k,v in identity.items() if k!='nativeVersion'}
        assert call(a,'owner_internal_r2_receipt',{'action':'reserve',**reservation})['state']=='pending'
        seal={'action':'seal',**identity}
        ready=call(a,'owner_internal_r2_receipt',seal)
        assert ready['state']=='ready' and call(a,'owner_internal_r2_receipt',seal)==ready
        return pinned

    def ordinary(asset):
        return {k:asset[k] for k in ('assetId','sha256')}

    def set_slot(slot, asset, basis, error=None):
        return action(a,'owner_file_reference','reference',{
            'requestId':uid(),'expectedRevision':basis,'slot':slot,
            'assetId':asset['assetId'] if asset else None},error)

    def lookup(asset, session=a, error=None):
        return call(session,'owner_fixed_asset',ordinary(asset),error)

    def catalog():
        return call(a,'owner_file_catalog',{})

    # All legacy rows and their complete pins are made by the existing signed runtime.
    # None of the following rows come from production.
    local('UPDATE cv_v41_files.runtime SET enabled=true WHERE singleton;')
    projects(0,[{'id':project}])
    old_photo=upload('image','archived-project-image')
    old_avatar=upload('avatar','legacy-unproven-avatar')
    approved_avatar=upload('avatar','legacy-reviewed-avatar')
    assert set_slot(project_slot,old_photo,0)['revision']==1
    assert set_slot('avatar',old_avatar,1)['revision']==2
    local('UPDATE cv_v41_files.runtime SET enabled=false WHERE singleton;')
    docker('cp',str(APP/'supabase/candidates/j5-managed-history')+'/.',NAME+':/tmp/bridge')
    sql('-c',"SET ecv.j5_bridge_fixture='on'",'-f','/tmp/bridge/install.fixture.psql',tls=False)
    assert local('SELECT enabled,history_enabled FROM cv_v41_files.runtime')==['f|f']
    assert local('SELECT count(*) FROM cv_v41_files.assets WHERE ordinary_source IS NOT NULL')==['0']
    # Emulate an independently approved, exact manifest item while both gates are closed.
    # Rehearsal evidence only. No blanket legacy grants.
    a_id=approved_avatar['assetId']
    evidence=digest('synthetic independently reviewed ordinary-retention receipt')
    claim=local(f"""UPDATE cv_v41_files.assets SET ordinary_source='reviewed-legacy',
      ordinary_native_version=native_version,ordinary_object_version=object_version,
      ordinary_evidence_sha256='{evidence}'
      WHERE (owner_id,site_id,id,native_version,object_version,digest)=(
        '{a['sub']}','{site}','{a_id}','{approved_avatar['nativeVersion']}',
        '{approved_avatar['objectVersion']}','{approved_avatar['sha256']}')
      AND ordinary_source IS NULL AND r2_claimed AND ready_at IS NOT NULL
      AND EXISTS(SELECT FROM cv_v41_files.runtime WHERE singleton AND NOT enabled AND NOT history_enabled)
      RETURNING id""")
    assert claim==[a_id]
    assert local("""SELECT NOT has_column_privilege('authenticated','cv_v41_files.assets','ordinary_source','INSERT')
       AND NOT has_column_privilege('ecv_product_writer','cv_v41_files.assets','ordinary_native_version','INSERT')
       AND NOT has_column_privilege('ecv_product_r2_receipt','cv_v41_files.assets','ordinary_native_version','UPDATE')""")==['t']
    local('UPDATE cv_v41_files.runtime SET enabled=true WHERE singleton;')

    # A. Removing a slot is not deleting or revoking an independently authorized file.
    assert set_slot('avatar',approved_avatar,2)['revision']==3
    assert set_slot('avatar',None,3)['revision']==4
    assert lookup(approved_avatar)['assetId']==a_id
    assert a_id in {entry['id'] for entry in catalog()['files']}
    assert set_slot('avatar',approved_avatar,4)['revision']==5
    print('PASS A unlinked retained library object stays readable and can be reused',flush=True)

    # B. Replacement preserves each file's own grant, whether granted or unproven.
    fresh=upload('avatar','new-owner-upload')
    assert set_slot('avatar',fresh,5)['revision']==6
    assert lookup(fresh)['nativeVersion']==fresh['nativeVersion']
    assert lookup(approved_avatar)['nativeVersion']==approved_avatar['nativeVersion']
    lookup(old_avatar,error='PT404')
    set_slot('avatar',old_avatar,6,'PT404')
    call(a,'owner_fixed_asset',{**old_avatar,'nativeVersion':fresh['nativeVersion']},'PT404')
    assert local(f"""SELECT ordinary_source,ordinary_native_version= native_version,
      ordinary_object_version=object_version FROM cv_v41_files.assets WHERE id='{fresh['assetId']}'""")==['owner-upload|t|t']
    assert catalog()['references']['avatar']==fresh['assetId']
    unattached=upload('avatar','version-bound-library')
    assert lookup(unattached)['nativeVersion']==unattached['nativeVersion']
    # A fixture-only operator change simulates a different physical file version.
    # It must not carry the already-granted ordinary pin into that version.
    local("UPDATE cv_v41_files.assets SET native_version='"+uid()+"' WHERE id='"+unattached['assetId']+"';")
    lookup(unattached,error='PT404')
    assert unattached['assetId'] not in {entry['id'] for entry in catalog()['files']}
    print('PASS B replacement preserves each grant; legacy and different physical versions stay denied',flush=True)

    # C. Restore a project ID referenced by a historical-only image in the last slot snapshot.
    assert project_slot not in catalog()['references']
    projects(1,[])
    restored=call(a,'private_text_history',{'target':site,'section':'projects','operation':'restore',
      'source_revision':1,'basis':2,'request_id':uid()})
    assert restored['state']=='restored' and restored['revision']==3
    listing=catalog()
    assert project in listing['projectIds'] and project_slot not in listing['references']
    assert old_photo['assetId'] not in {entry['id'] for entry in listing['files']}
    lookup(old_photo,error='PT404')
    set_slot(project_slot,old_photo,6,'PT404')
    action(a,'owner_file_reference','history',{'revision':1},'PT404')
    call(a,'owner_fixed_asset',old_photo,'PT404')
    local('UPDATE cv_v41_files.runtime SET history_enabled=true WHERE singleton;')
    historical=action(a,'owner_file_reference','history',{'revision':1})
    assert historical['files'][0]['assetId']==old_photo['assetId']
    assert call(a,'owner_fixed_asset',old_photo)['nativeVersion']==old_photo['nativeVersion']
    call(b,'owner_fixed_asset',old_photo,'PT404')
    lookup(approved_avatar,b,'PT404')
    lookup(old_photo,error='PT404')
    local("DELETE FROM auth.sessions WHERE id='"+a['session_id']+"';")
    call(a,'owner_fixed_asset',old_photo,'42501')
    lookup(approved_avatar,error='42501')
    local('UPDATE cv_v41_files.runtime SET enabled=false,history_enabled=false WHERE singleton;')
    call(b,'owner_file_catalog',{},'PT503')
    print('PASS C real project restore does not republish history-only material; both gates, Owner and session enforced',flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fixture-root',type=Path,required=True,
        help='Directory containing the approved synthetic V58 integration and recovery fixture folders')
    args=parser.parse_args()
    if not args.fixture_root.is_dir():
        parser.error('--fixture-root must be an existing directory')
    main(args.fixture_root.resolve())
