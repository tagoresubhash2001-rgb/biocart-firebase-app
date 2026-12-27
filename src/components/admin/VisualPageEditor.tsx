import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle, ArrowDown, ArrowLeft, ArrowUp, Copy, ExternalLink, Eye, EyeOff, Globe, Layers, Monitor, Plus,
  Save, Settings2, Sliders, Smartphone, Tablet, Trash2, X,
} from 'lucide-react';
import type { CMSPage, PageSection, SectionType } from '../../types/cms';
import { AdminService } from '../../services/AdminService';
import { useApp } from '../../context/AppContext';
import {
  BLOCK_TYPES, DESIGNED_PAGES, PREVIEW_PARAM, blockLabel, newSection, normalizeSections, writePreview,
} from '../../utils/cmsSections';
import { SectionEditor } from './SectionEditor';

interface VisualPageEditorProps {
  /** The page with its saved draft, if there is one, already in place. */
  page: CMSPage;
  /** Its own sections have been published before. */
  customised: boolean;
  onBack: () => void;
  onPageUpdated: (page: CMSPage) => void;
}

type View = 'sections' | 'edit' | 'settings' | 'preview';
const DEVICES = { desktop: 1280, tablet: 820, mobile: 390 } as const;
type Device = keyof typeof DEVICES;

const iconButton = 'w-10 h-10 lg:w-8 lg:h-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-25 disabled:pointer-events-none';
const field = 'w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-emerald-600';

/** The real site in a frame of the chosen width, showing the page as it is in the editor now. */
const SitePreview: React.FC<{ page: CMSPage; device: Device }> = ({ page, device }) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(0);
  const [frameKey, setFrameKey] = useState(0);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const watch = new ResizeObserver(() => setBoxWidth(box.clientWidth));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    writePreview(page);
    setFrameKey((k) => k + 1);
  }, [page]);
  const width = DEVICES[device];
  const scale = boxWidth ? Math.min(1, boxWidth / width) : 1;
  const height = 720;
  const path = page.id === 'home' ? '/' : `/${page.slug}`;
  return (
    <div ref={boxRef} className="w-full overflow-hidden" id="page-preview">
      {boxWidth > 0 && frameKey > 0 && (
        <div className="mx-auto rounded-xl overflow-hidden border border-slate-300 shadow-lg bg-white" style={{ width: width * scale, height }}>
          <iframe
            key={frameKey}
            src={`${path}?${PREVIEW_PARAM}=${encodeURIComponent(page.id)}`}
            title={`Preview of ${page.title}`}
            style={{ width, height: height / scale, transform: `scale(${scale})`, transformOrigin: '0 0', border: 0 }}
          />
        </div>
      )}
    </div>
  );
};

