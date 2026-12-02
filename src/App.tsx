/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { InventoryProvider, useInventory } from './context/InventoryContext';
import { Header } from './components/common/Header';
import { OfflineIndicator } from './components/common/OfflineIndicator';
import { LoginView } from './components/views/LoginView';
import { PendingApprovalView } from './components/views/PendingApprovalView';
import { HomeView } from './components/views/HomeView';
import { BarcodeScannerView } from './components/views/BarcodeScannerView';
import { LabelScannerView } from './components/views/LabelScannerView';
import { BrowseStorageView } from './components/views/BrowseStorageView';
import { InventoryListView } from './components/views/InventoryListView';
import { ProductDetailView } from './components/views/ProductDetailView';
import { AdminSettingsView } from './components/views/AdminSettingsView';
import { AnalyticsView } from './components/views/AnalyticsView';
import { AssignLocationModal } from './components/views/AssignLocationModal';

type AppView =
  | 'home'
  | 'scan-barcode'
  | 'scan-label'
  | 'browse'
  | 'inventory'
  | 'inventory-unlocated'
  | 'analytics'
  | 'admin'
  | 'product';

interface NavEntry {
  view: AppView;
  catalogNo: string;
  searchQuery: string;
}

function AppContent() {
  const { supplies, activeRole } = useInventory();
  const { user, logout } = useAuth();
  const [currentView, setCurrentView] = useState<AppView>('home');
  const [selectedCatalogNo, setSelectedCatalogNo] = useState<string>('');
  const [inventorySearchQuery, setInventorySearchQuery] = useState<string>('');
  const [navHistory, setNavHistory] = useState<NavEntry[]>([]);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignSupplyCatalogNo, setAssignSupplyCatalogNo] = useState<string>('');

  const canManageLocations =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const productParam = params.get('product');
      const viewParam = params.get('view') as AppView;

      if (productParam) {
        setSelectedCatalogNo(productParam);
        setNavHistory([]);
        setCurrentView('product');
      } else if (viewParam) {
        setNavHistory([]);
        setCurrentView(viewParam);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (currentView === 'admin' && !canManageLocations) {
      setCurrentView('home');
    }
  }, [currentView, canManageLocations]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [currentView, selectedCatalogNo]);

  const navigateTo = (
    nextView: AppView,
    nextCatalogNo: string = '',
    nextSearchQuery?: string
  ) => {
    if (nextView === 'admin' && !canManageLocations) {
      return;
    }
    const resolvedNextQuery =
      nextSearchQuery !== undefined ? nextSearchQuery : inventorySearchQuery;

    if (
      nextView === currentView &&
      nextCatalogNo.toLowerCase() === selectedCatalogNo.toLowerCase() &&
      resolvedNextQuery === inventorySearchQuery
    ) {
      return;
    }
    setNavHistory((prev) => [
      ...prev,
      {
        view: currentView,
        catalogNo: selectedCatalogNo,
        searchQuery: inventorySearchQuery,
      },
    ]);
    setSelectedCatalogNo(nextCatalogNo);
    setInventorySearchQuery(resolvedNextQuery);
    setCurrentView(nextView);
  };

  const handleOpenProduct = (catalogNo: string) => {
    navigateTo('product', catalogNo);
  };

  const handleSearchToInventory = (query: string) => {
    navigateTo('inventory', '', query);
  };

  const handleNavigateHome = () => {
    setNavHistory([]);
    setSelectedCatalogNo('');
    setInventorySearchQuery('');
    setCurrentView('home');
  };

  const handleBack = () => {
    if (navHistory.length > 0) {
      const previous = navHistory[navHistory.length - 1];
      setNavHistory((prev) => prev.slice(0, -1));
      setCurrentView(previous.view);
      setSelectedCatalogNo(previous.catalogNo);
      setInventorySearchQuery(previous.searchQuery);
    } else {
      setSelectedCatalogNo('');
      setCurrentView('home');
    }
  };

  const handleStartAssignLocation = (catalogNo: string) => {
    if (!canManageLocations) {
      handleOpenProduct(catalogNo);
      return;
    }
    setAssignSupplyCatalogNo(catalogNo);
    setAssignModalOpen(true);
  };

  const supplyForAssignModal = supplies.find(
    (s) => s.catalogNo.toLowerCase() === assignSupplyCatalogNo.toLowerCase()
  );

  const getPageTitle = (): string => {
    switch (currentView) {
      case 'scan-barcode':
        return 'Barcode Scanner';
      case 'scan-label':
        return 'Capture Label';
      case 'browse':
        return 'Storage Hierarchy';
      case 'inventory':
      case 'inventory-unlocated':
        return 'Master Inventory';
      case 'analytics':
        return 'Analytics & Reports';
      case 'admin':
        return activeRole === 'Administrator' ? 'Administration' : 'Coordinator';
      case 'product':
        return selectedCatalogNo ? `Item: ${selectedCatalogNo}` : 'Product Details';
      default:
        return 'EP Inventory Portal';
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA] text-gray-800 flex flex-col font-sans pb-12">
      <Header
        currentView={currentView}
        onNavigateHome={handleNavigateHome}
        onNavigateView={(view) => navigateTo(view, '', view === 'inventory' ? '' : undefined)}
        onBack={handleBack}
        title={getPageTitle()}
      />

      <main className="flex-1 w-full">
        {currentView === 'home' && (
          <HomeView
            onSelectAction={(action) => {
              if (action === 'scan-barcode') navigateTo('scan-barcode');
              else if (action === 'scan-label') navigateTo('scan-label');
              else if (action === 'browse') navigateTo('browse');
              else if (action === 'inventory') navigateTo('inventory', '', '');
              else if (action === 'inventory-unlocated') navigateTo('inventory-unlocated', '', '');
              else if (action === 'analytics') navigateTo('analytics');
              else if (action === 'admin' && canManageLocations) navigateTo('admin');
            }}
            onOpenProduct={handleOpenProduct}
            onSearchSubmit={handleSearchToInventory}
          />
        )}

        {currentView === 'scan-barcode' && (
          <BarcodeScannerView
            onBarcodeDetected={handleOpenProduct}
            onOpenLabelScanner={() => navigateTo('scan-label')}
            onCancel={handleBack}
          />
        )}

        {currentView === 'scan-label' && (
          <LabelScannerView
            onProductFound={handleOpenProduct}
            onOpenBarcodeScanner={() => navigateTo('scan-barcode')}
            onCancel={handleBack}
          />
        )}

        {currentView === 'browse' && (
          <BrowseStorageView onOpenProduct={handleOpenProduct} />
        )}

        {(currentView === 'inventory' || currentView === 'inventory-unlocated') && (
          <InventoryListView
            onOpenProduct={handleOpenProduct}
            onAssignLocation={handleStartAssignLocation}
            initialFilter={currentView}
            initialQuery={inventorySearchQuery}
            onQueryChange={setInventorySearchQuery}
          />
        )}

        {currentView === 'analytics' && (
          <AnalyticsView
            onOpenProduct={handleOpenProduct}
            onOpenAdmin={() => navigateTo('admin')}
          />
        )}

        {currentView === 'product' && (
          <ProductDetailView
            catalogNo={selectedCatalogNo}
            onBack={handleBack}
            onOpenProduct={handleOpenProduct}
            onOpenBarcodeScanner={() => navigateTo('scan-barcode')}
            onOpenLabelScanner={() => navigateTo('scan-label')}
          />
        )}

        {currentView === 'admin' && canManageLocations && <AdminSettingsView />}
      </main>

      {user && (
        <footer className="max-w-4xl w-full mx-auto px-4 mt-8 pt-4 border-t border-gray-200 flex items-center justify-between text-xs text-gray-500">
          <span>Signed in as {user.displayName || user.email}</span>
          <button
            onClick={logout}
            type="button"
            className="text-[#0078D4] hover:underline font-medium"
          >
            Sign Out
          </button>
        </footer>
      )}

      {canManageLocations && assignModalOpen && supplyForAssignModal && (
        <AssignLocationModal
          key={supplyForAssignModal.catalogNo}
          supply={supplyForAssignModal}
          isOpen={assignModalOpen}
          onClose={() => setAssignModalOpen(false)}
          onSaved={() => {
            setAssignModalOpen(false);
          }}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}

function PortalAuthGate() {
  const { user, role, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F5F7FA] font-sans">
        <div className="text-sm font-medium text-gray-600">Verifying credentials...</div>
      </div>
    );
  }

  if (!user) {
    return <LoginView />;
  }

  if (role === 'Pending') {
    return <PendingApprovalView />;
  }

  return (
    <InventoryProvider>
      <AppContent />
    </InventoryProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <PortalAuthGate />
    </AuthProvider>
  );
}