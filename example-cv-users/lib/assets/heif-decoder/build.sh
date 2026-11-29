#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
HEIF_ARCHIVES="${HEIF_ARCHIVES:-../../../node_modules/@ai-ecoverse/wasm-libheif}"
emcc --version | sed -n '1p' | grep -F '4.0.23'
em++ -x c -c decode.c -I "$HEIF_ARCHIVES/include" -O2 -o decode.o
em++ -O2 decode.o "$HEIF_ARCHIVES/lib/libheif.a" "$HEIF_ARCHIVES/lib/libde265.a" "$HEIF_ARCHIVES/lib/libdav1d.a" \
  "$HEIF_ARCHIVES/share/libheif/relink/libz.a" -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=335544320 \
  -sINITIAL_MEMORY=16777216 -sSTACK_SIZE=524288 -sMALLOC=emmalloc -sFILESYSTEM=0 -sENVIRONMENT=worker,node \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sINVOKE_RUN=0 -sDYNAMIC_EXECUTION=0 \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8 \
  -sEXPORTED_FUNCTIONS=_malloc,_ecv_heif_decode,_ecv_heif_output,_ecv_heif_version \
  --no-entry -o heif-decoder.mjs
chmod 644 heif-decoder.wasm
node --input-type=module <<'NODE'
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
const path='heif-decoder.mjs', source=readFileSync(path,'utf8');
const implicitUrl='new URL("heif-decoder.wasm",import.meta.url).href';
if(source.split(implicitUrl).length!==2)throw Error('Unexpected Emscripten Wasm loader output');
const digest=createHash('sha256').update(readFileSync('heif-decoder.wasm')).digest('hex');
const asset='/_next/static/media/heif-decoder-'+digest.slice(0,16)+'.wasm';
writeFileSync(path,source.replace(implicitUrl,JSON.stringify(asset)));
writeFileSync('asset-path.ts',
  'export const heifDecoderSha256='+JSON.stringify(digest)+';\n'+
  'export const heifDecoderAssetPath='+JSON.stringify(asset)+';\n');
NODE
rm -f decode.o
