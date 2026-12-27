import React, { useState, useEffect, useMemo } from 'react';
import {
  FileText, Layout, Store, HelpCircle, Shield, Edit3, Plus, Search, Copy, Trash2, Eye, EyeOff, ExternalLink, RotateCcw, X,
} from 'lucide-react';
import type { CMSPage } from '../../types/cms';
import { INITIAL_CMS_PAGES } from '../../data/initialCMSPages';
import { AdminService } from '../../services/AdminService';
import { VisualPageEditor } from './VisualPageEditor';
import { useApp } from '../../context/AppContext';
import { cleanSlug, freeSlug, isBuiltInPage, mergePage, newSection, slugProblem } from '../../utils/cmsSections';

/** Old shop category records live in the same collection and are not pages. */
const isShopCategory = (p: any) =>
  p.category === 'Shop' || String(p.id).startsWith('cat-') ||
  ['organic-fertilizers', 'coir-potting-mix', 'plant-care-solutions', 'organic-seeds', 'gardening-gear', 'healthy-living', 'potting-mix', 'plant-care', 'seeds'].includes(p.slug);

const ALWAYS_LIVE = ['home', 'shop-catalog'];
const pagePath = (page: CMSPage) => (page.id === 'home' ? '/' : `/${page.slug}`);

export const AdminPages: React.FC = () => {
  const { addToast } = useApp();
  const [stored, setStored] = useState<any[]>([]);
  const [drafts, setDrafts] = useState<Record<string, any>>({});
  const [loaded, setLoaded] = useState(false);
  const [editingPage, setEditingPage] = useState<CMSPage | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | 'published' | 'draft'>('All');

  // New Page Modal
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [slugTyped, setSlugTyped] = useState(false);
  const [newCategory, setNewCategory] = useState<NonNullable<CMSPage['category']>>('Custom');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const unsubPages = AdminService.subscribeToPages((list) => {
      setStored(list.filter((p) => !isShopCategory(p)));
      setLoaded(true);
    });
    const unsubDrafts = AdminService.subscribeToPageDrafts(setDrafts);
    return () => {
      unsubPages();
      unsubDrafts();
    };
  }, []);

  /** Built-in pages with their published version on top, then the pages made here. */
  const pages = useMemo<CMSPage[]>(() => {
    const own = (id: string) => stored.find((p) => p.id === id);
    const list = [
      ...INITIAL_CMS_PAGES.map((initial) => mergePage(initial, own(initial.id))!),
      ...stored.filter((p) => !isBuiltInPage(p.id)).map((p) => mergePage(undefined, p)!),
    ];
    return list.map((p) => ({ ...p, hasDraft: Boolean(drafts[p.id]) || Boolean(p.draftSections?.length) }));
  }, [stored, drafts]);

  /** This page's own sections have been published, so they are what the site shows. */
  const isCustomised = (page: CMSPage) => Boolean(stored.find((p) => p.id === page.id)?.sections?.length);

  const handleOpenEditor = (page: CMSPage) => {
    const draft = drafts[page.id] || (page.draftSections?.length ? { sections: mergePage({ ...page, sections: [] }, { sections: page.draftSections })!.sections } : null);
    setEditingPage(draft ? { ...page, ...draft, id: page.id, slug: page.slug, status: page.status } : page);
  };

  const handleTogglePublish = async (page: CMSPage, e: React.MouseEvent) => {
    e.stopPropagation();
    if (page.status === 'published' && ALWAYS_LIVE.includes(page.id)) {
      addToast('The Home and Shop pages always stay on the site.', 'info');
      return;
    }
    const next = page.status === 'published' ? 'draft' : 'published';
    if (next === 'draft' && !window.confirm(`Take "${page.title}" off the site? You can put it back at any time.`)) return;
    try {
      await AdminService.setPageStatus(page, next);
      addToast(next === 'published' ? `"${page.title}" is live now.` : `"${page.title}" is off the site.`, 'success');
    } catch (err: any) {
      console.error(err);
      addToast(err.message || 'The page was not changed. Please try again.', 'error');
    }
  };

  /** Creates a page that is not on the site yet and opens it. */
  const createPage = async (page: CMSPage) => {
    await AdminService.createPageCMS(page);
    setEditingPage(page);
  };

  const handleDuplicatePage = async (page: CMSPage, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const slug = freeSlug(`${page.slug}-copy`, pages);
      const now = new Date().toISOString();
      await createPage({
        id: slug, slug, title: `${page.title} (Copy)`, description: page.description || '', category: 'Custom', template: 'standard',
        status: 'draft', seo: {}, sectionsVersion: page.sectionsVersion, createdAt: now, updatedAt: now,
        sections: page.sections.map((s, i) => ({ ...s, id: `${s.type}-${Date.now()}-${i}` })),
      });
      addToast(`Copied to /${slug}. It is not on the site until you publish it.`, 'success');
    } catch (err: any) {
      console.error(err);
      addToast(err.message || 'The page was not copied. Please try again.', 'error');
    }
  };

  const handleDeletePage = async (page: CMSPage, e: React.MouseEvent) => {
    e.stopPropagation();
    const builtIn = isBuiltInPage(page.id);
    if (!window.confirm(builtIn
      ? `Bring back the original "${page.title}"? Your own version of this page and its draft will be removed for good.`
      : `Delete "${page.title}"? This can't be undone.`)) return;
    try {
      await AdminService.deletePageCMS(page.id);
      addToast(builtIn ? `"${page.title}" is back to the original.` : `Deleted "${page.title}".`, 'success');
    } catch (err: any) {
      console.error(err);
      addToast(err.message || 'The page was not deleted. Please try again.', 'error');
    }
  };

  const handleCreatePage = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    const slug = cleanSlug(newSlug);
    const problem = title ? slugProblem(slug, pages) : 'Type a title for the page.';
    if (problem) {
      addToast(problem, 'error');
      return;
    }
    setCreating(true);
    try {
      const now = new Date().toISOString();
      const text = newSection('rich_text', 2, title);
      await createPage({
        id: slug, slug, title, category: newCategory, template: 'standard', status: 'draft', sectionsVersion: 2, createdAt: now, updatedAt: now,
        sections: [newSection('hero', 1, title), { ...text, title: 'Main content', data: { title: '', content: '<p>Write your text here.</p>' } }],
      });
      setIsCreateModalOpen(false);
      setNewTitle('');
      setNewSlug('');
      setSlugTyped(false);
      addToast(`"${title}" is ready to edit. Publish it when you are done.`, 'success');
    } catch (err: any) {
      console.error(err);
      addToast(err.message || 'The page was not created. Please try again.', 'error');
    } finally {
      setCreating(false);
    }
  };

  // Filtering
  const filteredPages = pages.filter((p) => {
    const matchesSearch = 
      p.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.slug.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (p.description && p.description.toLowerCase().includes(searchQuery.toLowerCase()));
    
    const matchesCategory = categoryFilter === 'All' || p.category === categoryFilter;
    const matchesStatus = statusFilter === 'All' || p.status === statusFilter;

    return matchesSearch && matchesCategory && matchesStatus;
  });

  // If a page is being edited in the visual editor
  if (editingPage) {
    return (
      <VisualPageEditor
        page={editingPage}
        customised={isCustomised(editingPage)}
        onBack={() => setEditingPage(null)}
        onPageUpdated={setEditingPage}
      />
    );
  }

  const getCategoryIcon = (category?: string) => {
    switch (category) {
      case 'Navigation': return Layout;
      case 'Shop': return Store;
      case 'Support': return HelpCircle;
      case 'Legal': return Shield;
      default: return FileText;
    }
  };

  const action = 'w-11 h-11 lg:w-9 lg:h-9 inline-flex items-center justify-center text-slate-600 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors';

  return (
    <div className="space-y-6">
      {/* Top Banner / Header */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[11px] font-mono uppercase px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
              Pages
            </span>
            <span className="text-xs text-slate-400 font-medium">
              {pages.length} pages
            </span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            Page Management
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Edit the text, pictures and sections of every page. The logo, phone, email, address and social links are in Settings.
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <button
            data-need="edit" onClick={() => setIsCreateModalOpen(true)}
            className="w-full md:w-auto justify-center min-h-11 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-xl shadow-md shadow-emerald-900/20 transition-all flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            Add New Page
          </button>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex-1 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search pages by title, slug, or keywords..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Category Tabs */}
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200 text-xs">
            {['All', 'Navigation', 'Support', 'Legal', 'Custom'].map((cat) => (
              <button
                key={cat}
                onClick={() => setCategoryFilter(cat)}
                className={`px-3 py-2 md:py-1 rounded-md font-medium transition-all ${
                  categoryFilter === cat
                    ? 'bg-white text-slate-900 shadow-sm font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Status Tabs */}
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200 text-xs">
            {(['All', 'published', 'draft'] as const).map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-2 md:py-1 rounded-md capitalize font-medium transition-all ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-sm font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'All' ? 'All' : st === 'published' ? 'Live' : 'Not live'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Pages: cards on a phone, columns on a wide screen */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm divide-y divide-slate-100" id="page-list">
        {filteredPages.length === 0 && (
          <div className="py-12 text-center">
            <FileText className="w-10 h-10 text-slate-300 mx-auto mb-2" />
            <p className="font-medium text-slate-700 text-sm">{loaded ? 'No pages found' : 'Loading pages...'}</p>
            {loaded && <p className="text-xs text-slate-500 mt-1">Try clearing your search or filters.</p>}
          </div>
        )}
        {filteredPages.map((page) => {
          const CategoryIcon = getCategoryIcon(page.category);
          const isPublished = page.status === 'published';
          const builtIn = isBuiltInPage(page.id);
          const shown = page.sections.filter((s) => s.enabled).length;
          return (
            <div key={page.id} data-page-id={page.id} className="p-4 md:px-6 flex flex-col lg:flex-row lg:items-center gap-3 hover:bg-slate-50/80">
              <button type="button" onClick={() => handleOpenEditor(page)} className="flex items-start gap-3 min-w-0 flex-1 text-left group">
                <span className="p-2 rounded-xl bg-slate-100 text-slate-600 group-hover:bg-emerald-50 group-hover:text-emerald-700 shrink-0">
                  <CategoryIcon className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-x-2">
                    <span className="font-semibold text-sm text-slate-900 group-hover:text-emerald-600">{page.title}</span>
                    {page.hasDraft && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">Draft not published</span>
                    )}
                  </span>
                  <span className="block text-xs font-mono text-slate-500 break-all">{pagePath(page)}</span>
                  <span className="block text-[11px] text-slate-500 mt-0.5">
                    {page.category || 'Custom'}, {shown} of {page.sections.length} sections shown
                    {stored.some((p) => p.id === page.id) && page.updatedAt ? `, changed ${new Date(page.updatedAt).toLocaleDateString('en-IN')}` : ''}
                  </span>
                </span>
              </button>
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button" data-lock="edit" onClick={(e) => handleTogglePublish(page, e)}
                  title={isPublished ? 'Take this page off the site' : 'Put this page on the site'}
                  className={`min-h-10 px-3 mr-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 border ${
                    isPublished ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}
                >
                  {isPublished ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  {isPublished ? 'Live' : 'Not live'}
                </button>
                <button type="button" onClick={() => handleOpenEditor(page)} className={action} title="Edit page" aria-label="Edit page"><Edit3 className="w-4 h-4" /></button>
                <button type="button" data-need="edit" onClick={(e) => handleDuplicatePage(page, e)} className={action} title="Copy page" aria-label="Copy page"><Copy className="w-4 h-4" /></button>
                <a href={pagePath(page)} target="_blank" rel="noopener noreferrer" className={action} title="Open on the site" aria-label="Open on the site"><ExternalLink className="w-4 h-4" /></a>
                {(!builtIn || isCustomised(page)) && (
                  <button
                    type="button" data-need="full" onClick={(e) => handleDeletePage(page, e)} className={`${action} hover:text-rose-600 hover:bg-rose-50`}
                    title={builtIn ? 'Bring back the original page' : 'Delete page'} aria-label={builtIn ? 'Bring back the original page' : 'Delete page'}
                  >
                    {builtIn ? <RotateCcw className="w-4 h-4" /> : <Trash2 className="w-4 h-4" />}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Create New Page Modal */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-emerald-600" />
                <h3 className="font-bold text-slate-900">Add New Page</h3>
              </div>
              <button
                onClick={() => setIsCreateModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreatePage} className="space-y-4 mt-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Page Title *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Regenerative Farming Guide"
                  value={newTitle}
                  onChange={(e) => {
                    setNewTitle(e.target.value);
                    if (!slugTyped) setNewSlug(cleanSlug(e.target.value));
                  }}
                  className="w-full text-xs p-3 border border-slate-200 rounded-lg focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Web address *</label>
                <div className="flex items-center">
                  <span className="px-3 py-2.5 bg-slate-100 text-slate-500 text-xs border border-r-0 border-slate-200 rounded-l-lg font-mono">
                    /
                  </span>
                  <input
                    type="text"
                    required
                    placeholder="farming-guide"
                    value={newSlug}
                    onChange={(e) => { setNewSlug(e.target.value); setSlugTyped(true); }}
                    onBlur={() => setNewSlug((v) => cleanSlug(v))}
                    className="w-full text-xs p-3 border border-slate-200 rounded-r-lg font-mono focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as any)}
                  className="w-full text-xs p-3 border border-slate-200 rounded-lg focus:border-emerald-500 focus:outline-none bg-white"
                >
                  <option value="Navigation">Navigation</option>
                  <option value="Support">Support</option>
                  <option value="Legal">Legal</option>
                  <option value="Custom">Custom</option>
                </select>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg flex items-center gap-1.5 shadow"
                >
                  <Plus className="w-4 h-4" />
                  {creating ? 'Creating...' : 'Create and edit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};

export default AdminPages;
