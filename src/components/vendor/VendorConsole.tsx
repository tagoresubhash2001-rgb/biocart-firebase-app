import { AuthGuard } from '../../guards/AuthGuard';
import React, { useState, useEffect } from 'react';
import { VendorLayout, VendorSection } from './VendorLayout';
import { VendorDashboardHome } from './VendorDashboardHome';
import { VendorProducts } from './VendorProducts';
import { VendorOrders } from './VendorOrders';
import { VendorWallet } from './VendorWallet';
import { SettingsTab, VendorSettings } from './VendorSettings';
import { SetupTarget } from './StoreSetupSteps';
import { VendorCoupons } from './VendorCoupons';
import { UploadCatalog } from './UploadCatalog';
import { VendorPrint } from './VendorPrint';
import { VendorNotifications } from './VendorNotifications';
import { VendorAppDownload } from './VendorAppDownload';
import { VendorInventory } from './VendorInventory';
import { VendorStoreComingSoon } from './VendorStoreComingSoon';
import { VendorOnboardingFlow } from './VendorOnboardingFlow';
import { VendorOnboardingFee } from './VendorOnboardingFee';
import { RoleGuard } from '../../guards/RoleGuard';
import { useVendor } from '../../hooks/useVendor';
import { BioCartLoader } from '../ui/BioCartLoader';
import { Lock, ClipboardCheck, LayoutDashboard } from 'lucide-react';
import { VENDOR_LIFECYCLE_LABELS } from '../../utils/authz';

const VALID_VENDOR_SECTIONS: VendorSection[] = [
  'dashboard',
  'onboarding',
  'onboarding-fee',
  'products',
  'catalog',
  'orders',
  'returns',
  'inventory',
  'store',
  'notifications',
  'print',
  'coupons',
  'wallet',
  'vendor-app',
  'settings',
];

const RESTRICTED_UNTIL_APPROVED: VendorSection[] = [
  'products',
  'catalog',
  'inventory',
  'orders',
  'print',
  'returns',
  'coupons',
];

