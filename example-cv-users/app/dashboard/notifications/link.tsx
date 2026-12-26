'use client';
import { useEffect, useState } from 'react';
import { rpc, useText } from '../talent/shared';

export function InboxLink({ scope }: { scope: string }) {
  const t = useText();
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let active = true,
      seq = 0;
    async function check() {
      if (!active) return;
      const n = ++seq;
      if (document.hidden) {
        setCount(null);
        return;
      }
      try {
        const data = await rpc<{ unread: number }>(
          scope,
          {
            action: 'notifications',
            payload: { action: 'badge' },
          },
          3500,
        );
        if (active && seq === n) setCount(data.unread);
      } catch (error) {
        if (active && seq === n) {
          setCount(null);
          if (['401', '403'].includes((error as Error).message)) active = false;
        }
      }
    }
    void check();
    const timer = setInterval(check, 4000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      active = false;
      document.removeEventListener('visibilitychange', check);
    };
  }, [scope]);
  return (
    <a data-inbox className="dashboard-action" href="/dashboard/notifications">
      {t('联系通知', 'Contact inbox')}
      {count === null ? ' · —' : count > 0 ? ' · ' + count : ''}
    </a>
  );
}
