import assert from 'node:assert/strict';
import {join} from 'node:path';
import {createStandaloneAssetAdapter} from '../../lib/assets/standalone-adapter.node.mjs';
import {openS49DatabaseTransport} from './local-database.node.mjs';
import {j5NativeTarget} from '../j5/native-target.mjs';

const rootFor=run=>'/private/tmp/ecv-'+run+'/pg';
const allowedRpc=new Set([
  's49_file_authority','s49_file_operation','s49_prepare_upload','s49_claim_upload',
  's49_file_catalog','s49_file_ready','s49_file_read_lease','s49_file_reference',
  's49_catalog_context','s49_content_context',
]);

export function bindPrivateFiles({stack,budget,usersWorker,auth,qualification,workerToken,beforeNativeCreate,recordNativeHttp,observeWrite,observeOwnerRpc,observeNativeWitness,batchedReads,j4Run,j5Run,assertListener}){
  const {socketPath,endpoint,sql,output,database,pgSocket,source,label,cleanupTasks}=stack;
  assert.ok(!j4Run||!j5Run,'S49_FILE_TARGET_AMBIGUOUS');
  const dedicatedRun=j4Run??j5Run;
  const j5=j5Run?j5NativeTarget(j5Run):null;
  if(j4Run){
    assert.match(j4Run,/^j4-[a-f0-9]{16}$/);
    assert.equal(rootFor(j4Run),database);
    assert.equal(label,j4Run);
    assert.equal(endpoint,'http://127.0.0.1:19443');
  }
  if(j5){
    assert.equal(database,j5.data);
    assert.equal(socketPath,j5.restSocket);
    assert.equal(output,j5.root);
    assert.equal(label,j5Run);
    assert.equal(endpoint,'http://127.0.0.1:'+j5.storagePort);
  }
  if(dedicatedRun)assert.equal(typeof assertListener,'function');
  const filename=sql("SELECT pg_current_logfile('jsonlog');");
  assert.match(filename,/^log\/postgresql-[0-9_-]+[.]json$/);
  const db=openS49DatabaseTransport({socketDirectory:pgSocket,port:j5?.postgresSocketPort??(j4Run?55474:5432),storageSource:source,share:stack.mode==='share',j4Run,j5Run,
    admitMutation:()=>budget.take('fileVerifierMutation'),
    admitObservation:()=>budget.take('independentSqlObservations')});
  cleanupTasks.push(()=>db.close());
  const worker={...qualification.worker,withCredential:callback=>callback(workerToken)};
  const handler=createStandaloneAssetAdapter({
    socketPath,storageOrigin:endpoint,publishableKey:auth.publishableKey,storageLog:join(output,'storage.log'),
    postgresLog:join(database,filename),tenant:label,worker,beforeNativeCreate,observeWrite,observeOwnerRpc,observeNativeWitness,batchedReads,
    readOnlyQuery:db.readOnlyQuery,executeVerifier:db.executeVerifier,
    admitPostgrestRequest(name){
      assert.ok(allowedRpc.has(name));
      const categories=name==='s49_file_operation'?['originalKeyReads']:
        name==='s49_prepare_upload'?['workerPermits']:[];
      if(dedicatedRun&&['s49_prepare_upload','s49_claim_upload','s49_file_reference'].includes(name))categories.push('fileRpcMutation');
      budget.http('postgrest',name,...categories);
    },
    async sendStorageRequest(target,options){
      const url=new URL(target);
      assert.equal(url.origin,endpoint);
      assert.equal(options.redirect,'error');
      const create=options.method==='POST';
      assert.ok(create||options.method==='GET');
      assert.match(url.pathname,/^\/object\/(?:authenticated\/)?users-site-assets-private\/[a-f0-9-]+\/[a-f0-9-]+\/[a-f0-9-]+[.](?:png|pdf)$/);
      assert.equal(url.searchParams.has('versionId'),!create);
      const trace=new Headers(options.headers).get('sb-request-id');
      budget.http('storage',create?'create':'versioned_read',create?'storageCreates':'storageOwnerReadsAndVerifierReads');
      assertListener?.();
      const response=await fetch(target,options);
      recordNativeHttp({type:create?'create':'versioned_read',status:response.status,trace});
      return response;
    },
  });
  usersWorker.bindAssets(handler);
}
