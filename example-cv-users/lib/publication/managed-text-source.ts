import {parseSavedPreview,sameSavedPreview} from '../editor/saved-preview.ts';
import {parseVersionMaterial} from '../editor/site-version-persistence.ts';
import {readSavedPreview,readBatchedSavedPreview} from '../site/saved-preview-server.ts';

// Private preflight only. Never return this material to visitors. The release
// transaction must recheck the basis under the same locks as managed saves.
export async function managedTextSource(siteId:string, readers:Parameters<typeof readSavedPreview>[0]|Parameters<typeof readBatchedSavedPreview>[0], previous?:unknown){
  const read=typeof readers==='function'?await readBatchedSavedPreview(readers):await readSavedPreview(readers);
  if(read.state!=='ready'||read.snapshot.siteId!==siteId)throw Error('S5_SITE_UNAVAILABLE');
  const snapshot=read.snapshot;
  if(previous!==undefined){
    const prior=parseSavedPreview(previous);
    if(!prior||!sameSavedPreview(prior,snapshot))throw Error('S5_REVIEW_CHANGED');
  }
  const {introduction,sections}=snapshot;
  if(!introduction.revision&&introduction.record)throw Error('S5_INVALID_INITIAL_TEXT');
  const result=parseVersionMaterial({
    basis:{siteId,introduction:introduction.revision,sections:Object.fromEntries(sections.map(s=>[s.section,s.revision])),
      appearance:0,files:0,methodPairs:0},
    material:{introduction:{schema_version:1,entries:introduction.record?[introduction.record]:[]},
      sections:Object.fromEntries(sections.map(s=>[s.section,s.revision?s.content:null])),
      appearance:null,files:[],methodPairs:[]}
  },siteId);
  if(!sameSavedPreview(result.text,snapshot))throw Error('S5_TEXT_MISMATCH');
  return result.text;
}
