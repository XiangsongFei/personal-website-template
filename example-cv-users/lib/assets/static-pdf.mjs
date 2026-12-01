import {PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream} from 'pdf-lib';
import {pdfLimit} from './contract.ts';

const pageLimit=Symbol('static PDF page limit');
const encryption=Symbol('static PDF encryption');
const annotations=Symbol('static PDF annotations');
const interactive=Symbol('static PDF interactive content');
const active = new Set([
  'A', 'AA', 'AF', 'AcroForm', 'Action', 'Annots', 'Collection', 'EmbeddedFile', 'EmbeddedFiles',
  'EF', 'Encrypt', 'GoToR', 'ImportData', 'JavaScript', 'JS', 'Launch', 'Movie', 'Names',
  'OpenAction', 'RichMedia', 'Sound', 'SubmitForm', 'URI', 'XFA', '3D',
]);

// Deliberately restricted static résumé PDFs. No viewer is embedded.
// Require a conventional xref table and exclude compressed object indexes
// before loading, so structural validation does not inflate object streams.
export async function validateStaticPdf(bytes, decode, reject, maximum = pdfLimit) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 128 || bytes.length > maximum) reject();
  const text=decode(bytes);
  if (!/^%PDF-1\.[0-7][\r\n]/.test(text)) reject('format');
  const end = /startxref\s+(\d{1,8})\s+%%EOF[ \t\r\n]*$/.exec(text);
  if (!end) reject();
  const names = text.replace(/#[0-9a-f]{2}/gi, token => String.fromCharCode(Number.parseInt(token.slice(1), 16)));
  if (/\/Encrypt(?=[\s<>{}[\]()/%]|$)/.test(names)) reject('encrypted');
  if (!/^xref[\r\n \t]/.test(text.slice(Number(end[1]), Number(end[1]) + 6)) ||
    /\/(?:ObjStm|XRef|XRefStm|Prev)(?=[\s<>{}[\]()/%]|$)/.test(names)) reject('structure');
  try {
    const pdf = await PDFDocument.load(bytes, {throwOnInvalidObject:true, updateMetadata:false});
    const objects = pdf.context.enumerateIndirectObjects();
    if (pdf.isEncrypted) throw encryption;
    if (objects.length > 5000) reject();
    const pending = objects.map(([, object]) => [object, 0]);
    let seen = 0;
    while (pending.length) {
      const [object, depth] = pending.pop();
      if (++seen > 120_000 || depth > 48) reject();
      const dictionary = object instanceof PDFRawStream ? object.dict : object;
      if (dictionary instanceof PDFDict) {
        for (const [key, value] of dictionary.entries()) {
          if (key.decodeText() === 'Annots') throw annotations;
          if (active.has(key.decodeText()) || value instanceof PDFName && active.has(value.decodeText())) throw interactive;
          pending.push([value, depth + 1]);
        }
      } else if (object instanceof PDFArray) {
        for (const value of object.asArray()) pending.push([value, depth + 1]);
      }
    }
    // A bounded walk checks page-tree links without following an unbounded cycle.
    const pages = [pdf.catalog.get(PDFName.of('Pages'))];
    const visited = new Set();
    let count = 0;
    while (pages.length) {
      const link = pages.pop();
      if (!link || visited.has(link) || visited.size >= 256) reject();
      visited.add(link);
      const page = pdf.context.lookup(link);
      if (!(page instanceof PDFDict)) reject();
      const type = page.get(PDFName.of('Type'));
      if (!(type instanceof PDFName)) reject();
      if (type.decodeText() === 'Page') {
        if (++count > 20) throw pageLimit;
      } else {
        const kids = pdf.context.lookup(page.get(PDFName.of('Kids')));
        if (type.decodeText() !== 'Pages' || !(kids instanceof PDFArray) || kids.size() > 256) reject();
        pages.push(...kids.asArray());
      }
    }
    if (count === 0) reject();
  } catch (error) {
    reject(error===pageLimit?'pages':error===encryption?'encrypted':error===annotations?'annotations':error===interactive?'active':undefined);
  }
}
