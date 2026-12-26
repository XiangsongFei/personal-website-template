'use client';
import { useEffect, useRef, useState } from 'react';
import { feedback, rpc, useText } from '../talent/shared';
type Service = 'agent' | 'platform';
export type Input = Record<string, unknown>;
export function useResource<T>(
  scope: string,
  service: Service,
  input: Input | null,
  version = 0,
) {
  const payload = input ? JSON.stringify(input) : '';
  const key = scope + service + payload + version;
  const [snapshot, record] = useState<{
    key: string;
    data?: T;
    error?: Error;
  }>();
  useEffect(() => {
    if (!payload) return;
    let live = true,
      n = 0;
    async function read() {
      const serial = ++n;
      if (document.hidden || !navigator.onLine) {
        record({
          key,
          error: !navigator.onLine ? new Error('offline') : undefined,
        });
        return;
      }
      const timeout = setTimeout(() => {
        if (live && n === serial) {
          n++;
          record({ key, error: new Error('timeout') });
        }
      }, 3500);
      try {
        const data = await rpc<T>(
          scope,
          {
            action: service,
            payload: JSON.parse(payload),
          },
          3500,
        );
        if (live && n === serial) record({ key, data });
      } catch (e) {
        if (live && n === serial) record({ key, error: e as Error });
      } finally {
        clearTimeout(timeout);
      }
    }
    void read();
    const timer = setInterval(() => {
      if (!document.hidden) void read();
    }, 4000);
    document.addEventListener('visibilitychange', read);
    window.addEventListener('online', read);
    window.addEventListener('offline', read);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', read);
      window.removeEventListener('online', read);
      window.removeEventListener('offline', read);
    };
  }, [scope, key, payload, service]);
  return snapshot?.key === key ? snapshot : { key };
}
export function useCommand(
  scope: string,
  service: Service,
  organization?: string,
) {
  const t = useText(),
    lock = useRef(false);
  // Keep just an opaque request id per workspace and tab. Never store a
  // proposal, an approval, a user profile or an executable mutation.
  const slot =
    service === 'agent' && organization
      ? 'agent-request:' + scope + ':' + organization
      : '';
  function remember(value?: string) {
    if (!slot) return;
    try {
      if (value) sessionStorage.setItem(slot, value);
      else sessionStorage.removeItem(slot);
    } catch {
      warn(true);
    }
  }
  const [storageWarning, warn] = useState(false);
  const [pending, hold] = useState<Input | undefined>(() => {
      if (!slot || typeof window === 'undefined') return;
      try {
        const request = sessionStorage.getItem(slot);
        if (request) return { op: 'receipt', org: organization, request };
      } catch {
        return { storageUnavailable: true };
      }
    }),
    [busy, setBusy] = useState(false),
    [version, bump] = useState(0),
    [status, set] = useState('');
  async function run(fields: Input) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    set('');
    const cmd = { ...fields, request: fields.request ?? crypto.randomUUID() };
    hold(cmd);
    if (slot) remember(String(cmd.request));
    try {
      const receipt = await rpc<{ id?: string; state?: string }>(scope, {
        action: service,
        payload: cmd,
      });
      if (fields.op === 'receipt' && !receipt.id) {
        set('unknown');
        return;
      }
      hold(undefined);
      remember();
      set('ok');
      return receipt;
    } catch (e) {
      const code = (e as Error).message;
      if (
        [
          '400',
          '401',
          '403',
          '409',
          '422',
          '423',
          '429',
          'daily-limit',
          'quota',
        ].includes(code) &&
        !(fields.op === 'receipt' && ['401', '403'].includes(code))
      ) {
        hold(undefined);
        remember();
      }
      set(code);
    } finally {
      lock.current = false;
      setBusy(false);
      bump((v) => v + 1);
    }
  }
  const message = busy
    ? t('正在核对…', 'Checking…')
    : storageWarning && !status
      ? t(
          '浏览器无法保存核对编号。',
          'Browser storage unavailable for reconciliation.',
        )
      : status === 'unknown'
        ? t(
            '暂无回执，请先核查任务历史，勿重复提交。',
            'No receipt yet. Check task history before any new action.',
          )
        : status === 'ok'
          ? t('操作已确认', 'Confirmed')
          : status === 'quota'
            ? t(
                '当前套餐额度或并发已达上限。',
                'Plan quota or active task limit reached.',
              )
            : status
              ? feedback(new Error(status), t)
              : '';
  return {
    run,
    version,
    busy,
    pending,
    message,
    noReceipt: status === 'unknown',
    clear: () => {
      hold(undefined);
      remember();
      set('');
    },
  };
}
