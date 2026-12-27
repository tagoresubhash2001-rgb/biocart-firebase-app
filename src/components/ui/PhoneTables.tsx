import { useEffect } from 'react';

// Up to 1279px the side menu leaves too little room for the wide tables (also a phone in "Desktop site" mode, 980px).
const PHONE = '(max-width: 1279px)';

/**
 * On a phone or a small screen the admin and vendor tables are shown as cards (see `.panel table` in index.css), so nothing
 * has to be scrolled sideways. Each value needs its column name for that, which is copied from the table head here.
 */
function labelCells() {
  document.querySelectorAll<HTMLTableElement>('.panel table:not([data-keep-table])').forEach((table) => {
    const heads = Array.from(table.tHead?.rows[table.tHead.rows.length - 1]?.cells || []).map((th) => th.textContent?.trim() || '');
    if (!heads.length) return;
    for (const body of Array.from(table.tBodies)) {
      for (const row of Array.from(body.rows)) {
        let column = 0;
        for (const cell of Array.from(row.cells)) {
          const label = cell.colSpan > 1 ? '' : heads[column] || '';
          if (cell.dataset.label !== label) cell.dataset.label = label;
          column += cell.colSpan;
        }
      }
    }
  });
}

export const PhoneTables: React.FC = () => {
  useEffect(() => {
    const phone = window.matchMedia(PHONE);
    let frame = 0;
    const later = () => {
      if (phone.matches && !frame) frame = requestAnimationFrame(() => { frame = 0; labelCells(); });
    };
    const watch = new MutationObserver(later);
    watch.observe(document.body, { childList: true, subtree: true });
    phone.addEventListener('change', later);
    later();
    return () => {
      watch.disconnect();
      phone.removeEventListener('change', later);
      cancelAnimationFrame(frame);
    };
  }, []);
  return null;
};
