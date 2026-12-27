import DOMPurify from 'dompurify';

/** Page text typed in the admin editor, made safe to show: no scripts, event handlers or hidden frames. */
export const safeHtml = (html: unknown): string =>
  DOMPurify.sanitize(String(html ?? ''), { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select'], FORBID_ATTR: ['style'] });
