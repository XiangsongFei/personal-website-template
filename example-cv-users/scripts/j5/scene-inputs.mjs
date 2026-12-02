import {PDFDocument} from 'pdf-lib';
import {fixturePng} from '../../tests/fixtures/private-assets.mjs';
import {sha256} from '../j1-a/inputs.mjs';
import {j5SceneId,j5SourceInputs} from './native-target.mjs';

async function pdf(title){
  const document=await PDFDocument.create({updateMetadata:false});
  document.addPage();
  document.setTitle(title);
  const date=new Date('2026-01-01T00:00:00Z');
  document.setCreationDate(date);
  document.setModificationDate(date);
  return document.save({useObjectStreams:false});
}

export async function j5SceneFiles(){
  return [
    {kind:'avatar',name:'avatar.png',bytes:fixturePng},
    {kind:'image',name:'project.png',bytes:fixturePng},
    {kind:'pdf-zh',name:'resume-zh.pdf',bytes:await pdf('J5 中文履历')},
    {kind:'pdf-en',name:'resume-en.pdf',bytes:await pdf('J5 English CV')},
  ];
}

export async function j5SceneInputs(run){
  return {
    ...j5SourceInputs(run),
    syntheticFiles:(await j5SceneFiles()).map(({kind,name,bytes})=>({kind,name,size:bytes.length,sha256:sha256(bytes),
      uploadRequest:j5SceneId(run,'file/upload/'+kind)})),
    missedReplyRequest:j5SceneId(run,'workspace/version-lost-reply'),
    originalKeyDerivation:'SHA-256 of run / fixed operation label. Browser-generated original keys are captured and never replaced.',
  };
}
