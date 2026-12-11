import {draftRecoveryLifetime, draftRecoveryPath, draftRecoveryRecord, recoveryBytes, recoveryHex} from './draft-recovery';
import {editorModules, type EditorModule, type LocalDraft} from './draft';
import {workspaceScopeHeader} from './introduction-dto';

type RecoveredSection = {siteId:string; revision:number; draft:LocalDraft[EditorModule]; unconfirmedScope?:string};
export type RecoveredDraft = Partial<Record<EditorModule,RecoveredSection>>;
type RecordEnvelope = {owner:string; expires:number; iv:string; ciphertext:string};
const hex = /^[a-f0-9]+$/;
const maxBytes = 450_000;
const encoder = new TextEncoder();
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function envelope(storage: Storage) {
  const raw = storage.getItem(draftRecoveryRecord);
  if (!raw) return;
  try {
    const value = JSON.parse(raw) as RecordEnvelope;
    if (value.owner.length === 64 && hex.test(value.owner) && value.iv.length === 24 && hex.test(value.iv) &&
        value.ciphertext.length <= 2 * (maxBytes + 16) && value.ciphertext.length % 2 === 0 &&
        hex.test(value.ciphertext) && Number.isSafeInteger(value.expires) &&
        value.expires > Date.now() && value.expires <= Date.now() + draftRecoveryLifetime) return {raw,value};
  } catch { /* Remove unreadable records. */ }
  storage.removeItem(draftRecoveryRecord);
}

function verifiedDraft(value: unknown): RecoveredDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('invalid_editor_recovery');
  for (const [section,item] of Object.entries(value)) {
    if (!Object.hasOwn(editorModules,section) || !uuid.test(item?.siteId) ||
        !Number.isSafeInteger(item.revision) || item.revision < 0 || !item.draft || typeof item.draft !== 'object' ||
        (item.unconfirmedScope !== undefined && (typeof item.unconfirmedScope!=='string' || item.unconfirmedScope.length!==64 || !hex.test(item.unconfirmedScope)))) throw Error('invalid_editor_recovery');
  }
  return value;
}

export function expireDraftRecovery(storage: Storage) {
  try { envelope(storage); } catch { /* Storage may be blocked. */ }
}

export async function openDraftRecovery(scope: string, signal: AbortSignal) {
  const response = await fetch(draftRecoveryPath,{method:'POST',credentials:'same-origin',cache:'no-store',
    redirect:'error',headers:{[workspaceScopeHeader]:scope},signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])});
  if (!response.ok || response.headers.get(workspaceScopeHeader) !== scope) throw Error('editor_recovery_unavailable');
  const {key:raw} = await response.json() as {key?:unknown};
  if (typeof raw !== 'string' || raw.length !== 64 || !hex.test(raw)) throw Error('editor_recovery_unavailable');
  const rawBytes = recoveryBytes(raw);
  const [key, fingerprint] = await Promise.all([
    crypto.subtle.importKey('raw',rawBytes,'AES-GCM',false,['encrypt','decrypt']),
    crypto.subtle.digest('SHA-256',rawBytes),
  ]);
  rawBytes.fill(0);
  const owner = recoveryHex(new Uint8Array(fingerprint));
  const storage = window.sessionStorage;
  const aad = (expires:number) => encoder.encode(draftRecoveryRecord+':'+owner+':'+expires);
  const read = async (): Promise<RecoveredDraft> => {
    signal.throwIfAborted();
    const record = envelope(storage);
    if (!record) return {};
    const {raw,value} = record;
    if (value.owner !== owner) {
      storage.removeItem(draftRecoveryRecord);
      return {};
    }
    let draft:RecoveredDraft;
    try {
      const bytes = await crypto.subtle.decrypt({name:'AES-GCM',iv:recoveryBytes(value.iv),additionalData:aad(value.expires)},
        key,recoveryBytes(value.ciphertext));
      draft = verifiedDraft(JSON.parse(new TextDecoder().decode(bytes)));
    } catch (error) {
      signal.throwIfAborted();
      // Preserve a newer checkpoint written while the old record was opening.
      if (storage.getItem(draftRecoveryRecord) !== raw) throw error;
      storage.removeItem(draftRecoveryRecord);
      return {};
    }
    signal.throwIfAborted();
    return draft;
  };
  const save = async (draft: RecoveredDraft, isCurrent: () => boolean) => {
    signal.throwIfAborted();
    if (!Object.keys(draft).length) {
      if (isCurrent() && envelope(storage)?.value.owner === owner) storage.removeItem(draftRecoveryRecord);
      return;
    }
    const issued = encoder.encode(JSON.stringify(draft));
    if (issued.length > maxBytes) throw Error('editor_recovery_too_large');
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const expires = Date.now() + draftRecoveryLifetime;
    const bytes = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(expires)},key,issued);
    signal.throwIfAborted();
    if (isCurrent()) storage.setItem(draftRecoveryRecord,JSON.stringify({owner,expires,iv:recoveryHex(iv),
      ciphertext:recoveryHex(new Uint8Array(bytes))}));
  };
  return {read,save};
}
