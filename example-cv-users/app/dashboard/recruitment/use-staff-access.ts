'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import type { Cmd } from '../../../lib/recruitment/contract';
import { type API, readModules } from './use-api';

export type StaffProps = {
  scope: string;
  enabled: number[];
  duty: 'review' | 'operations';
};

// Client-side checks only narrow the server's decision. Neither the page's
// duty nor a previously loaded queue is authority for a new action.
export function allowsStaff(
  modules: unknown,
  { duty, enabled }: StaffProps,
  op?: Cmd['op'],
) {
  if (!modules || typeof modules !== 'object') return false;
  const live = modules as { duty?: unknown; stages?: unknown };
  const stages = live.stages;
  if (
    live.duty !== duty ||
    !Array.isArray(stages) ||
    !stages.every(Number.isInteger)
  )
    return false;
  const has = (n: number) => enabled.includes(n) && stages.includes(n);
  if (duty === 'review')
    return has(9) && (!op || ['approve', 'reject', 'receipt'].includes(op));
  if (duty !== 'operations' || !has(13)) return false;
  if (op === 'holdOrg' || op === 'holdSender') return has(9) && has(10);
  return !op || ['resolve', 'releaseHold', 'receipt'].includes(op);
}

export function useStaffActions(
  api: API,
  props: StaffProps,
  block: (reason: Error) => void,
) {
  const current = useRef<AbortController | null>(null);
  const [checking, setChecking] = useState(false);
  useLayoutEffect(() => () => current.current?.abort(), []);
  async function run<T = Record<string, unknown>>(cmd: Cmd) {
    if (current.current || api.busy || api.paused) return;
    const request = new AbortController();
    current.current = request;
    setChecking(true);
    try {
      const live = await readModules(
        api.scope,
        AbortSignal.any([request.signal, AbortSignal.timeout(3500)]),
      );
      if (request.signal.aborted) return;
      if (
        document.hidden ||
        !navigator.onLine ||
        !allowsStaff(live, props, cmd.op)
      ) {
        block(new Error('403'));
        return;
      }
      return await api.run<T>(cmd);
    } catch (error) {
      if (!request.signal.aborted)
        block(error instanceof Error ? error : new Error('unavailable'));
    } finally {
      current.current = null;
      if (!request.signal.aborted) setChecking(false);
    }
  }
  return { ...api, busy: checking || api.busy, run };
}
