import React, { useState, useEffect } from 'react';
import { AdminLayout, AdminSection } from './AdminLayout';
import { AdminDashboard } from './AdminDashboard';
import { AdminProducts } from './AdminProducts';
import { AdminCategories } from './AdminCategories';
import { AdminPages } from './AdminPages';
import { AdminFAQs } from './AdminFAQs';
import { AdminAuditLogs } from './AdminAuditLogs';
import { AdminReviews } from './AdminReviews';
import { AdminVendors } from './AdminVendors';
import { AdminCustomers } from './AdminCustomers';
import { AdminOrders } from './AdminOrders';
import { AdminSettings } from './AdminSettings';
import { AdminInventory } from './AdminInventory';
import { AdminCoupons } from './AdminCoupons';
import { AdminProductPromotions } from './AdminProductPromotions';
import { AdminContactMessages } from './AdminContactMessages';
import { AdminUsers } from './AdminUsers';
import { AdminShipments } from './AdminShipments';
import { AdminStaff } from './AdminStaff';
import { StaffDashboard } from './StaffDashboard';
import { AdminPromotionalRibbons } from './AdminPromotionalRibbons';
import { AdminBlogs } from './AdminBlogs';
import { AdminPayouts } from './AdminPayouts';
import { AdminFinancials } from './AdminFinancials';
import { VendorCatalogApprovals } from './VendorCatalogApprovals';
import { AdminAppReleases } from './AdminAppReleases';
import { AdminApkDownload } from './AdminApkDownload';
import { AuthGuard } from '../../guards/AuthGuard';
import { RoleGuard } from '../../guards/RoleGuard';
import { StaffAccessProvider, useStaffAccess } from '../../contexts/StaffAccessContext';
import { BioCartLoading } from '../ui/BioCartLoading';

const VALID_SECTIONS: AdminSection[] = [
  'dashboard', 'financials', 'products', 'categories', 'pages', 'blogs', 'reviews',
  'vendors', 'app-releases', 'payouts', 'agents', 'customers', 'orders', 'shipments', 'settings', 'audit-logs',
  'faqs', 'inventory', 'coupons', 'promotions', 'promotional-ribbons', 'contact-messages', 'users', 'vendor-catalog-approvals', 'admin-apk'
];

/** For staff: their own dashboard, only the sections their role has on, and a clear message for the rest. */
const SectionAccess: React.FC<{ section: AdminSection; onNavigate: (s: AdminSection) => void; children: React.ReactNode }> = ({ section, onNavigate, children }) => {
  const { isStaff, ready, role, canOpen, sectionLevel } = useStaffAccess();
  if (!isStaff) return <>{children}</>;
  if (!ready) return <BioCartLoading message="Opening your dashboard..." subMessage="Checking your role" />;
  if (!role || (section !== 'admin-apk' && !canOpen(section))) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center max-w-lg mx-auto" data-testid="staff-no-access">
        <h1 className="font-bold text-slate-900">{role ? 'This page is not part of your role' : 'Your access is switched off'}</h1>
        <p className="text-xs text-slate-500 mt-2">{role ? 'Ask the BioCart owner if you need it for your work.' : 'Contact the BioCart owner to switch it on again.'}</p>
        {role && <button type="button" onClick={() => onNavigate('dashboard')} className="mt-4 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl cursor-pointer">Go to my dashboard</button>}
      </div>
    );
  }
  if (section === 'dashboard') return <StaffDashboard onNavigate={onNavigate} />;
  return <div data-staff="true" data-access={sectionLevel(section)}>{children}</div>;
};

export const AdminConsole: React.FC = () => {
  const [activeSection, setActiveSection] = useState<AdminSection>('dashboard');

  useEffect(() => {
    const handleLocationChange = () => {
      const hash = window.location.hash.replace(/^#\/?/, '');
      if (hash.startsWith('admin/')) {
        const sec = hash.split('/')[1] as AdminSection;
        if (VALID_SECTIONS.includes(sec)) {
          setActiveSection(sec);
          return;
        }
      } else if (hash === 'admin') {
        setActiveSection('dashboard');
        return;
      }

      const pathParts = window.location.pathname.replace(/^\/+/, '').split('/');
      if (pathParts[0] === 'admin') {
        const sub = pathParts[1] as AdminSection;
        if (sub && VALID_SECTIONS.includes(sub)) {
          setActiveSection(sub);
        } else {
          setActiveSection('dashboard');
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

  const [openSubmission, setOpenSubmission] = useState('');
  const handleSelectSection = (sec: AdminSection) => {
    setActiveSection(sec);
    setOpenSubmission('');
    const targetPath = sec === 'dashboard' ? '/admin' : `/admin/${sec}`;
    if (window.location.pathname !== targetPath || window.location.hash) {
      window.history.pushState(null, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const content = (
    <AdminLayout activeSection={activeSection} onSelectSection={handleSelectSection}>
      <SectionAccess section={activeSection} onNavigate={handleSelectSection}>{(() => {
        switch (activeSection) {
          case 'dashboard':
            return <AdminDashboard onNavigate={handleSelectSection} />;
          case 'financials':
            return <AdminFinancials />;
          case 'products':
            return <AdminProducts />;
          case 'vendor-catalog-approvals':
            return <VendorCatalogApprovals openId={openSubmission} />;
          case 'categories':
            return <AdminCategories />;
          case 'pages':
            return <AdminPages />;
          case 'blogs':
            return <AdminBlogs />;
          case 'reviews':
            return <AdminReviews />;
          case 'vendors':
            return <AdminVendors onOpenSubmission={(id) => { handleSelectSection('vendor-catalog-approvals'); setOpenSubmission(id); }} />;
          case 'app-releases':
            return <AdminAppReleases />;
          case 'admin-apk':
            return <AdminApkDownload />;
          case 'payouts':
            return <AdminPayouts />;
          case 'agents':
            return <AdminStaff />;
          case 'customers':
            return <AdminCustomers />;
          case 'orders':
            return <AdminOrders />;
          case 'shipments':
            return <AdminShipments />;
          case 'faqs':
            return <AdminFAQs />;
          case 'settings':
            return <AdminSettings />;
          case 'audit-logs':
            return <AdminAuditLogs />;
          case 'inventory':
            return <AdminInventory />;
          case 'coupons':
            return <AdminCoupons />;
          case 'promotions':
            return <AdminProductPromotions />;
          case 'promotional-ribbons':
            return <AdminPromotionalRibbons />;
          case 'contact-messages':
            return <AdminContactMessages />;
          case 'users':
            return <AdminUsers />;
          default:
            return <AdminDashboard onNavigate={handleSelectSection} />;
        }
      })()}</SectionAccess>
    </AdminLayout>
  );

  return (
    <AuthGuard>
      <RoleGuard allowedRoles={['admin', 'super_admin', 'staff']}>
        <StaffAccessProvider>{content}</StaffAccessProvider>
      </RoleGuard>
    </AuthGuard>
  );
};

export default AdminConsole;
