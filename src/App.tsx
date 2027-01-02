import { AdminService } from './services/AdminService';

import { NotificationProvider, NotificationToasts } from './contexts/NotificationContext';
import { LoadingProvider } from './contexts/LoadingContext';
import { AppProvider } from './context/AppContext';
import { AuthProvider } from './contexts/AuthContext';
import React, { useState, useEffect, Suspense, lazy } from 'react';
import { useApp } from './context/AppContext';
import { motion, AnimatePresence } from 'motion/react';
import { ToastContainer } from './components/ui/Toast';
import { StoreBottomBar } from './components/layout/StoreBottomBar';
import { DynamicIslandNav } from './components/layout/DynamicIslandNav';
import { FloatingSocials } from './components/ui/FloatingSocials';
import { Footer } from './components/layout/Footer';
import { AuthModal } from './components/ui/AuthModal';
import { ProductDetails } from './components/ui/ProductDetails';
import { CheckoutModal } from './components/ui/CheckoutModal';
import { SEOManager } from './components/ui/SEOManager';
import { BioCartLogo } from './components/ui/BioCartLogo';
import { BioCartLoader } from './components/ui/BioCartLoader';
import { usePageCMS } from './hooks/usePageCMS';

const GenericCMSPage = lazy(() => import('./pages/GenericCMSPage').then(m => ({ default: m.GenericCMSPage })));
const Home = lazy(() => import('./pages/Home').then(m => ({ default: m.Home })));
const About = lazy(() => import('./pages/About').then(m => ({ default: m.About })));
const Contact = lazy(() => import('./pages/Contact').then(m => ({ default: m.Contact })));
const Dashboard = lazy(() => import('./pages/Dashboard').then(m => ({ default: m.Dashboard })));
const DealerPortal = lazy(() => import('./pages/Portals').then(m => ({ default: m.DealerPortal })));
const DistributorPortal = lazy(() => import('./pages/Portals').then(m => ({ default: m.DistributorPortal })));
const NotFoundPage = lazy(() => import('./pages/Portals').then(m => ({ default: m.NotFoundPage })));
// Admin and Vendor components lazy imports disabled
const AdminConsole = lazy(() => import('./components/admin/AdminConsole'));
const VendorConsole = lazy(() => import('./components/vendor/VendorConsole'));

const Blogs = lazy(() => import('./pages/Blogs').then(m => ({ default: m.BlogsPage })));
const VendorOnboarding = lazy(() => import('./pages/VendorOnboarding').then(m => ({ default: m.VendorOnboarding })));
const PortalLoginPage = lazy(() => import('./pages/PortalLoginPages').then(m => ({ default: m.PortalLoginPage })));

/** A page with its own design. Once an admin publishes their version, or takes the page off, that is shown instead. */
const DesignedPage: React.FC<{ pageId: string; keepDesign?: boolean; children: React.ReactNode }> = ({ pageId, keepDesign, children }) => {
  const { customised, hidden, loading } = usePageCMS(pageId);
  if (loading) return <div className="flex-grow flex items-center justify-center min-h-[50vh]"><BioCartLoader message="Loading content..." size="md" /></div>;
  return hidden || (customised && !keepDesign) ? <GenericCMSPage pageId={pageId} /> : <>{children}</>;
};

const AppContent: React.FC = () => {
  const { currentTab, subView } = useApp();
  const [appLoading, setAppLoading] = useState(true);
    
  useEffect(() => {
    setAppLoading(false);
  }, []);

  const renderContent = () => {
    // Dynamic routing: renders specialized portals (AdminConsole, VendorConsole, Dashboard) or storefront views
    return (
      <AnimatePresence mode="wait">
        <motion.div
          key={currentTab === 'shop' ? 'home' : currentTab}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
          className="flex-grow flex flex-col"
        >
          <Suspense fallback={<div className="flex-grow flex items-center justify-center min-h-[50vh]"><BioCartLoader message="Loading content..." size="md" /></div>}>
            {(() => {
              
                if (subView === 'admin' || currentTab === 'admin' as any) return <AdminConsole />;
                if (subView === 'vendor' || currentTab === 'vendor' as any) return <VendorConsole />;
                if (subView === 'dashboard' || currentTab === 'dashboard' as any) return <Dashboard />;
                if (subView === 'dealer-portal' || currentTab === 'dealer-portal' as any) return <DesignedPage pageId="dealer-portal" keepDesign><DealerPortal /></DesignedPage>;
                if (subView === 'distributor-portal' || currentTab === 'distributor-portal' as any) return <DistributorPortal />;
                if (subView === '404' || currentTab === '404' as any) return <NotFoundPage />;

              switch (currentTab) {
                case 'home':
                case 'shop':
                  return <Home />;
                case 'about':
                case 'about-us':
                  return <DesignedPage pageId="about-us"><About /></DesignedPage>;
                case 'contact':
                case 'contact-us':
                  return <DesignedPage pageId="contact-us"><Contact /></DesignedPage>;
                case 'product-details': return <ProductDetails />;
                case 'blogs':
                case 'blog':
                  return <Blogs />;
                case 'vendor-onboarding': return <VendorOnboarding />;
                case 'vendor-login': return <PortalLoginPage portal="vendor" />;
                case 'admin-login': return <PortalLoginPage portal="admin" />;
                case 'customer-login': return <PortalLoginPage portal="customer" />;
                default: 
                  return <GenericCMSPage pageId={currentTab} />;
              }
            })()}
          </Suspense>
        </motion.div>
      </AnimatePresence>
    );
  };

  const isPortalChromeHidden =
    subView === 'admin' ||
    subView === 'vendor' ||
    currentTab === 'admin' ||
    currentTab === 'vendor' ||
    currentTab === 'vendor-login' ||
    currentTab === 'admin-login' ||
    currentTab === 'customer-login';

  return (
    <div className="storefront-surface min-h-screen text-slate-900 font-body flex flex-col selection:bg-emerald-500/20">
      {appLoading && (
        <div className="fixed inset-0 z-[100] bg-white flex flex-col items-center justify-center transition-opacity duration-500" id="global-loader">
          <BioCartLoader message="Welcome to BioCart — Healthy Organic Living" size="lg" />
        </div>
      )}

      <SEOManager />
      {!isPortalChromeHidden && <DynamicIslandNav />}
      {!isPortalChromeHidden && <FloatingSocials />}
      
      <main className="flex-grow flex flex-col" id="main-content-flow">
        {renderContent()}
      </main>

      {!isPortalChromeHidden && <Footer />}
      {!isPortalChromeHidden && <StoreBottomBar />}
      <ToastContainer />
      <NotificationToasts />
      <AuthModal />
      <CheckoutModal />
    </div>
  );
};

export default function App() {
  React.useEffect(() => {
    
  }, []);
  return (
    <LoadingProvider>
      <NotificationProvider>
        <AuthProvider>
          <AppProvider>
            <AppContent />
          </AppProvider>
        </AuthProvider>
      </NotificationProvider>
    </LoadingProvider>
  );
}
