import {deny} from '../business/protocol.mjs';
import {parseSavedPreview,sameSavedPreview} from '../editor/saved-preview.ts';

type Readers = {
  readIntroduction: () => Promise<unknown>;
  readSections: () => Promise<{siteId:string;sections:unknown[]}|null>;
};

export async function readSavedPreview({readIntroduction,readSections}:Readers){
  async function collect(){
    const introduction=await readIntroduction();
    const site=await readSections();
    if(!site&&(introduction as {state?:unknown}|null)?.state==='no-site')return null;
    if(!site)return deny('PREVIEW_INCOMPLETE',503) as never;
    const snapshot=parseSavedPreview({...site,introduction});
    if(!snapshot)return deny('PREVIEW_INCOMPLETE',503) as never;
    return snapshot;
  }
  // Independent, monotonically versioned reads. A changed or incomplete second
  // collection cannot be described as a coherent private preview.
  const first=await collect();
  const second=await collect();
  if(!first&&!second)return {state:'no-site'} as const;
  if(!first||!second||!sameSavedPreview(first,second))return deny('PREVIEW_CHANGED',409) as never;
  return {state:'ready',snapshot:second} as const;
}
