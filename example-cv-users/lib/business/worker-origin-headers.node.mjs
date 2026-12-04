// Transport metadata may accompany a Worker fetch. Each ingress still checks
// its TLS peer and discards these fields before calling any upstream service.
export const workerOriginHeaders=Object.freeze([
  'cf-connecting-ip','cf-ew-via','cf-worker','cf-ray','cf-visitor','cdn-loop',
  'x-forwarded-proto','x-forwarded-for',
]);
