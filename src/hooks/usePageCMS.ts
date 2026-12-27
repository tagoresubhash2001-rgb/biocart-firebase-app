import { useState, useEffect } from 'react';
import { db } from '../config/firebase';
import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import type { CMSPage } from '../types/cms';
import { builtInPage, mergePage, readPreview } from '../utils/cmsSections';

interface PageState {
  /** The page to show: the published version, else the built-in one. */
  cmsData: (CMSPage & Record<string, any>) | null;
  /** An admin has published this page, so its own sections are shown instead of the built-in design. */
  customised: boolean;
  /** Taken off the site by an admin. */
  hidden: boolean;
  loading: boolean;
}

/** One page of the site by id or web address. New pages are found by their address, whatever their record id is. */
export const usePageCMS = (idOrSlug: string): PageState => {
  const [state, setState] = useState<PageState>({ cmsData: null, customised: false, hidden: false, loading: true });

  useEffect(() => {
    if (!idOrSlug) {
      setState({ cmsData: null, customised: false, hidden: false, loading: false });
      return;
    }
    const preview = readPreview(idOrSlug);
    if (preview) {
      setState({ cmsData: preview, customised: true, hidden: false, loading: false });
      return;
    }
    const initial = builtInPage(idOrSlug);
    const fallback = mergePage(initial, null);
    setState({ cmsData: fallback, customised: false, hidden: false, loading: true });
    const show = (stored: any | null) => {
      const hidden = stored?.status === 'draft';
      setState({
        cmsData: mergePage(initial, stored) as any,
        customised: !hidden && Array.isArray(stored?.sections) && stored.sections.length > 0,
        hidden,
        loading: false,
      });
    };
    const failed = (err: any) => {
      // Visitors may not read a page that is off the site.
      if (initial && err?.code === 'permission-denied') setState({ cmsData: fallback, customised: false, hidden: true, loading: false });
      else {
        console.warn('Page could not be loaded:', idOrSlug, err);
        setState({ cmsData: fallback, customised: false, hidden: false, loading: false });
      }
    };
    return initial
      ? onSnapshot(doc(db, 'pages', initial.id), (snap) => show(snap.exists() ? { ...snap.data(), id: snap.id } : null), failed)
      : onSnapshot(
          query(collection(db, 'pages'), where('slug', '==', idOrSlug), where('status', '==', 'published'), limit(1)),
          (snap) => show(snap.empty ? null : { ...snap.docs[0].data(), id: snap.docs[0].id }),
          failed,
        );
  }, [idOrSlug]);

  return state;
};
