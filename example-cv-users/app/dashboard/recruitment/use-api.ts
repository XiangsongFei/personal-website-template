'use client';
import { useEffect, useState, useRef } from 'react';
import { feedback, useText } from '../talent/shared';
import { type Cmd, parseCommand } from '../../../lib/recruitment/contract';
async function request<T>(
  scope: string,
  cmd: Cmd,
  signal?: AbortSignal,
): Promise<T> {
  if (!parseCommand(cmd)) throw Error('400');
  const response = await fetch('/api/recruitment', {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    signal: signal ?? AbortSignal.timeout(9000),
    headers: {
      'Content-Type': 'application/json',
      'X-Workspace-Draft-Scope': scope,
    },
    body: JSON.stringify(cmd),
  });
  if (!response.ok) {
    await response.arrayBuffer();
    throw Error(String(response.status));
  }
  return response.json();
}
export function useMutation(scope: string) {
  const t = useText(),
    lock = useRef(false);
  // Never persist a command or its approval. Recovery is a scoped read only.
  const slot = 'careers:unconfirmed:' + scope;
  const [storageFailed, storageError] = useState(false);
  const remember = (id: string) => {
    try {
      if (id) window.sessionStorage.setItem(slot, id);
      else window.sessionStorage.removeItem(slot);
    } catch {
      storageError(true);
    }
  };
  const [version, change] = useState(0),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState(''),
    [pending, hold] = useState(() => {
      if (typeof window === 'undefined') return '';
      try {
        const previous = window.sessionStorage.getItem(slot);
        return previous &&
          /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(previous)
          ? previous
          : '';
      } catch {
        return 'storage-unavailable';
      }
    });
  async function run<T = Record<string, unknown>>(cmd: Cmd) {
    if (lock.current || (pending && cmd.op !== 'receipt')) return;
    const id = cmd.op === 'receipt' ? pending : crypto.randomUUID();
    lock.current = true;
    setBusy(true);
    remember(id);
    setResult('');
    try {
      const response = await request<T>(scope, { ...cmd, request: id });
      setResult(cmd.op === 'receipt' ? 'recorded' : 'saved');
      remember('');
      hold('');
      return response;
    } catch (e) {
      const reason = (e as Error).message;
      if (
        cmd.op === 'receipt' ||
        !['401', '403', '400', '404', '409', '429'].includes(reason)
      )
        hold(id);
      else remember('');
      setResult(reason);
    } finally {
      lock.current = false;
      setBusy(false);
      change((n) => n + 1);
    }
  }
  const message = busy
    ? t('正在核对…', 'Checking…')
    : result === 'saved'
      ? t('已保存', 'Saved')
      : result === 'recorded'
        ? t(
            '已找到原操作记录，请核对最新状态。',
            'Operation recorded. Check current state.',
          )
        : result === '429'
          ? t(
              '额度、名额或联系频率受限。',
              'Capacity or frequency limit reached.',
            )
          : result === '409'
            ? t(
                '状态或版本已变更。请先核对最新内容。',
                'State or revision changed. Review current data.',
              )
            : result
              ? feedback(new Error(result), t)
              : '';
  return {
    scope,
    version,
    run,
    busy,
    message,
    pending,
    storageFailed,
    clear: () => {
      remember('');
      hold('');
      setResult('');
    },
  };
}
export type API = ReturnType<typeof useMutation>;
export function useRead<T>({ scope, version }: API, cmd: Cmd | null) {
  // Only editor context may stay mounted, under the same account and
  // organization. Search results and per-person evidence never use this path.
  const input = cmd ? JSON.stringify(cmd) : '';
  const context =
    !!cmd && ['modules', 'organizations', 'jobs', 'tasks'].includes(cmd.op);
  const key = JSON.stringify([scope, input, context ? 0 : version]);
  const [result, set] = useState<{ key: string; data?: T; error?: Error }>();
  if (result && result.key !== key) set(undefined);
  useEffect(() => {
    if (!input) return;
    let controller: AbortController | undefined,
      live = true;
    function failed(error: Error) {
      const transient =
        ['offline', '500', '502', '503', '504'].includes(error.message) ||
        ['TypeError', 'AbortError', 'TimeoutError'].includes(error.name);
      set((previous) => ({
        key,
        error,
        data:
          context && transient && previous?.key === key
            ? previous.data
            : undefined,
      }));
    }
    async function reload() {
      controller?.abort();
      if (document.hidden || !navigator.onLine) {
        failed(new Error('offline'));
        return;
      }
      const current = new AbortController();
      controller = current;
      try {
        const data = await request<T>(
          scope,
          JSON.parse(input),
          AbortSignal.any([current.signal, AbortSignal.timeout(3500)]),
        );
        if (live && !current.signal.aborted) set({ key, data });
      } catch (e) {
        if (live && !current.signal.aborted) failed(e as Error);
      }
    }
    void reload();
    const timer = setInterval(() => {
      if (!document.hidden && navigator.onLine) void reload();
    }, 4500);
    window.addEventListener('offline', reload);
    window.addEventListener('online', reload);
    document.addEventListener('visibilitychange', reload);
    return () => {
      live = false;
      controller?.abort();
      clearInterval(timer);
      window.removeEventListener('offline', reload);
      window.removeEventListener('online', reload);
      document.removeEventListener('visibilitychange', reload);
    };
  }, [key, input, scope, version, context]);
  return result?.key === key ? result : { key };
}
