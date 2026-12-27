import { useApp } from '../context/AppContext';

/** Opens a link typed in the page editor: "#shop", "/shop", "shop" stay on the site, web links leave it. */
export const useGoTo = () => {
  const { setTab } = useApp();
  return (link: unknown, fallback = 'shop') => {
    const to = String(link || '').trim() || fallback;
    if (/^(https?:|mailto:|tel:)/i.test(to)) {
      window.location.href = to;
      return;
    }
    const tab = to.replace(/^[/#]+/, '').split(/[?#]/)[0];
    // Anything else with a scheme (such as javascript:) is not a page of the site.
    if (!/^[a-z0-9-]*$/i.test(tab)) return;
    setTab(tab || 'home');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
};
