export function servedFromGatewayCache(headers) {
  return /^(HIT|REVALIDATED|STALE|UPDATING)$/i.test(headers.get('cf-cache-status') ?? '');
}
