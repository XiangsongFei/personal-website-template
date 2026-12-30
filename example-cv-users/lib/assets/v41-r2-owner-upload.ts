// Candidate composition for the existing private Owner service only. Neither
// the bucket nor the reserve/finalize functions are exposed as HTTP routes.
import {createV41NativeUpload} from './owner-upload-admission.node.mjs';
import {createR2ReceiptBridge} from './r2-receipt-bridge.ts';

type Authority=Parameters<typeof createR2ReceiptBridge>[0];
type Options=Authority & {
 authority: (request:Request)=>Promise<{uid:string;sid:string;siteId:string}>;
 callAdmission: (actor:unknown,routine:string,call:unknown,signal:AbortSignal)=>Promise<unknown>;
};
export function createV41R2OwnerUpload({authority,callAdmission,...receipt}:Options){
 const bridge=createR2ReceiptBridge(receipt);
 return {
  upload:createV41NativeUpload({profile:receipt.profile,authority,callAdmission,transport:bridge.transport,sealReady:bridge.sealReady}),
  reconcileExisting:bridge.reconcileExisting,
 };
}
