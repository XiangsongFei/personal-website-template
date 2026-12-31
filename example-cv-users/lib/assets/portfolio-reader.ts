// Read capability for the private renderer only. A browser handle is never an object key.
import {getPinnedR2} from '#assets/r2-fixed-transport';
type Pin={siteId:string;assetId:string;nativeVersion:string;objectVersion:string;
  kind:'image'|'avatar';size:number;sha256:string};
type Query={site:string;asset:string;version:number};

export function portfolioReader(bucket:Pick<R2Bucket,'get'>,
  lookup:(q:Readonly<Query>)=>Promise<Pin|null>){
  return async({site,asset,version}:Query)=>{
    const pin=await lookup({site,asset,version});
    if(!pin||pin.siteId!==site||pin.assetId!==asset||
       !['avatar','image'].includes(pin.kind))throw Error('PHOTO_UNAVAILABLE');
    const response=await getPinnedR2(bucket,pin,AbortSignal.timeout(5000),'png-v2');
    if(response.status!==200||!response.body)throw Error('PHOTO_UNAVAILABLE');
    return {site,asset,version,kind:pin.kind,sha256:pin.sha256,size:pin.size,
      nativeVersion:pin.nativeVersion,objectVersion:pin.objectVersion,stream:response.body};
  };
}
