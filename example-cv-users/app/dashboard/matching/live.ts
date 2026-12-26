'use client';
import { useState, useEffect } from 'react';
import { rpc } from '../talent/shared';

export const request = <T>(scope: string, payload: object) =>
  rpc<T>(scope, { action: 'matching', payload });

// Never reuse evidence across scopes, jobs, revisions or searches. Do not retain it
// through backgrounding, network failure or a failed permission check.
export function useLive<T>(
  scope: string,
  payload: object | null,
  refresh = 0,
  retainEditor = false,
) {
  const body = payload ? JSON.stringify(payload) : '';
  const key = scope + '|' + body + '|' + refresh;
  const [result, set] = useState<{ key: string; data?: T; error?: Error }>();
  // A suspended read must not reappear from the previous key on resume.
  if (result && result.key !== key) set(undefined);
  useEffect(() => {
    if (!body) return;
    let active = true,
      serial = 0;
    let pending = false;
    // Keep only the scoped workspace shell mounted on a transport failure.
    // A denied session must unmount it, even if a prior read succeeded.
    function failed(error: Error) {
      const transient =
        ['offline', 'timeout', '500', '502', '503', '504'].includes(
          error.message,
        ) || ['TimeoutError', 'AbortError', 'TypeError'].includes(error.name);
      set((previous) => ({
        key,
        error,
        data:
          retainEditor &&
          transient &&
          body === '{"action":"spaces"}' &&
          previous?.key === key
            ? previous.data
            : undefined,
      }));
    }
    async function load() {
      const n = ++serial;
      pending = false;
      if (document.hidden || !navigator.onLine) {
        failed(new Error('offline'));
        return;
      }
      pending = true;
      const expire = setTimeout(() => {
        if (active && n === serial) {
          serial++;
          pending = false;
          failed(new Error('timeout'));
        }
      }, 3500);
      try {
        const data = await rpc<T>(
          scope,
          { action: 'matching', payload: JSON.parse(body) },
          3500,
        );
        if (active && n === serial) set({ key, data });
      } catch (e) {
        if (active && n === serial) failed(e as Error);
      } finally {
        clearTimeout(expire);
        if (n === serial) pending = false;
      }
    }
    void load();
    const timer = setInterval(() => {
      if (!document.hidden && !pending) void load();
    }, 4000);
    document.addEventListener('visibilitychange', load);
    window.addEventListener('offline', load);
    window.addEventListener('online', load);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
      window.removeEventListener('offline', load);
      window.removeEventListener('online', load);
    };
  }, [key, body, scope, retainEditor]);
  return result?.key === key ? result : { key };
}
