import { useEffect, useRef } from 'react';

/** Coming back from a product with the browser's Back button returns to the same spot of the long shop page. */
const spot = { path: '', y: 0, shown: 0 };
let poppedAt = 0;
if (typeof window !== 'undefined') window.addEventListener('popstate', () => { poppedAt = Date.now(); });

export const rememberStoreSpot = (shown: number) => {
  spot.path = window.location.pathname; spot.y = window.scrollY; spot.shown = shown;
};

/** How many products were shown when the shopper left, if they are coming back now. */
export const returningCount = () => (Date.now() - poppedAt < 1500 && spot.path === window.location.pathname ? spot.shown : 0);

export const useRestoreStoreSpot = (ready: boolean) => {
  const back = useRef(returningCount() > 0);
  useEffect(() => {
    if (!ready || !back.current) return;
    back.current = false;
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top: spot.y, behavior: 'instant' as ScrollBehavior })));
  }, [ready]);
};
