import {exact} from '../../../lib/business/protocol.mjs';
import {scopedQuery} from '../pair/visitor.mjs';
import {label,requireScope as check} from '../pair/window.mjs';
import {selectImage} from './storage.mjs';

const projection=`SELECT CASE WHEN current_database()='postgres'
 AND session_user='ecv_owner_projection_login' AND current_user=session_user
 AND current_setting('transaction_read_only')='on'
 THEN site_api.read_owner_public_release($1::text) END AS release`;

// Trusted receivers for the existing J6 projection and file bindings. The
// Worker still owns content negotiation, parsing and the no-store response.
export function visitors(scope,{queryReadOnly,readCheckpoint,readPinned}){
  const read=scopedQuery(scope,queryReadOnly,readCheckpoint);
  async function current(body,signal){
    const {hostname}=exact(body,['hostname']);
    signal.throwIfAborted();
    const [row]=await read(projection,[hostname],signal);
    return exact(row.release,['origin','siteId','snapshotId','publicationRevision','snapshot','references']);
  }
  async function bytes(input,signal){
    const req=exact(structuredClone(input),['hostname','siteId','assetId','version','snapshotId','publicationRevision','referenceId']);
    const body={hostname:req.hostname};
    const selected=selectImage(await current(body,signal),req);
    const raw=await readPinned(selected,signal);
    check(raw instanceof Uint8Array&&raw.length===selected.size);
    const image=new Uint8Array(raw);
    check(label(image)===selected.sha256);
    const after=selectImage(await current(body,signal),req);
    check(after.sha256===selected.sha256&&after.size===selected.size&&after.objectKey===selected.objectKey);
    return image;
  }
  return Object.freeze({current,bytes});
}
