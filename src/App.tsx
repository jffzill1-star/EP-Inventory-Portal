/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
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
import { DepartmentMapView } from './components/views/DepartmentMapView';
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
  | 'map'
  | 'inventory'
  | 'inventory-unlocated'
  | 'analytics'
  | 'admin'
  | 'product';

interface NavEntry {
  view: AppView;
  catalogNo: string;
  searchQuery: string;
  physicianFilter: string;
}

interface PortalHistoryState {
  __epPortalNav?: boolean;
  entry: NavEntry;
  historyStack: NavEntry[];
}

function AppContent() {
  const { supplies, activeRole } = useInventory();
  const { user, logout } = useAuth();
  const [currentView, setCurrentView] = useState<AppView>('home');
  const [selectedCatalogNo, setSelectedCatalogNo] = useState<string>('');
  const [inventorySearchQuery, setInventorySearchQuery] = useState<string>('');
  const [inventoryIncludeArchived, setInventoryIncludeArchived] = useState<boolean>(false);
  const [searchSubmissionId, setSearchSubmissionId] = useState<number>(0);
  const [inventoryPhysicianFilter, setInventoryPhysicianFilter] = useState<string>('');
  const [navHistory, setNavHistory] = useState<NavEntry[]>([]);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignSupplyCatalogNo, setAssignSupplyCatalogNo] = useState<string>('');

  const ignoringPopstateRef = useRef(false);
  const navHistoryRef = useRef<NavEntry[]>([]);
  navHistoryRef.current = navHistory;

  const canManageLocations =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';

  useEffect(() => {
    let initialView: AppView = 'home';
    let initialCatalogNo = '';

    try {
      const params = new URLSearchParams(window.location.search);
      const productParam = params.get('product');
      const viewParam = params.get('view') as AppView | null;

      if (productParam) {
        initialCatalogNo = productParam;
        initialView = 'product';
        setSelectedCatalogNo(productParam);
        setNavHistory([]);
        setCurrentView('product');
      } else if (viewParam) {
        initialView = viewParam;
        setNavHistory([]);
        setCurrentView(viewParam);
      }
    } catch {
      // ignore
    }

    try {
      const rootState: PortalHistoryState = {
        __epPortalNav: true,
        entry: {
          view: initialView,
          catalogNo: initialCatalogNo,
          searchQuery: '',
          physicianFilter: '',
        },
        historyStack: [],
      };
      window.history.replaceState(rootState, '', window.location.href);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      if (ignoringPopstateRef.current) return;

      const state = event.state as PortalHistoryState | null;
      if (state && state.__epPortalNav && state.entry) {
        setNavHistory(Array.isArray(state.historyStack) ? state.historyStack : []);
        setCurrentView(state.entry.view);
        setSelectedCatalogNo(state.entry.catalogNo || '');
        setInventorySearchQuery(state.entry.searchQuery || '');
        setInventoryPhysicianFilter(state.entry.physicianFilter || '');
        return;
      }

      if (navHistoryRef.current.length > 0) {
        const stack = navHistoryRef.current;
        const previous = stack[stack.length - 1];
        const nextStack = stack.slice(0, -1);
        setNavHistory(nextStack);
        setCurrentView(previous.view);
        setSelectedCatalogNo(previous.catalogNo);
        setInventorySearchQuery(previous.searchQuery);
        setInventoryPhysicianFilter(previous.physicianFilter);
      } else {
        setSelectedCatalogNo('');
        setInventorySearchQuery('');
        setInventoryPhysicianFilter('');
        setCurrentView('home');
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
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
    nextSearchQuery?: string,
    nextPhysicianFilter?: string
  ) => {
    if (nextView === 'admin' && !canManageLocations) {
      return;
    }
    const resolvedNextQuery =
      nextSearchQuery !== undefined ? nextSearchQuery : inventorySearchQuery;
    const resolvedNextPhysician =
      nextPhysicianFilter !== undefined ? nextPhysicianFilter : inventoryPhysicianFilter;

    if (
      nextView === currentView &&
      nextCatalogNo.toLowerCase() === selectedCatalogNo.toLowerCase() &&
      resolvedNextQuery === inventorySearchQuery &&
      resolvedNextPhysician === inventoryPhysicianFilter
    ) {
      return;
    }

    const prevEntry: NavEntry = {
      view: currentView,
      catalogNo: selectedCatalogNo,
      searchQuery: inventorySearchQuery,
      physicianFilter: inventoryPhysicianFilter,
    };
    const nextStack = [...navHistory, prevEntry];
    const nextEntry: NavEntry = {
      view: nextView,
      catalogNo: nextCatalogNo,
      searchQuery: resolvedNextQuery,
      physicianFilter: resolvedNextPhysician,
    };

    setNavHistory(nextStack);
    setSelectedCatalogNo(nextCatalogNo);
    setInventorySearchQuery(resolvedNextQuery);
    setInventoryPhysicianFilter(resolvedNextPhysician);
    setCurrentView(nextView);

    try {
      const payload: PortalHistoryState = {
        __epPortalNav: true,
        entry: nextEntry,
        historyStack: nextStack,
      };
      window.history.pushState(payload, '', window.location.href);
    } catch {
      // ignore
    }
  };

  const handleOpenProduct = (catalogNo: string) => {
    navigateTo('product', catalogNo);
  };

  const handleSearchToInventory = (query: string, includeArchived: boolean = false) => {
    setInventoryIncludeArchived(Boolean(includeArchived));
    setSearchSubmissionId((prev) => prev + 1);
    navigateTo('inventory', '', query, '');
  };

  const handleFilterByPhysician = (physicianName: string) => {
    navigateTo('inventory', '', '', physicianName);
  };

  const handleNavigateHome = () => {
    setNavHistory([]);
    setSelectedCatalogNo('');
    setInventorySearchQuery('');
    setInventoryPhysicianFilter('');
    setCurrentView('home');

    try {
      const rootPayload: PortalHistoryState = {
        __epPortalNav: true,
        entry: {
          view: 'home',
          catalogNo: '',
          searchQuery: '',
          physicianFilter: '',
        },
        historyStack: [],
      };
      window.history.pushState(rootPayload, '', window.location.href);
    } catch {
      // ignore
    }
  };

  const handleBack = () => {
    if (navHistory.length > 0) {
      const previous = navHistory[navHistory.length - 1];
      const nextStack = navHistory.slice(0, -1);
      setNavHistory(nextStack);
      setCurrentView(previous.view);
      setSelectedCatalogNo(previous.catalogNo);
      setInventorySearchQuery(previous.searchQuery);
      setInventoryPhysicianFilter(previous.physicianFilter);

      const curState = window.history.state as PortalHistoryState | null;
      if (curState && curState.__epPortalNav) {
        ignoringPopstateRef.current = true;
        window.history.back();
        window.setTimeout(() => {
          ignoringPopstateRef.current = false;
        }, 50);
      }
    } else {
      setSelectedCatalogNo('');
      setInventorySearchQuery('');
      setInventoryPhysicianFilter('');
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
      case 'map':
        return 'Department Floor Map';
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
        onNavigateView={(view) =>
          navigateTo(
            view,
            '',
            view === 'inventory' ? '' : undefined,
            view === 'inventory' ? '' : undefined
          )
        }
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
              else if (action === 'map') navigateTo('map');
              else if (action === 'inventory') navigateTo('inventory', '', '', '');
              else if (action === 'inventory-unlocated') navigateTo('inventory-unlocated', '', '', '');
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

        {currentView === 'map' && (
          <DepartmentMapView onOpenProduct={handleOpenProduct} />
        )}

        {(currentView === 'inventory' || currentView === 'inventory-unlocated') && (
          <InventoryListView
            onOpenProduct={handleOpenProduct}
            onAssignLocation={handleStartAssignLocation}
            initialFilter={currentView}
            initialQuery={inventorySearchQuery}
            initialIncludeArchived={inventoryIncludeArchived}
            searchSubmissionId={searchSubmissionId}
            onQueryChange={setInventorySearchQuery}
            initialPhysician={inventoryPhysicianFilter}
            onPhysicianChange={setInventoryPhysicianFilter}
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
            onSearchSubmit={handleSearchToInventory}
            onFilterByPhysician={handleFilterByPhysician}
            onOpenBarcodeScanner={() => navigateTo('scan-barcode')}
            onOpenLabelScanner={() => navigateTo('scan-label')}
          />
        )}

        {currentView === 'admin' && canManageLocations && (
          <AdminSettingsView onOpenProduct={handleOpenProduct} />
        )}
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