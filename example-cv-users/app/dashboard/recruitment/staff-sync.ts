'use client';
import { useEffect, useState } from 'react';
import { watchAccountSession } from '../../../lib/account/session-change';
import type { Cmd } from '../../../lib/recruitment/contract';

const name = 'ecv-staff-refresh-v1';
// Per-document only. No identity, case reference or workspace in messages.
let sender: string | undefined;
function source() {
  return (sender ??= crypto.randomUUID());
}
const review = ['approve', 'reject'];
const operations = ['resolve', 'holdOrg', 'holdSender', 'releaseHold'];

// A 2xx alone is not evidence that the selected revision was processed.
export function verifiedStaffReply(
  duty: 'review' | 'operations',
  cmd: Cmd,
  result: unknown,
) {
  if (!result || typeof result !== 'object') return false;
  const row = result as Record<string, unknown>;
  const allowed = duty === 'review' ? review : operations;
  if (cmd.op === 'receipt')
    return (
      row.recorded === true &&
      typeof row.operation === 'string' &&
      allowed.includes(row.operation)
    );
  if (!allowed.includes(cmd.op) || typeof cmd.revision !== 'number')
    return false;
  if (duty === 'review')
    return (
      row.org === cmd.org &&
      row.revision === cmd.revision + 1 &&
      row.state === (cmd.op === 'approve' ? 'approved' : 'rejected')
    );
  return (
    row.confirmed === true &&
    (cmd.op === 'resolve' ||
      (row.revision === cmd.revision + 1 && row.reason === cmd.reason))
  );
}

function channel() {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    return new BroadcastChannel(name);
  } catch {
    console.warn('Staff tab updates unavailable. Using server refresh.');
  }
}

// Send a hint only. Clients independently re-read their own signed endpoints.
export function notifyStaffTabs() {
  const bus = channel();
  if (!bus) return;
  try {
    bus.postMessage({ type: 'refresh', source: source() });
  } catch {
    console.warn('Staff tab update failed. Using server refresh.');
  } finally {
    bus.close();
  }
}

export function useStaffRefresh() {
  const [epoch, refresh] = useState(0);
  useEffect(() => {
    const bus = channel();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastRefresh = -Infinity;
    function schedule() {
      if (document.hidden || !navigator.onLine || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (!document.hidden && navigator.onLine) {
          lastRefresh = performance.now();
          refresh((n) => n + 1);
        }
      }, Math.max(100, lastRefresh + 1000 - performance.now()));
    }
    if (bus)
      bus.onmessage = (e) => {
        if (e.data?.type === 'refresh' && e.data.source !== source())
          schedule();
      };
    window.addEventListener('focus', schedule);
    return () => {
      clearTimeout(timer);
      bus?.close();
      window.removeEventListener('focus', schedule);
    };
  }, []);
  return epoch;
}

export function useStaffSessionChange(retry: () => void) {
  useEffect(() => watchAccountSession(retry, true), [retry]);
}
