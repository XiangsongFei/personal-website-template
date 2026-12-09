export const draftRecoveryPath = '/api/sites/draft-recovery/key';
export const draftRecoveryLifetime = 60 * 60_000;
export const draftRecoveryRecord = 'ecv:editor-recovery:v1';

export function recoveryHex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function recoveryBytes(hex: string) {
  return Uint8Array.from(hex.match(/../g) ?? [], pair => Number.parseInt(pair,16));
}
