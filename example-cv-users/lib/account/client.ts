import { AUTH_COPY, RECOVERY_COPY } from './recovery-copy';
import { messages, type MessageCode } from './messages';
import {announceAccountSessionChange} from './session-change';
import {pendingTextScopes,removePendingScope} from '../editor/pending-text-storage.ts';

type Action = 'login' | 'register' | 'verify-email' | 'resend-confirmation' | 'session' | 'refresh' |
  'logout' | 'change-password' | 'recovery-progress' | 'recovery-otp-send' | 'recovery-otp-verify' |
  'recovery-session' | 'recovery-logout' | 'reset-password';
export type AccountResult = {
  enterprisePreview?:boolean;
  ok: boolean; message: string; next?: string; step?: 'start' | 'verify' | 'reset'; retryAfter?: number;
  cleanup?: boolean; cleanupScope?: 'account' | 'recovery'; correctable?: boolean;
  user?: {id: string; email: string};
};
export async function sendAccountAction(action: Action, input?: Record<string, string>): Promise<AccountResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  // A fresh sign-in cannot reconcile originals owned by a prior Session.
  // Capture only the scopes visible before dispatch. Another tab may start a
  // new-scope operation after the browser receives the sign-in cookie.
  let previousTextScopes: Set<string> | undefined;
  if (action === 'login' || action === 'verify-email' || action === 'logout') {
    try { previousTextScopes = pendingTextScopes(window.localStorage); } catch { /* Storage may be disabled. */ }
  }
  try {
    const response = await fetch('/api/account/' + action, {
      method: input === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: {'Content-Type': 'application/json', 'X-Users-Language': document.documentElement.lang === 'en' ? 'en' : 'zh'},
      body: input === undefined ? undefined : JSON.stringify(input), redirect: 'error', signal: controller.signal
    });
    const data = await response.json() as Partial<AccountResult> & {code?: unknown};
    if (typeof data?.code !== 'string' || !Object.hasOwn(messages, data.code) || data.ok !== response.ok ||
        (data.next !== undefined && !['/account', '/login', '/verify-email', '/reset-password'].includes(data.next))) {
      throw Error('invalid_account_reply');
    }
    const verificationNeedsPassword = action === 'verify-email' &&
      data.code === 'confirmedSignInRequired' && data.next === '/login';
    if (response.ok && (
        (action === 'reset-password' && data.code !== 'resetUpdated') ||
        (action === 'change-password' && data.code !== 'changed') ||
        (action === 'login' && (data.next !== '/account' || !data.user?.id)) ||
        (action === 'verify-email' && (!data.user?.id ||
          (!(data.code === 'confirmed' && data.next === '/account') && !verificationNeedsPassword))) ||
        (action === 'recovery-progress' && !['start','verify','reset'].includes(data.step ?? ''))
    )) throw Error('unexpected_account_receipt');
    const signedIn = response.ok && (action === 'login' || action === 'verify-email');
    const signedOut = data.next === '/login' && (action === 'logout' || action === 'change-password');
    const expired = response.status === 401 && data.code === 'expiredSession';
    const confirmedSessionChange = response.ok && (
      (action === 'login' && signedIn && data.code === 'signedIn') ||
      (action === 'verify-email' && signedIn && (data.code === 'confirmed' || verificationNeedsPassword)) ||
      (action === 'logout' && signedOut && data.code === 'signedOut')
    );
    if (confirmedSessionChange) {
      try {
        for (const scope of previousTextScopes ?? []) removePendingScope(window.localStorage,scope);
      } catch { /* Storage may be disabled. */ }
    }
    if (signedIn || signedOut || expired) announceAccountSessionChange();
    return {...data, ok: response.ok, message: messages[data.code as MessageCode]};
  } catch {
    if (action === 'change-password' || action === 'reset-password') {
      return {ok: false, message: RECOVERY_COPY.updateUnknown, cleanup: true,
        cleanupScope: action === 'change-password' ? 'account' : 'recovery'};
    }
    const message = action === 'recovery-otp-send' ? RECOVERY_COPY.sendUnknown :
      action === 'recovery-otp-verify' ? RECOVERY_COPY.verifyUnknown : AUTH_COPY.network;
    return {ok: false, message};
  } finally {
    clearTimeout(timer);
  }
}
