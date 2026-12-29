import { useEffect, useState } from 'react';

export interface VisualViewportMetrics {
  height: number | null;
  offsetTop: number;
  keyboardOpen: boolean;
}

/**
 * Tracks window.visualViewport height and offsetTop so fixed drawers/modals
 * shrink cleanly above the iOS/Android virtual keyboard and remain scrollable.
 */
export function useVisualViewport(active: boolean): VisualViewportMetrics {
  const [metrics, setMetrics] = useState<VisualViewportMetrics>({
    height: null,
    offsetTop: 0,
    keyboardOpen: false,
  });

  useEffect(() => {
    if (!active) {
      setMetrics({ height: null, offsetTop: 0, keyboardOpen: false });
      return;
    }

    const update = () => {
      const vv = window.visualViewport;
      if (!vv) {
        setMetrics({ height: window.innerHeight, offsetTop: 0, keyboardOpen: false });
        return;
      }
      const height = Math.round(vv.height);
      const offsetTop = Math.max(0, Math.round(vv.offsetTop));
      const keyboardOpen = window.innerHeight - vv.height > 110;
      setMetrics((prev) =>
        prev.height === height &&
        prev.offsetTop === offsetTop &&
        prev.keyboardOpen === keyboardOpen
          ? prev
          : { height, offsetTop, keyboardOpen },
      );
    };

    update();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);

    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, [active]);

  return metrics;
}
