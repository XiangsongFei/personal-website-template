import {isLocalPdfRejection,localPdfLimit} from './local-file-contract.ts';
import {validateStaticPdf} from './static-pdf.mjs';

function invalid(reason?:string):never {throw new Error('pdf-'+(reason??'invalid'));}

// Scan the static PDF syntax before pdf-lib recurses into object dictionaries.
// The library then independently checks the parsed objects and page tree.
function checkStructure(text:string){
  let depth=0,objects=0;
  const parts=/%[^\r\n]*|\(|<<|>>|<(?=[^<])|\[|\]|(?<!\S)\d{1,10}[ \t]+\d{1,5}[ \t]+obj\b|(?:^|[\t \r\n])stream(?:\r\n|\n|\r)/g;
  for(let token:RegExpExecArray|null;(token=parts.exec(text));){
    const value=token[0];
    if(value[0]==='%')continue;
    if(value==='('){
      let nesting=1,i=parts.lastIndex;
      for(;i<text.length&&nesting;i++){
        if(text[i]==='\\')i++;
        else if(text[i]==='('&&++nesting>48)invalid();
        else if(text[i]===')')nesting--;
      }
      if(nesting)invalid();
      parts.lastIndex=i;
    }else if(value==='<'){
      const end=text.indexOf('>',parts.lastIndex);
      if(end<0)invalid();
      parts.lastIndex=end+1;
    }else if(value==='<<'||value==='['){
      if(++depth>48)invalid();
    }else if(value==='>>'||value===']'){
      if(--depth<0)invalid();
    }else if(value.endsWith('obj')){
      if(++objects>5000)invalid();
    }else{
      if(depth!==0)invalid();
      const end=/[\r\n]endstream(?=[\r\n \t])/g;
      end.lastIndex=parts.lastIndex-1;
      if(!end.exec(text))invalid();
      parts.lastIndex=end.lastIndex;
    }
  }
  if(depth!==0)invalid();
}

self.addEventListener('message',async (event:MessageEvent<Blob>)=>{
  try{
    const file=event.data;
    if(!(file instanceof Blob)||file.size<128||file.size>localPdfLimit)invalid();
    let bytes:Uint8Array;
    try{bytes=new Uint8Array(await file.arrayBuffer());}
    catch{invalid('read');}
    if(bytes.length!==file.size)invalid('read');
    await validateStaticPdf(bytes,(value:Uint8Array)=>{
      const text=new TextDecoder('latin1').decode(value);
      checkStructure(text);
      return text;
    },invalid,localPdfLimit);
    self.postMessage(true);
  }catch(error){
    self.postMessage(error instanceof Error&&isLocalPdfRejection(error.message)?error.message:'pdf-invalid');
  }
},{once:true});
