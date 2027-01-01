// Timings are from the supervisor's monotonic clock. Neither logs nor transport
// data crosses IPC. Names and timings are the only allowable event fields.
export const scenarios=Object.freeze({
 echo:{callMs:15000},
 paused:{callMs:1500,fault:'paused'},
 beforeUpgrade:{callMs:3000,fault:'disconnect-before'},
 afterUpgrade:{callMs:1500,fault:'stall-request'},
 afterReply:{callMs:3000,fault:'disconnect-return'},
 lostReply:{callMs:1500,fault:'stall-return'},
 slowCleanup:{callMs:15000,fault:'cleanup'},
 deadline15:{callMs:15000,delay:16000},
 forward16:{callMs:21000,delay:16000}
})
export const stages=[
 'MODULES_READY','SERVER_READY','PROXY_READY','PROXY_PLAY','PROXY_PAUSED','CLIENT_READY','LOOPBACK_RECEIVED','PROXY_REQUEST','UPSTREAM_REQUEST',
 'UPSTREAM_UPGRADED','PROXY_UPGRADED','PROXY_REQUEST_BYTES','UPSTREAM_REQUEST_BYTES',
 'TARGET_RECEIVED','TARGET_RETURN','UPSTREAM_REPLY_BYTES','PROXY_REPLY_BYTES',
 'REPLY_MATCHED','VERIFIED','CALL_ERROR','CLEANING','DISPOSED','CLEANUP_ERROR',
 'CALLER_DISPOSED','SERVER_DISPOSED','PROXY_DISPOSED','DOWNLINK_DISPOSED','UPLINK_DISPOSED',
 'UPSTREAM_HELD','PROXY_CUT','UPSTREAM_CUT','PROXY_HELD','PROXY_ERROR','SETUP_ERROR',
 ...['PROXY','UPSTREAM'].flatMap(side=>['CLOSED','PROTOCOL_ERROR','SOCKET_ERROR','REPEAT_REFUSED'].map(s=>side+'_'+s))
]
export function resultFor(events){
 const has=key=>events.some(e=>e.step===key)
 if(has('INVALID_STAGE')||has('REPEATED_CALL')||has('IPC_ERROR')||has('SPAWN_ERROR'))return 'OBSERVER_ERROR'
 if(has('SETUP_TIMEOUT')||has('SETUP_ERROR'))return 'SETUP_FAILED'
 if(has('PROXY_REPEAT_REFUSED')||has('UPSTREAM_REPEAT_REFUSED'))return 'UNEXPECTED_REPEAT'
 if(has('UPSTREAM_CUT'))return 'DISCONNECT_BEFORE_UPGRADE'
 if(has('PROXY_CUT')&&has('UPSTREAM_REPLY_BYTES'))return 'DISCONNECT_AFTER_REPLY'
 if(has('VERIFIED')&&has('REPLY_MATCHED'))return 'VERIFIED'
 if(has('CALL_TIMEOUT')){
  if(!has('LOOPBACK_RECEIVED'))return 'NO_LOOPBACK'
  if(!has('PROXY_REQUEST'))return 'NO_PROXY_REQUEST'
  if(!has('UPSTREAM_REQUEST'))return 'PROXY_NOT_FORWARDING'
  if(!has('UPSTREAM_UPGRADED'))return 'NO_UPSTREAM_UPGRADE'
  if(!has('PROXY_UPGRADED'))return 'NO_PROXY_UPGRADE'
  if(!has('TARGET_RECEIVED'))return 'NO_TARGET_OBSERVATION'
  if(!has('TARGET_RETURN'))return 'UPSTREAM_PENDING'
  if(!has('UPSTREAM_REPLY_BYTES'))return 'NO_UPSTREAM_REPLY'
  if(!has('PROXY_REPLY_BYTES'))return 'RETURN_NOT_FORWARDED'
  return 'RECEIPT_PENDING'
 }
 return has('CALL_ERROR')?'CALL_ERROR':'INCOMPLETE'
}
