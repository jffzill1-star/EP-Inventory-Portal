/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { AlertTriangle, CloudUpload, RefreshCw, X } from 'lucide-react';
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
import { DepartmentMapView, FocusedMapTarget } from './components/views/DepartmentMapView';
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
  const {
    supplies,
    activeRole,
    cloudWriteError,
    hasPendingCloudWrite,
    retryCloudSync,
    dismissCloudWriteError,
    localRecoveryItems,
    syncLocalRecoveryToCloud,
    dismissLocalRecovery,
  } = useInventory();
  const { user, logout } = useAuth();
  const [retryingCloudSync, setRetryingCloudSync] = useState(false);
  const [recoverySyncedNotice, setRecoverySyncedNotice] = useState<string | null>(null);
  const [currentView, setCurrentView] = useState<AppView>('home');
  const [selectedCatalogNo, setSelectedCatalogNo] = useState<string>('');
  const [inventorySearchQuery, setInventorySearchQuery] = useState<string>('');
  const [inventoryIncludeArchived, setInventoryIncludeArchived] = useState<boolean>(false);
  const [searchSubmissionId, setSearchSubmissionId] = useState<number>(0);
  const [inventoryPhysicianFilter, setInventoryPhysicianFilter] = useState<string>('');
  const [navHistory, setNavHistory] = useState<NavEntry[]>([]);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignSupplyCatalogNo, setAssignSupplyCatalogNo] = useState<string>('');
  const [focusedMapTarget, setFocusedMapTarget] = useState<FocusedMapTarget | null>(null);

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

  const handleLocateOnMap = (target: FocusedMapTarget) => {
    setFocusedMapTarget(target);
    navigateTo('map');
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

      {cloudWriteError && (
        <div
          role="alert"
          className="bg-red-50 border-b border-red-200 px-4 py-2.5 text-xs text-red-900"
        >
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <span className="font-bold">Cloud Sync Issue: </span>
                <span>{cloudWriteError.message}</span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {hasPendingCloudWrite && (
                <button
                  type="button"
                  disabled={retryingCloudSync}
                  onClick={async () => {
                    setRetryingCloudSync(true);
                    try {
                      await retryCloudSync();
                    } finally {
                      setRetryingCloudSync(false);
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-bold flex items-center gap-1 transition"
                >
                  <RefreshCw className={`w-3 h-3 ${retryingCloudSync ? 'animate-spin' : ''}`} />
                  <span>{retryingCloudSync ? 'Retrying…' : 'Retry Save'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={dismissCloudWriteError}
                aria-label="Dismiss sync alert"
                className="p-1 rounded-md text-red-700 hover:bg-red-100 transition"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {canManageLocations && localRecoveryItems && (
        <div
          role="status"
          className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-xs text-amber-950"
        >
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <CloudUpload className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <span className="font-bold">Unsynced Local Edits Detected on This Device: </span>
                <span>
                  Found{' '}
                  <strong>{localRecoveryItems.locations.length}</strong> location
                  {localRecoveryItems.locations.length === 1 ? '' : 's'} and{' '}
                  <strong>{localRecoveryItems.assets.length}</strong> storage unit
                  {localRecoveryItems.assets.length === 1 ? '' : 's'} saved locally before this
                  update that are not yet in the cloud.
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const res = syncLocalRecoveryToCloud();
                  setRecoverySyncedNotice(
                    `Synced ${res.locationsRestored} location(s) and ${res.assetsRestored} storage unit(s) to cloud.`
                  );
                  window.setTimeout(() => setRecoverySyncedNotice(null), 6000);
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold flex items-center gap-1 transition"
              >
                <CloudUpload className="w-3 h-3" />
                <span>Sync to Cloud</span>
              </button>
              <button
                type="button"
                onClick={dismissLocalRecovery}
                aria-label="Dismiss local recovery notice"
                className="p-1 rounded-md text-amber-800 hover:bg-amber-100 transition"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {recoverySyncedNotice && (
        <div
          role="status"
          className="bg-emerald-50 border-b border-emerald-200 px-4 py-2 text-xs text-emerald-900 font-semibold text-center"
        >
          {recoverySyncedNotice}
        </div>
      )}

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
          <DepartmentMapView
            onOpenProduct={handleOpenProduct}
            focusedMapTarget={focusedMapTarget}
            onClearFocusedMapTarget={() => setFocusedMapTarget(null)}
          />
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
            onLocateOnMap={handleLocateOnMap}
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