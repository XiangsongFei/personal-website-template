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
  const [wake, recheck] = useState(0);
  const [paused, pause] = useState(false);
  useEffect(() => {
    if (paused) return;
    let timer: ReturnType<typeof setTimeout>;
    function active() {
      clearTimeout(timer);
      timer = setTimeout(() => pause(true), 120000);
    }
    active();
    document.addEventListener('keydown', active);
    document.addEventListener('pointerdown', active);
    document.addEventListener('wheel', active, { passive: true });
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', active);
      document.removeEventListener('pointerdown', active);
      document.removeEventListener('wheel', active);
    };
  }, [paused]);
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
    if (paused || lock.current || (pending && cmd.op !== 'receipt')) return;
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
    paused,
    wake,
    resume: () => {
      change((n) => n + 1);
      recheck((n) => n + 1);
      pause(false);
    },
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
export function useRead<T>({ scope, version, paused, wake }: API, cmd: Cmd | null) {
  // Only editor context may stay mounted, under the same account and
  // organization. Search results and per-person evidence never use this path.
  const input = cmd ? JSON.stringify(cmd) : '';
  const context =
    !!cmd && ['modules', 'organizations', 'jobs', 'tasks'].includes(cmd.op);
  const key = JSON.stringify([scope, input, context ? 0 : version, !context && paused]);
  const [result, set] = useState<{ key: string; wake: number; data?: T; error?: Error }>();
  if (result && result.key !== key) set(undefined);
  useEffect(() => {
    if (!input || paused) return;
    let retryAt = 0, failures = 0;
    let controller: AbortController | undefined,
      live = true;
    function failed(error: Error) {
      const transient =
        ['offline', '429', '500', '502', '503', '504'].includes(error.message) ||
        ['TypeError', 'AbortError', 'TimeoutError'].includes(error.name);
      if (transient) {
        failures++;
        retryAt = Date.now() + Math.min(60000, 4500 * 2 ** Math.min(failures, 4));
      } else {
        retryAt = Infinity;
      }
      set((previous) => ({
        key,
        wake,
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
        if (live && !current.signal.aborted) {
          failures = 0;
          retryAt = 0;
          set({ key, wake, data });
        }
      } catch (e) {
        if (live && !current.signal.aborted) failed(e as Error);
      }
    }
    void reload();
    const timer = setInterval(() => {
      if (!document.hidden && navigator.onLine && Date.now() >= retryAt) void reload();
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
  }, [key, input, scope, version, context, paused, wake]);
  // Keep unsaved editor state mounted under the existing disabled fieldsets.
  // Never surface old results after a pause, even for a single render.
  if (result?.key !== key) return { key, data: undefined, error: undefined };
  if (context && (paused || wake !== result.wake)) {
    return { ...result, error: new Error('rechecking') };
  }
  return result;
}
