'use client';
import { useEffect } from 'react';
import { useText } from './shared';
export function useUnsaved(dirty: boolean) {
  const t = useText();
  useEffect(() => {
    if (!dirty) return;
    const leaving = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    const navigate = (e: MouseEvent) => {
      const link =
        e.target instanceof Element
          ? e.target.closest<HTMLAnchorElement>('a[href]')
          : null;
      if (
        !link ||
        link.target === '_blank' ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.altKey ||
        e.button !== 0 ||
        e.defaultPrevented
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      if (
        !window.confirm(t('修改未保存，确定离开？', 'Discard unsaved changes?'))
      )
        return;
      // This navigation already has consent. Keep the browser guard for reload/close.
      window.removeEventListener('beforeunload', leaving);
      location.assign(link.href);
    };
    window.addEventListener('beforeunload', leaving);
    document.addEventListener('click', navigate, true);
    return () => {
      window.removeEventListener('beforeunload', leaving);
      document.removeEventListener('click', navigate, true);
    };
  }, [dirty, t]);
}
