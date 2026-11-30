import {sampleFileReferences} from '../history/sample-media';
import type {ShareAsset} from './contract';

export const sampleShareAssets:ShareAsset[]=sampleFileReferences(0).filter(file=>file.slot==='pdf-zh'||file.slot==='pdf-en').map(file=>({
  id:file.version,version:file.version,name:file.name,language:file.slot==='pdf-zh'?'zh':'en',
}));
