'use client';
import { useState, useEffect } from 'react';
import { rpc } from '../talent/shared';

export const request = <T>(scope: string, payload: object) =>
  rpc<T>(scope, { action: 'matching', payload });

// Never reuse evidence across scopes, jobs, revisions or searches. Do not retain it
// through backgrounding, network failure or a failed permission check.
export function useLive<T>(scope: string, payload: object | null, refresh = 0) {
  const body = payload ? JSON.stringify(payload) : '';
  const key = scope + '|' + body + '|' + refresh;
  const [result, set] = useState<{ key: string; data?: T; error?: Error }>();
  useEffect(() => {
    if (!body) return;
    let active = true,
      serial = 0;
    async function load() {
      const n = ++serial;
      if (document.hidden || !navigator.onLine) {
        set({
          key,
          error: navigator.onLine ? undefined : new Error('offline'),
        });
        return;
      }
      try {
        const data = await request<T>(scope, JSON.parse(body));
        if (active && n === serial) set({ key, data });
      } catch (e) {
        if (active && n === serial) set({ key, error: e as Error });
      }
    }
    void load();
    const timer = setInterval(load, 4000);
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
  }, [key, body, scope]);
  return result?.key === key ? result : { key };
}
