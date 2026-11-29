declare function createDecoder(options:{wasmBinary:ArrayBuffer}):Promise<{
  HEAPU8:Uint8Array<ArrayBuffer>;
  _malloc(length:number):number;
  _ecv_heif_version():number;
  _ecv_heif_decode(ptr:number,length:number,edge:number):number;
  _ecv_heif_output():number;
}>;
export default createDecoder;
