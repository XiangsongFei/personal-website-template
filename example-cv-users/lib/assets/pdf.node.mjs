import {validateStaticPdf} from './static-pdf.mjs';
import {deny} from '../business/protocol.mjs';

export function validateResumePdf(bytes) {
  return validateStaticPdf(bytes, value=>Buffer.from(value.buffer,value.byteOffset,value.byteLength).toString('latin1'),
    ()=>deny('INVALID_CONTENT',400));
}
