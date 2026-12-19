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
import { AdminAgents } from './AdminAgents';
import { AdminPromotionalRibbons } from './AdminPromotionalRibbons';
import { AdminBlogs } from './AdminBlogs';
import { AdminPayouts } from './AdminPayouts';
import { AdminFinancials } from './AdminFinancials';
import { VendorCatalogApprovals } from './VendorCatalogApprovals';
import { AdminAppReleases } from './AdminAppReleases';
import { AuthGuard } from '../../guards/AuthGuard';
import { RoleGuard } from '../../guards/RoleGuard';

const VALID_SECTIONS: AdminSection[] = [
  'dashboard', 'financials', 'products', 'categories', 'pages', 'blogs', 'reviews',
  'vendors', 'app-releases', 'payouts', 'agents', 'customers', 'orders', 'shipments', 'settings', 'audit-logs',
  'faqs', 'inventory', 'coupons', 'promotions', 'promotional-ribbons', 'contact-messages', 'users', 'vendor-catalog-approvals'
];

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

  const handleSelectSection = (sec: AdminSection) => {
    setActiveSection(sec);
    const targetPath = sec === 'dashboard' ? '/admin' : `/admin/${sec}`;
    if (window.location.pathname !== targetPath || window.location.hash) {
      window.history.pushState(null, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const content = (
    <AdminLayout activeSection={activeSection} onSelectSection={handleSelectSection}>
      {(() => {
        switch (activeSection) {
          case 'dashboard':
            return <AdminDashboard onNavigate={handleSelectSection} />;
          case 'financials':
            return <AdminFinancials />;
          case 'products':
            return <AdminProducts />;
          case 'vendor-catalog-approvals':
            return <VendorCatalogApprovals />;
          case 'categories':
            return <AdminCategories />;
          case 'pages':
            return <AdminPages />;
          case 'blogs':
            return <AdminBlogs />;
          case 'reviews':
            return <AdminReviews />;
          case 'vendors':
            return <AdminVendors />;
          case 'app-releases':
            return <AdminAppReleases />;
          case 'payouts':
            return <AdminPayouts />;
          case 'agents':
            return <AdminAgents />;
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
      })()}
    </AdminLayout>
  );

  return (
    <AuthGuard>
      <RoleGuard allowedRoles={['admin', 'super_admin']}>
        {content}
      </RoleGuard>
    </AuthGuard>
  );
};

export default AdminConsole;