const VendorConsoleContent: React.FC = () => {
  const [activeSection, setActiveSection] = useState<VendorSection>('dashboard');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('profile');
  const [ordersToPrint, setOrdersToPrint] = useState<string[]>([]);
  const [draftsToOpen, setDraftsToOpen] = useState<string[]>([]);
  const { vendorId, vendorData, lifecycleStatus, canSell, loading, error, errorMessage, refetch } = useVendor();

  useEffect(() => {
    const handleLocationChange = () => {
      const hash = window.location.hash.replace(/^#\/?/, '');
      if (hash.startsWith('vendor/')) {
        const sec = hash.split('/')[1] as VendorSection;
        if (VALID_VENDOR_SECTIONS.includes(sec)) {
          setActiveSection(sec);
          return;
        }
      } else if (VALID_VENDOR_SECTIONS.includes(hash as VendorSection)) {
        setActiveSection(hash as VendorSection);
        return;
      }

      const pathParts = window.location.pathname.replace(/^\/+/, '').split('/');
      if (pathParts[0] === 'vendor') {
        const subRoute = pathParts[1] as VendorSection;
        if (subRoute && VALID_VENDOR_SECTIONS.includes(subRoute)) {
          setActiveSection(subRoute);
          return;
        }
      }
    };

    handleLocationChange();
    window.addEventListener('hashchange', handleLocationChange);
    window.addEventListener('popstate', handleLocationChange);
    return () => {
      window.removeEventListener('hashchange', handleLocationChange);
      window.removeEventListener('popstate', handleLocationChange);
    };
  }, []);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-slate-50">
        <BioCartLoader message="Verifying vendor partner credentials..." size="md" />
      </div>
    );
  }

  if (error === 'network_error') {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-50 p-4">
        <div className="p-8 text-center bg-white border border-amber-200 text-slate-800 shadow-xl rounded-3xl max-w-md w-full space-y-4">
          <div className="w-12 h-12 bg-amber-100 text-amber-700 rounded-2xl flex items-center justify-center mx-auto font-bold text-xl">
            ⚡
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900 mb-1">Temporary Connection Issue</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              {errorMessage || 'Unable to reach BioCart servers or network was interrupted. Please check your connection.'}
            </p>
          </div>
          <button
            onClick={() => refetch()}
            className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (!vendorId) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-50 p-4">
        <div className="p-8 text-center bg-white border border-rose-200 text-slate-800 shadow-xl rounded-3xl max-w-md w-full space-y-4">
          <div className="w-12 h-12 bg-rose-100 text-rose-700 rounded-2xl flex items-center justify-center mx-auto font-bold text-xl">
            🛡️
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900 mb-1">Vendor Profile Setup Required</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              {errorMessage || 'No vendor store identity could be resolved for this account.'}
            </p>
          </div>
          <div className="pt-2 flex flex-col gap-2">
            <button
              onClick={() => refetch()}
              className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
            >
              Check Identity Again
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleSectionChange = (sec: VendorSection) => {
    setActiveSection(sec);
    setSettingsTab('profile');
    setDraftsToOpen([]);
    setOrdersToPrint([]);
    const targetPath = sec === 'dashboard' ? '/vendor' : `/vendor/${sec}`;
    if (window.location.pathname !== targetPath || window.location.hash) {
      window.history.pushState(null, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const completeProducts = (ids: string[]) => { handleSectionChange('catalog'); setDraftsToOpen(ids); };
  const openSetupStep = (target: SetupTarget) => {
    handleSectionChange(target.section);
    if (target.section === 'settings') setSettingsTab(target.tab);
  };

  const renderRestrictedGate = (sectionLabel: string) => {
    const info = VENDOR_LIFECYCLE_LABELS[lifecycleStatus];
    return (
      <div className="max-w-xl mx-auto bg-white border border-amber-200 rounded-3xl p-8 text-center shadow-sm space-y-4 my-8" data-testid="vendor-restricted-gate">
        <div className="w-14 h-14 bg-amber-50 text-amber-700 rounded-full flex items-center justify-center mx-auto border border-amber-200">
          <Lock className="w-7 h-7" />
        </div>
        <h2 className="text-xl font-bold text-slate-900">{sectionLabel} Unlocks After Admin Approval</h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          Your store status is currently <strong>{info.label}</strong>. Until BioCart Admin approves your vendor store, product creation, publishing, inventory updates, order dispatch, coupons, and withdrawals remain locked.
        </p>
        {(vendorData?.adminFeedback || vendorData?.rejectionReason) && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 text-left">
            <strong>Admin Feedback:</strong> {vendorData.adminFeedback || vendorData.rejectionReason}
          </div>
        )}
        <div className="flex flex-wrap justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => handleSectionChange('dashboard')}
            className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LayoutDashboard className="w-4 h-4" /> Back to Pending Dashboard
          </button>
          {lifecycleStatus !== 'SUSPENDED' && (
            <button
              type="button"
              onClick={() => handleSectionChange('onboarding')}
              className="px-4 py-2.5 rounded-xl bg-[#004643] hover:bg-[#003532] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ClipboardCheck className="w-4 h-4" /> View / Update Onboarding
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderContent = () => {
    if (lifecycleStatus === 'REJECTED' && activeSection !== 'notifications') {
      return (
        <div className="max-w-4xl mx-auto space-y-5" data-testid="vendor-rejected-reapply">
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5">
            <h1 className="text-xl font-bold text-rose-950">Your seller application was not approved</h1>
            {(vendorData?.rejectionReason || vendorData?.adminFeedback) && (
              <p className="text-sm text-rose-900 mt-2"><strong>Reason:</strong> {vendorData.rejectionReason || vendorData.adminFeedback}</p>
            )}
            <p className="text-sm text-rose-900 mt-2">Fix the details below and submit again. BioCart will review it once more.</p>
          </div>
          <VendorOnboardingFlow existingVendorData={vendorData} embeddedInConsole onCompleted={() => handleSectionChange('dashboard')} />
        </div>
      );
    }
    if (!canSell && RESTRICTED_UNTIL_APPROVED.includes(activeSection)) {
      const labels: Record<string, string> = {
        products: 'Product Management',
        catalog: 'Catalog Submission',
        inventory: 'Inventory Management',
        orders: 'Order Processing & EKART Dispatch',
        returns: 'Returns & Cancellations',
        coupons: 'Promotional Coupons',
      };
      return renderRestrictedGate(labels[activeSection] || 'This feature');
    }

    switch (activeSection) {
      case 'dashboard': return <VendorDashboardHome onNavigateSection={handleSectionChange} onCompleteProducts={completeProducts} onOpenSetupStep={openSetupStep} />;
      case 'onboarding':
        return (
          <div className="max-w-4xl mx-auto space-y-5">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Vendor Onboarding &amp; Verification Documents</h1>
              <p className="text-sm text-slate-500 mt-1">Complete your business details, upload verification certificates, and track approval status.</p>
            </div>
            <VendorOnboardingFlow
              existingVendorData={vendorData}
              embeddedInConsole
              onCompleted={() => handleSectionChange('dashboard')}
            />
          </div>
        );
      case 'onboarding-fee': return <VendorOnboardingFee vendorId={vendorId} onNavigateSection={handleSectionChange} />;
      case 'products': return <VendorProducts onOpenBulkUpload={() => handleSectionChange('catalog')} onCompleteProducts={completeProducts} />;
      case 'catalog': return <UploadCatalog openDraftIds={draftsToOpen} />;
      case 'orders': return <VendorOrders onPrint={(ids) => { handleSectionChange('print'); setOrdersToPrint(ids); }} />;
      case 'print': return <VendorPrint key={ordersToPrint.join()} initialOrders={ordersToPrint} />;
      case 'returns': return <VendorOrders mode="returns" />;
      case 'inventory': return <VendorInventory />;
      case 'store': return <VendorStoreComingSoon />;
      case 'notifications': return <VendorNotifications onNavigateSection={handleSectionChange} />;
      case 'coupons': return <VendorCoupons />;
      case 'wallet': return <VendorWallet />;
      case 'vendor-app': return <VendorAppDownload />;
      case 'settings': return <VendorSettings key={settingsTab} initialTab={settingsTab} />;
      default: return <VendorDashboardHome onNavigateSection={handleSectionChange} onCompleteProducts={completeProducts} onOpenSetupStep={openSetupStep} />;
    }
  };

  return (
    <VendorLayout activeSection={activeSection} onSectionChange={handleSectionChange} vendorData={vendorData}>
      {renderContent()}
    </VendorLayout>
  );
};

export const VendorConsole: React.FC = () => (
  <AuthGuard>
    <RoleGuard allowedRoles={['vendor', 'admin', 'super_admin']}>
      <VendorConsoleContent />
    </RoleGuard>
  </AuthGuard>
);

export default VendorConsole;
