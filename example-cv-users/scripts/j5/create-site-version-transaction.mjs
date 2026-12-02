import {isDeepStrictEqual} from 'node:util';
import {deny,exact,uuid} from '../../lib/business/protocol.mjs';
import {
  areJ5VersionsReadable,captureJ5SiteVersion,j5DraftBasis,normalizeJ5VersionName,
} from './site-version-contract.mjs';
import {runJ5VersionCommand} from './version-transaction.mjs';

async function stageVersion(tx,{uid,siteId},{requestId,name,expected},digest){
  // The adapter assembles every component from the same locked datastore view.
  const snapshot=await tx.lockedDraftSnapshot();
  if(snapshot?.saved?.siteId!==siteId)deny('DRAFT_UNAVAILABLE',503);
  const id=crypto.randomUUID();
  const version=captureJ5SiteVersion({...snapshot,id,name});
  const basis=j5DraftBasis(version);
  if(!isDeepStrictEqual(basis,expected))deny('J5_VERSION_STALE_DRAFT',409);
  if(!await areJ5VersionsReadable(version.files.references,ref=>tx.isVersionReadable(ref))){
    deny('J5_FILE_VERSION_UNAVAILABLE',409);
  }

  const receipt={siteId,requestId,digest,versionId:id,basis};
  const audit={action:'create-site-version',actorId:uid,siteId,requestId,versionId:id,basis};
  // The version is insert-only. The adapter stores source version references,
  // the audit, and the receipt together and keeps the draft and publication intact.
  await tx.insertVersion({version,receipt,audit});
  return receipt;
}

function executeCreate(repo,scope,input,readOnly){
  const {requestId,name,expected}=exact(input,['requestId','name','expected']);
  const command={requestId,name:normalizeJ5VersionName(name),expected};
  return runJ5VersionCommand(repo,scope,'j5-create-site-version-v1',command,readOnly,
    receipt=>uuid(receipt.versionId),stageVersion);
}

export async function createJ5SiteVersion(repo,scope,input){
  return executeCreate(repo,scope,input,false);
}

export async function reconcileJ5SiteVersion(repo,scope,input){
  const receipt=await executeCreate(repo,scope,input,true);
  return receipt?{state:'confirmed',receipt}:{state:'unknown'};
}
