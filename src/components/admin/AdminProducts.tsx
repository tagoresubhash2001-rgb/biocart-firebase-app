import React, { useState, useEffect, useRef } from 'react';
import { AdminService } from '../../services/AdminService';
import { StorageService } from '../../services/StorageService';
import { Product, CategoryItem, VendorItem } from '../../types';
import { useAuth } from '../../contexts/AuthContext';
import { useApp } from '../../context/AppContext';
import { ParcelFields, hasParcelDetails } from '../ui/ParcelFields';
import { QuantityFields } from '../ui/QuantityFields';
import { SizePriceFields } from '../ui/SizePriceFields';
import { withSizeFields } from '../../utils/productSizes';
import { formatQuantity, buildSeoTitle, buildSeoDescription } from '../../utils/productText';
import { 
  Package, 
  Plus, 
  Search, 
  Edit3, 
  Trash2, 
  Check, 
  X, 
  Star, 
  Eye, 
  EyeOff, 
  Sparkles, 
  RefreshCw,
  Image as ImageIcon
} from 'lucide-react';
import { ProductPhotoTheme, ProductPhotoThemeHandle } from '../ui/ProductPhotoTheme';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../config/firebase';

export const AdminProducts: React.FC = () => {
  const { userProfile } = useAuth();
  const { addToast } = useApp();

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [vendors, setVendors] = useState<VendorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [editingProduct, setEditingProduct] = useState<Partial<Product> | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const photoThemeRef = useRef<ProductPhotoThemeHandle>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  useEffect(() => {
    setLoading(true);
    setError(null);

    const unsubProducts = AdminService.subscribeToProducts(
      (list) => {
        setProducts(list);
        setLoading(false);
        setError(null);
      },
      (err) => {
        console.error('AdminProducts subscription error:', err);
        setError(err.message || 'Failed to load products');
        setLoading(false);
      },
      true
    );
    const unsubCategories = AdminService.subscribeToCategories((list) => setCategories(list));
    const unsubVendors = AdminService.subscribeToVendors((list) => setVendors(list));

    return () => {
      unsubProducts();
      unsubCategories();
      unsubVendors();
    };
  }, []);

  const actor = {
    id: userProfile?.uid || 'admin',
    email: userProfile?.email || 'admin@biocart.com'
  };

  const handleOpenCreateModal = () => {
    setEditingProduct({
      name: '',
      category: categories[0]?.name || 'Organic Fertilizers',
      categoryId: categories[0]?.id || '',
      vendorId: vendors[0]?.id || 'biocart',
      vendorName: vendors[0]?.storeName || 'BioCart Direct',
      price: 199,
      mrp: 299,
      sku: `BC-PROD-${Date.now().toString().slice(-6)}`,
      rating: 0,
      reviewsCount: 0, // real reviews only
      image: '',
      images: [],
      shortDescription: '',
      description: '',
      features: ['100% Pure Organic', 'Bio-Enriched'],
      benefits: ['Promotes root health'],
      usageInstructions: ['Apply to topsoil once a month'],
      ingredients: ['Organic Biomass'],
      weightVariants: [],
      selectedVariant: '',
      stockStatus: 'In Stock',
      inStock: true,
      badge: 'Best Seller',
      isFeatured: true,
      isBestSeller: false,
      isNewArrival: true,
      isSponsored: false,
      homepageVisible: true,
      shopVisible: true,
      active: true,
      stockQuantity: 100
    });
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (product: Product) => {
    setEditingProduct({ ...product });
    setIsModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct || !editingProduct.name?.trim()) {
      addToast('Product name is required', 'warning');
      return;
    }
    if (!editingProduct.price || editingProduct.price <= 0) {
      addToast('Please enter a valid price', 'warning');
      return;
    }
    // New products must carry the packed weight and box size: the courier charge is worked out from them.
    if (!editingProduct.id && !hasParcelDetails(editingProduct as any)) {
      addToast('Please enter the parcel weight (grams) and the box length, width and height (cm).', 'warning');
      return;
    }

    try {
      setIsSaving(true);
      const images = await photoThemeRef.current!.finalize();
      await AdminService.saveProduct({
        ...withSizeFields(editingProduct),
        ...(images ? { image: images[0], images } : {}),
        name: editingProduct.name.trim()
      }, actor);
      addToast(`Product "${editingProduct.name}" saved successfully`, 'success');
      setIsModalOpen(false);
      setEditingProduct(null);
    } catch (err: any) {
      console.error('Error saving product in Admin:', err);
      addToast(err.message || 'Failed to save product to Firestore', 'warning');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteProduct = async (id: string) => {
    try {
      await AdminService.deleteProduct(id, actor);
      addToast('Product deleted from Firestore', 'info');
      setDeleteConfirmId(null);
    } catch (err: any) {
      addToast('Failed to delete product', 'warning');
    }
  };

  const handleToggleFlag = async (product: Product, flag: keyof Product) => {
    try {
      const updated = { ...product, [flag]: !product[flag] };
      await AdminService.saveProduct(updated, actor);
      addToast(`Updated ${product.name}`, 'success');
    } catch (err) {
      addToast('Failed to update product flag', 'warning');
    }
  };

  const handleSyncCatalog = async () => {
    try {
      setIsSyncing(true);
      const res = await AdminService.syncMasterCatalog(actor);
      addToast(`Catalog synced: ${res.products} products, ${res.categories} categories`, 'success');
    } catch (err: any) {
      console.error('Failed to sync master catalog:', err);
      addToast(err.message || 'Catalog synchronization failed', 'warning');
    } finally {
      setIsSyncing(false);
    }
  };

  const [approvalTab, setApprovalTab] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');

  const handleApproveProduct = async (product: Product) => {
    try {
      // A new seller's products stay hidden until the seller's store itself is approved (Admin → Vendors).
      const vendorId = (product as any).vendorId;
      if (vendorId && vendorId !== 'biocart') {
        const v = await getDoc(doc(db, 'vendors', vendorId));
        if (!v.exists() || !['active', 'approved'].includes(String(v.data()?.status || '').toLowerCase())) {
          addToast('This seller is not approved yet. Approve the seller in Vendors first, then approve the product.', 'warning');
          return;
        }
      }
      await AdminService.saveProduct({
        ...product,
        approvalStatus: 'approved',
        active: true,
        // A vendor-created product is saved hidden; approving it must also make it visible in the shop,
        // otherwise "approved" products never reach customers.
        shopVisible: true,
        homepageVisible: product.homepageVisible !== false || (product as any).source === 'vendor_created',
        approvedAt: new Date().toISOString()
      }, actor);
      addToast(`Product "${product.name}" approved for public storefront`, 'success');
    } catch (err: any) {
      addToast(err?.message || 'Failed to approve product', 'error');
    }
  };

  const handleRejectProduct = async (product: Product) => {
    const reason = window.prompt('Enter reason for rejecting this product:');
    if (reason === null) return;
    try {
      await AdminService.saveProduct({
        ...product,
        approvalStatus: 'rejected',
        active: false,
        rejectionReason: reason || 'Does not meet catalog standards',
        rejectedAt: new Date().toISOString()
      }, actor);
      addToast(`Product "${product.name}" marked as rejected`, 'info');
    } catch (err: any) {
      addToast(err?.message || 'Failed to reject product', 'error');
    }
  };

  const reviewChange = async (product: Product, action: 'approve' | 'reject') => {
    let feedback = '';
    if (action === 'reject') {
      const reason = window.prompt(`Why are the vendor's edits to "${product.name}" not approved? (the vendor will see this)`);
      if (reason === null) return;
      if (!reason.trim()) { addToast('Please give the vendor a reason.', 'warning'); return; }
      feedback = reason.trim();
    }
    try {
      const { httpsCallable } = await import('firebase/functions');
      const { functions } = await import('../../config/firebase');
      await httpsCallable(functions, 'reviewProductChange')({ productId: product.id, action, feedback });
      addToast(action === 'approve' ? `Changes to "${product.name}" are now live.` : `Changes to "${product.name}" rejected; vendor informed.`, action === 'approve' ? 'success' : 'info');
    } catch (err: any) {
      addToast(err?.message || 'Could not save the decision. Please try again.', 'error');
    }
  };

  const toggleSoldOut = async (product: Product) => {
    try {
      const { httpsCallable } = await import('firebase/functions');
      const { functions } = await import('../../config/firebase');
      const next = !product.soldOut;
      await httpsCallable(functions, 'setProductSoldOut')({ productId: product.id, soldOut: next });
      addToast(next ? `"${product.name}" now shows Sold out to customers.` : `"${product.name}" can be bought again.`, 'success');
    } catch (err: any) {
      addToast(err?.message || 'Could not change Sold out. Please try again.', 'error');
    }
  };

  const describeChange = (p: any) =>
    Object.entries(p.pendingChanges || {})
      .map(([k, v]) => `${k}: ${JSON.stringify(p[k] ?? '').slice(0, 60)} → ${JSON.stringify(v ?? '').slice(0, 60)}`)
      .join('\n');

  const filteredProducts = products.filter((p) => {
    const matchesSearch = p.name.toLowerCase().includes(searchQuery.toLowerCase()) || p.sku.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = selectedCategory === 'All' || p.category === selectedCategory;
    const currentApproval = (p.approvalStatus || 'approved').toLowerCase();
    const matchesApproval = approvalTab === 'all' || currentApproval === approvalTab || (approvalTab === 'pending' && (p as any).pendingChangesStatus === 'pending');
    return matchesSearch && matchesCategory && matchesApproval;
  });

  const pendingApprovalsCount = products.filter(p => (p.approvalStatus || '').toLowerCase() === 'pending' || (p as any).pendingChangesStatus === 'pending').length;

  // Products that still need a packed weight and box size (the courier charge is estimated without them).
  const missingParcel = products.filter((p) => p.active !== false && !hasParcelDetails(p as any));

  return (
    <div className="space-y-6">
      {missingParcel.length > 0 && (
        <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900" id="missing-parcel-warning">
          <p className="font-bold">
            {missingParcel.length} product{missingParcel.length === 1 ? '' : 's'} missing parcel weight or box size
          </p>
          <p className="mt-1">
            Until these are filled in, the EKART courier charge for them is estimated with 1 kg and a 10 × 10 × 10 cm box.
            Open each product, enter Weight (grams) and Length / Width / Height (cm), and save.
          </p>
          <p className="mt-1.5 text-amber-800 break-words">
            {missingParcel.slice(0, 12).map((p) => p.name).join(' · ')}
            {missingParcel.length > 12 ? ` · and ${missingParcel.length - 12} more` : ''}
          </p>
        </div>
      )}
      {/* Action Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Package className="w-5 h-5 text-emerald-400" />
            Product Catalog Management
          </h1>
          <p className="text-xs text-[#777777]">Real-time CRUD operations controlling customer shop catalog & homepage cards.</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            data-need="owner" onClick={handleSyncCatalog}
            disabled={isSyncing}
            className="px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold text-xs rounded-xl border border-emerald-200 transition-all shadow-sm flex items-center gap-2 cursor-pointer disabled:opacity-50"
            title="Synchronize master catalog with Firestore"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            {isSyncing ? 'Syncing...' : 'Sync Catalog'}
          </button>
          <button
            data-need="edit" onClick={handleOpenCreateModal}
            className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-bold rounded-xl shadow-lg shadow-emerald-950/20 flex items-center gap-2 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add New Product
          </button>
        </div>
      </div>

      {/* Approvals Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
        <button
          onClick={() => setApprovalTab('all')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            approvalTab === 'all'
              ? 'bg-slate-900 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          All Products ({products.length})
        </button>
        <button
          onClick={() => setApprovalTab('pending')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
            approvalTab === 'pending'
              ? 'bg-amber-600 text-white'
              : 'text-amber-700 bg-amber-50 hover:bg-amber-100'
          }`}
        >
          <span>Pending Approvals</span>
          {pendingApprovalsCount > 0 && (
            <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${approvalTab === 'pending' ? 'bg-white text-amber-700 font-extrabold' : 'bg-amber-600 text-white'}`}>
              {pendingApprovalsCount}
            </span>
          )}
        </button>
        <button
          onClick={() => setApprovalTab('approved')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            approvalTab === 'approved'
              ? 'bg-emerald-700 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Approved
        </button>
        <button
          onClick={() => setApprovalTab('rejected')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            approvalTab === 'rejected'
              ? 'bg-rose-700 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Rejected
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row gap-3 bg-white p-3 rounded-2xl border border-slate-200">
        <div className="relative flex-grow">
          <Search className="w-4 h-4 text-[#777777] absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search by product name or SKU..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-300/80 rounded-xl text-xs text-slate-900 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>

        <select
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value)}
          className="px-3 py-2 bg-slate-50 border border-slate-300/80 rounded-xl text-xs text-slate-700 focus:outline-none focus:border-emerald-500"
        >
          <option value="All">All Categories ({products.length})</option>
          {categories.map((c) => (
            <option key={c.id} value={c.name}>{c.name}</option>
          ))}
        </select>
      </div>

      {/* Product Data Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 text-[#777777] uppercase font-mono text-[10px] border-b border-slate-200">
              <tr>
                <th className="p-3">Product</th>
                <th className="p-3">SKU</th>
                <th className="p-3">Category</th>
                <th className="p-3">Price / MRP</th>
                <th className="p-3">Stock</th>
                <th className="p-3 text-center">Placements</th>
                <th className="p-3 text-center">Active</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {loading ? (
                <tr>
                  <td colSpan={8} className="p-12 text-center text-slate-500">
                    <RefreshCw className="w-6 h-6 animate-spin text-emerald-500 mx-auto mb-2" />
                    <p className="text-xs font-semibold">Loading catalog from database...</p>
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={8} className="p-12 text-center text-rose-500 bg-rose-50/50">
                    <p className="text-xs font-bold mb-1">Failed to load catalog</p>
                    <p className="text-[11px] text-rose-600 mb-3">{error}</p>
                    <button
                      onClick={() => {
                        setLoading(true);
                        setError(null);
                        AdminService.subscribeToProducts((list) => {
                          setProducts(list);
                          setLoading(false);
                        }, undefined, true);
                      }}
                      className="px-3 py-1 bg-slate-900 text-white rounded-lg text-xs"
                    >
                      Retry Connection
                    </button>
                  </td>
                </tr>
              ) : filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-12 text-center text-[#777777]">
                    <Package className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="text-xs font-bold text-slate-800 mb-0.5">No products found</p>
                    <p className="text-[11px] text-[#777777] mb-3">
                      {searchQuery ? `No products match "${searchQuery}".` : 'Click "Add New Product" to list an item, or sync the canonical BioCart catalog.'}
                    </p>
                    {!searchQuery && (
                      <button
                        data-need="owner" onClick={handleSyncCatalog}
                        disabled={isSyncing}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-lg shadow-sm transition-all cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                        {isSyncing ? 'Syncing...' : 'Sync Master Catalog'}
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/50 transition-colors">
                    <td className="p-3 font-medium text-slate-900 flex items-center gap-3 xl:max-w-[240px]">
                      <img src={p.image} alt={p.name} className="w-10 h-10 rounded-lg object-contain bg-slate-100 flex-shrink-0" />
                      <div>
                        <p className="truncate font-semibold text-slate-800">{p.name}</p>
                        <p className="text-[10px] text-[#777777] truncate">{p.vendorName || 'BioCart Direct'}</p>
                      </div>
                    </td>
                    <td className="p-3 font-mono text-[11px] text-[#777777]">{p.sku}</td>
                    <td className="p-3 text-[#777777]">{p.category}</td>
                    <td className="p-3">
                      <span className="font-bold text-emerald-800">₹{p.price}</span>
                      <span className="text-[10px] text-[#777777] line-through ml-1.5">₹{p.mrp}</span>
                    </td>
                    <td className="p-3">
                      <span className={`inline-block whitespace-nowrap px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        p.inStock ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                      }`}>
                        {p.soldOut ? 'Sold out' : p.stockStatus}
                      </span>
                      <span className="block text-[11px] text-slate-600 mt-0.5">{p.stockQuantity ?? 0} in stock</span>
                      <button
                        data-lock="edit" onClick={() => toggleSoldOut(p)}
                        title="Sold out hides Add to cart for customers; the stock number is kept"
                        className={`mt-1 whitespace-nowrap px-2 py-0.5 rounded text-[11px] font-semibold border ${p.soldOut ? 'bg-rose-50 text-rose-800 border-rose-300' : 'bg-white text-slate-700 border-slate-300'}`}
                        data-testid={`admin-soldout-${p.id}`}
                      >
                        {p.soldOut ? 'Sold out: ON' : 'Mark sold out'}
                      </button>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          data-lock="edit" onClick={() => handleToggleFlag(p, 'isFeatured')}
                          title="Toggle Featured"
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                            p.isFeatured ? 'bg-blue-50 text-blue-800 border border-blue-300' : 'bg-white text-slate-600 border border-slate-300'
                          }`}
                        >
                          Featured
                        </button>
                        <button
                          data-lock="edit" onClick={() => handleToggleFlag(p, 'isBestSeller')}
                          title="Toggle Best Seller"
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                            p.isBestSeller ? 'bg-amber-50 text-amber-800 border border-amber-300' : 'bg-white text-slate-600 border border-slate-300'
                          }`}
                        >
                          BestSeller
                        </button>
                      </div>
                    </td>
                    <td className="p-3 text-center">
                      <button
                        data-lock="edit" onClick={() => handleToggleFlag(p, 'active')}
                        className={`p-1.5 rounded-lg transition-colors ${
                          p.active !== false ? 'text-emerald-700 hover:bg-emerald-100' : 'text-slate-500 hover:bg-slate-100'
                        }`}
                      >
                        {p.active !== false ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                      </button>
                    </td>
                    <td className="p-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        {(p as any).pendingChangesStatus === 'pending' && (
                          <>
                            <button
                              data-need="edit" onClick={() => reviewChange(p, 'approve')}
                              title={`Vendor edits waiting for approval:\n${describeChange(p)}`}
                              className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[10px] font-bold transition-all cursor-pointer"
                            >
                              Approve edits
                            </button>
                            <button
                              data-need="edit" onClick={() => reviewChange(p, 'reject')}
                              title={`Vendor edits waiting for approval:\n${describeChange(p)}`}
                              className="px-2 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded text-[10px] font-bold transition-all cursor-pointer"
                            >
                              Reject edits
                            </button>
                          </>
                        )}
                        {(p.approvalStatus || '').toLowerCase() === 'pending' && (
                          <>
                            <button
                              data-need="edit" onClick={() => handleApproveProduct(p)}
                              title="Approve Product"
                              className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[10px] font-bold transition-all cursor-pointer"
                            >
                              Approve
                            </button>
                            <button
                              data-need="edit" onClick={() => handleRejectProduct(p)}
                              title="Reject Product"
                              className="px-2 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded text-[10px] font-bold transition-all cursor-pointer"
                            >
                              Reject
                            </button>
                          </>
                        )}
                        <button
                          data-need="edit" title="Edit product" onClick={() => handleOpenEditModal(p)}
                          className="p-1.5 text-slate-600 hover:text-emerald-800 hover:bg-slate-100 rounded-lg"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          data-need="full" title="Delete product" onClick={() => setDeleteConfirmId(p.id)}
                          className="p-1.5 text-[#777777] hover:text-rose-700 hover:bg-rose-50 rounded-lg"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Delete Modal */}
      {deleteConfirmId && (
        <div className="fixed inset-0 z-50 bg-white backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-50 border border-slate-200 p-6 rounded-2xl max-w-sm w-full space-y-4">
            <h3 className="text-base font-bold text-slate-900">Delete Product?</h3>
            <p className="text-xs text-[#777777]">This action will remove the product permanently from Firestore real-time database.</p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setDeleteConfirmId(null)}
                className="px-3 py-1.5 bg-slate-800 text-slate-600 text-xs rounded-lg"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDeleteProduct(deleteConfirmId)}
                className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-slate-900 text-xs rounded-lg font-semibold"
              >
                Delete Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {isModalOpen && editingProduct && (
        <div className="fixed inset-0 z-50 bg-white/85 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-50 border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Package className="w-4 h-4 text-emerald-400" />
                {editingProduct.id ? 'Edit Product Details' : 'Create New Product'}
              </h2>
              <button onClick={() => setIsModalOpen(false)} className="text-[#777777] hover:text-slate-900">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#777777] mb-1">Product Name *</label>
                  <input
                    type="text"
                    required
                    value={editingProduct.name || ''}
                    onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                    className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-[#777777] mb-1">SKU *</label>
                  <input
                    type="text"
                    required
                    value={editingProduct.sku || ''}
                    onChange={(e) => setEditingProduct({ ...editingProduct, sku: e.target.value })}
                    className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-slate-900 font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-[#777777] mb-1">Category</label>
                  <select
                    value={editingProduct.category || ''}
                    onChange={(e) => setEditingProduct({ ...editingProduct, category: e.target.value })}
                    className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-emerald-500"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.name}>{c.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[#777777] mb-1">Vendor Supplier</label>
                  <select
                    value={editingProduct.vendorId || ''}
                    onChange={(e) => {
                      const v = vendors.find((v) => v.id === e.target.value);
                      setEditingProduct({
                        ...editingProduct,
                        vendorId: e.target.value,
                        vendorName: v?.storeName || 'BioCart Direct'
                      });
                    }}
                    className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-emerald-500"
                  >
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>{v.storeName || v.id}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[#777777] mb-1">Selling Price (₹) *</label>
                  <input
                    type="number"
                    required
                    disabled={!!editingProduct.sizePrices?.length}
                    title={editingProduct.sizePrices?.length ? 'Set by the first pack size below' : undefined}
                    value={editingProduct.price || 0}
                    onChange={(e) => setEditingProduct({ ...editingProduct, price: Number(e.target.value) })}
                    className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-emerald-500 font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[#777777] mb-1">MRP (₹) *</label>
                  <input
                    type="number"
                    required
                    disabled={!!editingProduct.sizePrices?.length}
                    title={editingProduct.sizePrices?.length ? 'Set by the first pack size below' : undefined}
                    value={editingProduct.mrp || 0}
                    onChange={(e) => setEditingProduct({ ...editingProduct, mrp: Number(e.target.value) })}
                    className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {!editingProduct.id && (
                <label className="block text-[#777777]">
                  Stock now (how many packs you have) *
                  <input
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={editingProduct.stockQuantity ?? ''}
                    onChange={(e) => setEditingProduct({ ...editingProduct, stockQuantity: e.target.value === '' ? undefined : Number(e.target.value) })}
                    className="mt-1 w-full p-2.5 bg-white border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-emerald-500"
                  />
                </label>
              )}

              <QuantityFields
                value={editingProduct as any}
                onChange={(patch) => setEditingProduct({ ...editingProduct, ...(patch as any) })}
              />

              <SizePriceFields value={editingProduct} onChange={(patch) => setEditingProduct({ ...editingProduct, ...patch })} />

              <ParcelFields
                value={editingProduct as any}
                onChange={(patch) => setEditingProduct({ ...editingProduct, ...(patch as any) })}
                required={!editingProduct.id}
              />

              {/* 4 pictures in the common BioCart theme */}
              <ProductPhotoTheme
                ref={photoThemeRef}
                resetKey={editingProduct.id || 'new'}
                images={Array.from(new Set([editingProduct.image || '', ...(editingProduct.images || [])].filter(Boolean)))}
                facts={{
                  name: editingProduct.name || '',
                  category: editingProduct.category,
                  vendorName: editingProduct.vendorName,
                  description: editingProduct.shortDescription || editingProduct.description,
                }}
                upload={(file) => StorageService.uploadImage(file, 'products')}
                disabled={isSaving}
              />

              <div>
                <label className="block text-[#777777] mb-1">Short Description</label>
                <input
                  type="text"
                  value={editingProduct.shortDescription || ''}
                  onChange={(e) => setEditingProduct({ ...editingProduct, shortDescription: e.target.value })}
                  className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[#777777] mb-1">Full Detailed Description</label>
                <textarea
                  rows={3}
                  value={editingProduct.description || ''}
                  onChange={(e) => setEditingProduct({ ...editingProduct, description: e.target.value })}
                  className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-slate-900"
                />
              </div>

              {/* Product SEO Management Section */}
              <div className="p-4 bg-emerald-50/50 border border-emerald-200/80 rounded-2xl space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-900 border-b border-emerald-200/60 pb-2">
                  <Sparkles className="w-4 h-4 text-emerald-600" />
                  <span>Product SEO & Google Search Snippet</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Custom SEO Title</label>
                    <input
                      type="text"
                      value={editingProduct.seoTitle || ''}
                      onChange={(e) => setEditingProduct({ ...editingProduct, seoTitle: e.target.value })}
                      placeholder={'Leave empty to write automatically: ' + buildSeoTitle({ name: editingProduct.name || 'Product Name', category: editingProduct.category, quantityLabel: formatQuantity((editingProduct as any).netQuantity, (editingProduct as any).netUnit) })}
                      className="w-full p-2 bg-white border border-slate-200 rounded-xl text-slate-900 font-medium"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Primary Target Keyword</label>
                    <input
                      type="text"
                      value={editingProduct.targetKeyword || ''}
                      onChange={(e) => setEditingProduct({ ...editingProduct, targetKeyword: e.target.value })}
                      placeholder="e.g. buy vermicompost online india"
                      className="w-full p-2 bg-white border border-slate-200 rounded-xl text-slate-900"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-slate-700 font-semibold mb-1">Meta Description (Snippet)</label>
                    <textarea
                      rows={2}
                      value={editingProduct.seoDescription || ''}
                      onChange={(e) => setEditingProduct({ ...editingProduct, seoDescription: e.target.value })}
                      placeholder={'Leave empty to write automatically: ' + buildSeoDescription({ name: editingProduct.name || 'Product Name', category: editingProduct.category, quantityLabel: formatQuantity((editingProduct as any).netQuantity, (editingProduct as any).netUnit), description: editingProduct.description })}
                      className="w-full p-2 bg-white border border-slate-200 rounded-xl text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Primary Image Alt Text</label>
                    <input
                      type="text"
                      value={editingProduct.imageAltText || ''}
                      onChange={(e) => setEditingProduct({ ...editingProduct, imageAltText: e.target.value })}
                      placeholder={editingProduct.name ? `${editingProduct.name} - Pure Organic BioCart` : 'Product image description'}
                      className="w-full p-2 bg-white border border-slate-200 rounded-xl text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Canonical URL Override (Optional)</label>
                    <input
                      type="text"
                      value={editingProduct.canonicalUrl || ''}
                      onChange={(e) => setEditingProduct({ ...editingProduct, canonicalUrl: e.target.value })}
                      placeholder={`https://biocart.in/product-details?product=${editingProduct.id || ''}`}
                      className="w-full p-2 bg-white border border-slate-200 rounded-xl text-slate-900 font-mono text-[11px]"
                    />
                  </div>
                </div>

                {/* Live Google Search Preview */}
                <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-0.5">
                  <span className="text-[10px] uppercase font-bold text-slate-400">Google SERP Snippet Preview</span>
                  <div className="text-blue-800 text-sm font-semibold truncate">
                    {editingProduct.seoTitle || `${editingProduct.name || 'Product Name'} | BioCart India`}
                  </div>
                  <div className="text-emerald-800 text-[11px] font-mono">
                    https://biocart.in/product-details?product={editingProduct.id || editingProduct.sku || 'id'}
                  </div>
                  <div className="text-slate-600 text-xs line-clamp-2">
                    {editingProduct.seoDescription || editingProduct.shortDescription || editingProduct.description || 'Buy certified organic gardening inputs delivered across India from BioCart.'}
                  </div>
                </div>
              </div>


              {/* Placement Toggles */}
              <div className="p-3 bg-white border border-slate-200 rounded-xl grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <label className="flex items-center gap-2 text-slate-600">
                  <input
                    type="checkbox"
                    checked={editingProduct.isFeatured ?? true}
                    onChange={(e) => setEditingProduct({ ...editingProduct, isFeatured: e.target.checked })}
                    className="rounded text-emerald-500"
                  />
                  Featured Product
                </label>
                <label className="flex items-center gap-2 text-slate-600">
                  <input
                    type="checkbox"
                    checked={editingProduct.isBestSeller ?? false}
                    onChange={(e) => setEditingProduct({ ...editingProduct, isBestSeller: e.target.checked })}
                    className="rounded text-emerald-500"
                  />
                  Best Seller
                </label>
                <label className="flex items-center gap-2 text-slate-600">
                  <input
                    type="checkbox"
                    checked={editingProduct.isNewArrival ?? false}
                    onChange={(e) => setEditingProduct({ ...editingProduct, isNewArrival: e.target.checked })}
                    className="rounded text-emerald-500"
                  />
                  New Arrival
                </label>
                <label className="flex items-center gap-2 text-slate-600">
                  <input
                    type="checkbox"
                    checked={editingProduct.active !== false}
                    onChange={(e) => setEditingProduct({ ...editingProduct, active: e.target.checked })}
                    className="rounded text-emerald-500"
                  />
                  Active (Visible)
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl font-semibold shadow-lg shadow-emerald-950/20 flex items-center gap-2 cursor-pointer"
                >
                  {isSaving ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Saving to Database...</span>
                    </>
                  ) : (
                    <span>Save Product to Firestore</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