export const VisualPageEditor: React.FC<VisualPageEditorProps> = ({ page, customised, onBack, onPageUpdated }) => {
  const { addToast } = useApp();
  const [sections, setSections] = useState<PageSection[]>(() => normalizeSections(page.sections));
  const [title, setTitle] = useState(page.title);
  const [description, setDescription] = useState(page.description || '');
  const [seo, setSeo] = useState<NonNullable<CMSPage['seo']>>(page.seo || {});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [view, setView] = useState<View>('sections');
  const [device, setDevice] = useState<Device>(() => (window.innerWidth < 768 ? 'mobile' : 'desktop'));
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<'' | 'draft' | 'publish'>('');
  const [changed, setChanged] = useState(false);
  const [previewPage, setPreviewPage] = useState<CMSPage | null>(null);
  const active = sections.find((s) => s.id === activeId) || sections[0];

  // Closing the tab with unsaved work asks first.
  useEffect(() => {
    if (!changed) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [changed]);

  const current = (): CMSPage => ({ ...page, title: title.trim() || page.title, description, seo, sections });

  const change = (next: PageSection[]) => {
    setSections(next.map((s, i) => ({ ...s, order: i + 1 })));
    setChanged(true);
  };

  const open = (next: View) => {
    if (next === 'preview') setPreviewPage(current());
    setView(next);
  };

  const move = (index: number, by: number) => {
    const next = [...sections];
    const [moved] = next.splice(index, 1);
    next.splice(index + by, 0, moved);
    change(next);
  };

  const add = (type: SectionType) => {
    const section = newSection(type, sections.length + 1, title);
    change([...sections, section]);
    setActiveId(section.id);
    setAdding(false);
    setView('edit');
  };

  const duplicate = (index: number) => {
    const copy: PageSection = JSON.parse(JSON.stringify(sections[index]));
    copy.id = `${copy.type}-${Date.now()}`;
    copy.title = `${copy.title || blockLabel(copy.type)} (Copy)`;
    change([...sections.slice(0, index + 1), copy, ...sections.slice(index + 1)]);
    setActiveId(copy.id);
  };

  const remove = (section: PageSection) => {
    if (sections.length <= 1) {
      addToast('A page needs at least one section. Hide it instead.', 'warning');
      return;
    }
    if (!window.confirm(`Remove "${section.title || blockLabel(section.type)}" from this page?`)) return;
    change(sections.filter((s) => s.id !== section.id));
  };

  const saveDraft = async () => {
    setBusy('draft');
    try {
      const next = current();
      await AdminService.savePageDraft(page.id, { title: next.title, description, sections, seo });
      onPageUpdated({ ...next, hasDraft: true });
      setChanged(false);
      addToast('Draft saved. The live site has not changed.', 'success');
    } catch (err: any) {
      console.error('Page draft was not saved:', err);
      addToast(err?.message || 'The draft was not saved. Please try again.', 'error');
    } finally {
      setBusy('');
    }
  };

  const publish = async () => {
    if (!sections.some((s) => s.enabled)) {
      addToast('Every section is hidden, so the page would be empty. Show at least one.', 'warning');
      return;
    }
    setBusy('publish');
    try {
      const next = current();
      await AdminService.publishPageCMS(page.id, next);
      onPageUpdated({ ...next, hasDraft: false, status: 'published' });
      setChanged(false);
      addToast(`"${next.title}" is live now.`, 'success');
    } catch (err: any) {
      console.error('Page was not published:', err);
      addToast(err?.message || 'The page was not published. Please try again.', 'error');
    } finally {
      setBusy('');
    }
  };

  const tab = (id: View, label: string, Icon: React.ElementType, extra = '') => (
    <button
      type="button"
      onClick={() => open(id)}
      aria-pressed={view === id}
      className={`${extra} flex-1 lg:flex-none min-h-11 px-2 sm:px-4 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 ${
        view === id ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
    >
      <Icon className="w-4 h-4 hidden sm:block" />{label}
    </button>
  );

  return (
    <div className="space-y-4 animate-fade-in" id="page-editor">
      <header className="bg-white rounded-2xl border border-slate-200 shadow-sm p-3 md:p-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => { if (!changed || window.confirm('Your changes are not saved. Leave anyway?')) onBack(); }}
          className="w-11 h-11 inline-flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-lg shrink-0"
          aria-label="Back to all pages"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="font-bold text-slate-900 text-base truncate">{title}</h2>
          <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2">
            <a href={page.id === 'home' ? '/' : `/${page.slug}`} target="_blank" rel="noopener noreferrer" className="font-mono hover:text-emerald-700 inline-flex items-center gap-1">
              /{page.id === 'home' ? '' : page.slug}<ExternalLink className="w-3 h-3" />
            </a>
            <span className={page.status === 'published' ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
              {page.status === 'published' ? 'Live' : 'Not on the site'}
            </span>
            {changed ? <span className="text-rose-600 font-bold">Unsaved changes</span>
              : page.hasDraft && <span className="text-blue-700 font-bold">Draft saved, not published</span>}
          </p>
        </div>
        <div className="flex gap-2 w-full sm:w-auto">
          <button
            type="button" data-need="edit" onClick={saveDraft} disabled={busy !== ''} id="page-save-draft"
            className="flex-1 sm:flex-none min-h-11 px-4 text-xs font-bold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Save className="w-4 h-4" />{busy === 'draft' ? 'Saving...' : 'Save draft'}
          </button>
          <button
            type="button" data-need="edit" onClick={publish} disabled={busy !== ''} id="page-publish"
            className="flex-1 sm:flex-none min-h-11 px-4 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Globe className="w-4 h-4" />{busy === 'publish' ? 'Publishing...' : 'Publish'}
          </button>
        </div>
      </header>

      {DESIGNED_PAGES[page.id] && !customised && (
        <p className="flex gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3">
          <AlertCircle className="w-4 h-4 shrink-0" />{DESIGNED_PAGES[page.id]}
        </p>
      )}

      <nav className="flex gap-1 bg-slate-200/70 p-1 rounded-xl lg:w-fit" aria-label="Page editor">
        {tab('sections', 'Sections', Layers, 'lg:hidden')}
        {tab('edit', 'Edit', Sliders)}
        {tab('settings', 'Page settings', Settings2)}
        {tab('preview', 'Preview', Eye)}
      </nav>

      <div className="lg:grid lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-4 lg:items-start">
        <aside className={`${view === 'sections' ? '' : 'hidden'} lg:block bg-white rounded-2xl border border-slate-200 shadow-sm p-3 space-y-2`} id="page-sections">
          <button
            type="button" data-need="edit" onClick={() => setAdding((v) => !v)} aria-expanded={adding} id="page-add-block"
            className="w-full min-h-11 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5"
          >
            {adding ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}{adding ? 'Close' : 'Add block'}
          </button>
          {adding && (
            <div className="grid grid-cols-2 gap-1.5 p-2 bg-slate-50 rounded-xl border border-slate-200" id="page-block-list">
              {BLOCK_TYPES.map((b) => (
                <button
                  key={b.type} type="button" onClick={() => add(b.type)}
                  className="min-h-11 px-2 text-left text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:border-emerald-500 hover:text-emerald-700"
                >
                  {b.label}
                </button>
              ))}
            </div>
          )}
          {sections.map((sec, index) => {
            const isActive = active?.id === sec.id;
            return (
              <div key={sec.id} className={`rounded-xl border ${isActive ? 'border-emerald-500 bg-emerald-50/50' : 'border-slate-200 bg-slate-50'}`}>
                <button type="button" onClick={() => { setActiveId(sec.id); setView('edit'); }} className={`w-full min-h-11 px-3 pt-2 text-left flex items-center gap-2.5 ${sec.enabled ? '' : 'opacity-50'}`}>
                  <span className="w-5 h-5 rounded-full bg-slate-200 text-slate-600 font-bold text-[10px] flex items-center justify-center shrink-0">{index + 1}</span>
                  <span className="min-w-0">
                    <span className={`block text-xs font-bold truncate ${isActive ? 'text-emerald-800' : 'text-slate-800'}`}>{sec.title || blockLabel(sec.type)}</span>
                    <span className="block text-[11px] text-slate-500">{blockLabel(sec.type)}{sec.enabled ? '' : ' (hidden)'}</span>
                  </span>
                </button>
                <div className="flex items-center justify-between lg:justify-end lg:gap-1 px-1 pb-1" data-need="edit">
                  <button type="button" className={iconButton} onClick={() => move(index, -1)} disabled={index === 0} aria-label="Move up" title="Move up"><ArrowUp className="w-4 h-4" /></button>
                  <button type="button" className={iconButton} onClick={() => move(index, 1)} disabled={index === sections.length - 1} aria-label="Move down" title="Move down"><ArrowDown className="w-4 h-4" /></button>
                  <button
                    type="button" className={iconButton} aria-label={sec.enabled ? 'Hide section' : 'Show section'} title={sec.enabled ? 'Hide section' : 'Show section'}
                    onClick={() => change(sections.map((s) => (s.id === sec.id ? { ...s, enabled: !s.enabled } : s)))}
                  >
                    {sec.enabled ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4 text-amber-600" />}
                  </button>
                  <button type="button" className={iconButton} onClick={() => duplicate(index)} aria-label="Duplicate section" title="Duplicate section"><Copy className="w-4 h-4" /></button>
                  <button type="button" className={`${iconButton} hover:text-rose-600 hover:bg-rose-50`} onClick={() => remove(sec)} aria-label="Remove section" title="Remove section"><Trash2 className="w-4 h-4" /></button>
                </div>
              </div>
            );
          })}
        </aside>

        <main className={`${view === 'sections' ? 'hidden' : ''} lg:block min-w-0`}>
          {view === 'preview' && previewPage ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex gap-1 bg-slate-200/70 p-1 rounded-xl">
                  {([['desktop', Monitor], ['tablet', Tablet], ['mobile', Smartphone]] as const).map(([id, Icon]) => (
                    <button
                      key={id} type="button" onClick={() => setDevice(id)} aria-pressed={device === id} aria-label={`${id} preview`}
                      className={`w-11 h-11 inline-flex items-center justify-center rounded-lg ${device === id ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500'}`}
                    >
                      <Icon className="w-4 h-4" />
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-500">Your changes on the real page. Visitors do not see them until you publish.</p>
              </div>
              <SitePreview page={previewPage} device={device} />
            </div>
          ) : view === 'settings' ? (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 md:p-6 space-y-4" id="page-settings">
              <h3 className="text-lg font-bold text-slate-900">Page settings</h3>
              {([
                ['Page title', title, setTitle, 'Shown in the page list and as the page name.'],
                ['Short description', description, setDescription, 'A note about what this page is for.'],
                ['Google title', seo.title || '', (v: string) => setSeo({ ...seo, title: v }), 'The blue link text in Google. Leave empty to use the page title.'],
                ['Google description', seo.description || '', (v: string) => setSeo({ ...seo, description: v }), 'The text under the link in Google. About 150 letters works best.'],
              ] as [string, string, (v: string) => void, string][]).map(([label, value, set, help]) => (
                <label key={label} className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">{label}</span>
                  <input type="text" value={value} onChange={(e) => { set(e.target.value); setChanged(true); }} className={field} />
                  <span className="block text-[11px] text-slate-500">{help}</span>
                </label>
              ))}
            </div>
          ) : active && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 md:p-6 space-y-6 min-w-0" id="section-editor">
              <div className="border-b border-slate-200 pb-4 flex justify-between items-start gap-3">
                <div className="min-w-0">
                  <h3 className="text-lg font-bold text-slate-900 truncate">{active.title || blockLabel(active.type)}</h3>
                  <p className="text-xs text-slate-500">{blockLabel(active.type)}</p>
                </div>
                <span className={`text-xs px-2.5 py-1 rounded-full font-bold shrink-0 ${active.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                  {active.enabled ? 'Visible' : 'Hidden'}
                </span>
              </div>
              <SectionEditor
                key={active.id}
                section={active}
                onChange={(updated) => { setSections((list) => list.map((s) => (s.id === updated.id ? updated : s))); setChanged(true); }}
              />
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
