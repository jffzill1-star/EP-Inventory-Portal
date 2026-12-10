import React, { useState, useMemo, useRef } from 'react';
import {
  MapPin,
  CheckCircle,
  AlertTriangle,
  Plus,
  Edit2,
  Trash2,
  Flag,
  Package,
  ShieldCheck,
  ShieldAlert,
  Receipt,
  Truck,
  Calendar,
  Lock,
  Barcode,
  Check,
  ChevronDown,
  ChevronUp,
  DollarSign,
  SlidersHorizontal,
  X,
  Tag,
  ArrowUp,
  ArrowDown,
  Star,
  Layers,
  ArrowRight,
  ArrowRightLeft,
  Copy,
  Ban,
  Activity,
  Users,
  Archive,
  MapPinOff,
} from 'lucide-react';
import {
  Supply,
  SupplyLocation,
  LifecycleStatus,
} from '../../types/inventory';
import { useInventory } from '../../context/InventoryContext';
import {
  getStockStatus,
  extractGTINFromUDI,
  mergeAliasStrings,
} from '../../utils/inventoryLogic';
import {
  formatDynamicAddress,
  getDynamicBreadcrumbTokens,
} from '../../utils/locationFormatter';
import { QuickSearchBar } from '../common/QuickSearchBar';
import { AssignLocationModal } from './AssignLocationModal';
import { SubstituteDrawer } from '../substitutes/SubstituteDrawer';
import { PhysicianTransactionsModal } from '../common/PhysicianTransactionsModal';
import type { FocusedMapTarget } from './DepartmentMapView';
import { getBackupSubStatus } from '../../utils/substituteHelpers';

interface ProductDetailViewProps {
  catalogNo: string;
  onBack: () => void;
  onOpenProduct: (catalogNo: string) => void;
  onSearchSubmit: (query: string, includeArchived?: boolean) => void;
  onFilterByPhysician: (physicianName: string) => void;
  onLocateOnMap?: (target: FocusedMapTarget) => void;
  onOpenBarcodeScanner: () => void;
  onOpenLabelScanner: () => void;
}

export const ProductDetailView: React.FC<ProductDetailViewProps> = ({
  catalogNo,
  onBack,
  onOpenProduct,
  onSearchSubmit,
  onFilterByPhysician,
  onLocateOnMap,
  onOpenBarcodeScanner,
  onOpenLabelScanner,
}) => {
  const {
    supplies,
    locations,
    assets,
    areas,
    substituteLinks,
    analyticsState,
    activeRole,
    updateSupply,
    setSupplyArchived,
    setSupplyCriticality,
    toggleSupplyRgCritical,
    setSupplyLifecycle,
    verifyLocation,
    deactivateLocation,
    setPrimaryLocation,
    moveLocationOrder,
    flagSupply,
  } = useInventory();

  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [expandedSharedLocId, setExpandedSharedLocId] = useState<string | null>(null);
  const [copiedCat, setCopiedCat] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingLoc, setEditingLoc] = useState<SupplyLocation | null>(null);
  const [verifySuccessId, setVerifySuccessId] = useState<string | null>(null);

  const [subDrawerOpen, setSubDrawerOpen] = useState(false);
  const [subDrawerInitialMode, setSubDrawerInitialMode] = useState<'swap' | 'lifecycle'>('swap');
  const [selectedPhysicianModal, setSelectedPhysicianModal] = useState<string | null>(null);

  const [editingProductId, setEditingProductId] = useState(false);
  const [productIdDraft, setProductIdDraft] = useState('');

  const [addingAlias, setAddingAlias] = useState(false);
  const [newAliasDraft, setNewAliasDraft] = useState('');

  const [activeIconHint, setActiveIconHint] = useState<string | null>(null);
  const hintTimerRef = useRef<number | null>(null);

  const [flagModalOpen, setFlagModalOpen] = useState(false);
  const [flagType, setFlagType] = useState<
    | 'wrong_location'
    | 'stock_discrepancy'
    | 'barcode_scan_error'
    | 'missing_label'
    | 'damaged'
    | 'substitute_needed'
    | 'other'
  >('wrong_location');
  const [flagNote, setFlagNote] = useState('');
  const [flagSubmitted, setFlagSubmitted] = useState(false);

  const supplyByCatalog = useMemo(() => {
    const map = new Map<string, Supply>();
    supplies.forEach((s) => map.set(s.catalogNo.toLowerCase(), s));
    return map;
  }, [supplies]);

  const knownStorageLabels = useMemo(() => {
    const set = new Set<string>();
    areas.forEach((a) => set.add(a.trim().toLowerCase()));
    assets.forEach((a) => set.add(a.asset.trim().toLowerCase()));
    return set;
  }, [areas, assets]);

  const suppliesByAddress = useMemo(() => {
    const map = new Map<string, Supply[]>();
    const seenPerAddress = new Map<string, Set<string>>();

    locations.forEach((loc) => {
      if (!loc.active) return;
      const addrKey = formatDynamicAddress(loc).toLowerCase();
      if (!addrKey || addrKey === 'unassigned') return;

      const sup = supplyByCatalog.get(loc.catalogNo.toLowerCase());
      if (!sup) return;

      let catSet = seenPerAddress.get(addrKey);
      if (!catSet) {
        catSet = new Set<string>();
        seenPerAddress.set(addrKey, catSet);
      }
      if (!catSet.has(sup.catalogNo.toLowerCase())) {
        catSet.add(sup.catalogNo.toLowerCase());
        const list = map.get(addrKey) || [];
        list.push(sup);
        map.set(addrKey, list);
      }
    });

    return map;
  }, [locations, supplyByCatalog]);

  const handleSelectSearchResult = (nextCatalogNo: string) => {
    setDetailsExpanded(false);
    setExpandedSharedLocId(null);
    setSubDrawerOpen(false);
    onOpenProduct(nextCatalogNo);
  };

  const supply = supplies.find(
    (s) => s.catalogNo.toLowerCase() === catalogNo.toLowerCase()
  );

  const expirationAlert = useMemo(() => {
    if (!supply) return null;
    const lotInfo = analyticsState.lotSummaries[supply.catalogNo.trim().toUpperCase()];
    if (!lotInfo || lotInfo.isVirtualBundleSku) return null;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const activeLots = (lotInfo.lots || []).filter((l) => l.qty > 0 && l.expirationDate);
    if (activeLots.length === 0 && !lotInfo.soonestExpiration) return null;

    let soonestLot = activeLots[0];
    let minDays = Infinity;
    let unitsWithin30 = 0;
    let unitsWithin60 = 0;
    let unitsWithin90 = 0;
    let expiredUnits = 0;

    if (activeLots.length > 0) {
      for (const l of activeLots) {
        const expDate = new Date(`${l.expirationDate}T00:00:00`);
        if (Number.isNaN(expDate.getTime())) continue;
        const days = Math.round((expDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
        if (days < minDays) {
          minDays = days;
          soonestLot = l;
        }
        if (days < 0) expiredUnits += l.qty;
        else if (days <= 30) unitsWithin30 += l.qty;
        else if (days <= 60) unitsWithin60 += l.qty;
        else if (days <= 90) unitsWithin90 += l.qty;
      }
    } else if (lotInfo.soonestExpiration) {
      const expDate = new Date(`${lotInfo.soonestExpiration}T00:00:00`);
      if (!Number.isNaN(expDate.getTime())) {
        minDays = Math.round((expDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      }
      expiredUnits = lotInfo.expiredQty || 0;
      unitsWithin30 = lotInfo.expiringWithin30DaysQty || 0;
      unitsWithin60 = Math.max(0, (lotInfo.expiringWithin60DaysQty || 0) - unitsWithin30);
    }

    if (minDays > 90 || !Number.isFinite(minDays)) return null;

    const severity: 'red' | 'amber' | 'yellow' =
      minDays <= 30 ? 'red' : minDays <= 60 ? 'amber' : 'yellow';

    const affectedUnits =
      severity === 'red'
        ? expiredUnits + unitsWithin30 || soonestLot?.qty || 1
        : severity === 'amber'
        ? unitsWithin60 || soonestLot?.qty || 1
        : unitsWithin90 || soonestLot?.qty || 1;

    return {
      severity,
      minDays,
      isExpired: minDays < 0,
      soonestDate: soonestLot?.expirationDate || lotInfo.soonestExpiration || '',
      soonestLotNo: soonestLot?.lotNo,
      affectedUnits,
    };
  }, [supply, analyticsState.lotSummaries]);

  const usageHistory = useMemo(() => {
    if (!supply) return null;
    const catKey = supply.catalogNo.trim().toUpperCase();
    const pacing = analyticsState.usagePacing?.[catKey];

    let rollingUsed = 0;
    let latestTxUsedDate: string | undefined;
    const physicianMap = new Map<string, number>();

    for (const rollup of analyticsState.transactionRollups || []) {
      const txItem = rollup.items[catKey];
      const txTotal = (txItem?.used || 0) + (txItem?.wasteAttempted || 0);
      if (txTotal > 0) {
        rollingUsed += txTotal;
        if (!latestTxUsedDate || rollup.date > latestTxUsedDate) {
          latestTxUsedDate = rollup.date;
        }
      }
      for (const cluster of rollup.physicianClusters || []) {
        const count = cluster.catalogCounts[catKey] || 0;
        if (count > 0 && cluster.leadPhysician) {
          physicianMap.set(
            cluster.leadPhysician,
            (physicianMap.get(cluster.leadPhysician) || 0) + count
          );
          if (!latestTxUsedDate || rollup.date > latestTxUsedDate) {
            latestTxUsedDate = rollup.date;
          }
        }
      }
      for (const w of rollup.wasteEvents || []) {
        if (w.bucket !== 'opened_attempted') continue;
        if (w.catalogNo.trim().toUpperCase() !== catKey) continue;
        if (w.leadPhysician) {
          physicianMap.set(
            w.leadPhysician,
            (physicianMap.get(w.leadPhysician) || 0) + (w.qty || 1)
          );
        }
      }
    }

    const topPhysicians = Array.from(physicianMap.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    const sumPhysicianUsage = Array.from(physicianMap.values()).reduce((sum, n) => sum + n, 0);
    const effectiveTotalUsage = Math.max(
      pacing?.totalUsage || 0,
      rollingUsed,
      sumPhysicianUsage
    );

    const lastDateUsed =
      latestTxUsedDate && pacing?.lastDateUsed
        ? latestTxUsedDate > pacing.lastDateUsed
          ? latestTxUsedDate
          : pacing.lastDateUsed
        : latestTxUsedDate || pacing?.lastDateUsed || supply.lastUsedDate;

    const lastOrderDate = supply.lastOrderDate || pacing?.lastOrderDate;
    const lastReceiptDate = supply.lastReceiptDate || pacing?.lastReceiptDate;
    const dateFirstAdded = supply.dateFirstAdded || pacing?.dateFirstAdded;

    return {
      lastDateUsed,
      lastOrderDate,
      lastReceiptDate,
      totalHistoricalUsage: pacing?.totalUsage,
      effectiveTotalUsage,
      rollingUsed,
      dateFirstAdded,
      topPhysicians,
    };
  }, [supply, analyticsState.usagePacing, analyticsState.transactionRollups]);

  const backupSubStatus = useMemo(
    () =>
      supply
        ? getBackupSubStatus(supply.catalogNo, supplies, substituteLinks)
        : {
            isBackupSub: false,
            isActiveForReporting: true,
            primaryItems: [],
            activeBackorderPrimaries: [],
          },
    [supply, supplies, substituteLinks]
  );

  if (!supply) {
    return (
      <div className="max-w-2xl mx-auto px-4 pt-3 pb-8 space-y-4">
        <QuickSearchBar
          onSelectProduct={handleSelectSearchResult}
          onSearchSubmit={onSearchSubmit}
          onOpenBarcodeScanner={onOpenBarcodeScanner}
          onOpenLabelScanner={onOpenLabelScanner}
        />

        <div className="py-10 text-center space-y-4 bg-white rounded-3xl border border-gray-200/90 shadow-sm px-4">
          <div className="w-16 h-16 rounded-full bg-red-50 text-red-500 mx-auto flex items-center justify-center">
            <AlertTriangle className="w-8 h-8" />
          </div>
          <h2 className="text-lg font-bold text-gray-900">Product Not Found</h2>
          <p className="text-sm text-gray-500">
            No clinical product found with Catalog #{' '}
            <span className="font-mono font-bold">{catalogNo}</span>.
          </p>
          <button
            onClick={onBack}
            className="px-4 py-2 bg-[#0078D4] text-white rounded-xl text-xs font-semibold"
          >
            Go Back
          </button>
        </div>
      </div>
    );
  }

  const activeLocations = locations.filter(
    (l) =>
      l.catalogNo.toLowerCase() === supply.catalogNo.toLowerCase() && l.active
  );

  const verifiedSubCount = substituteLinks.filter(
    (l) =>
      l.sourceCatalogNo.toLowerCase() === supply.catalogNo.toLowerCase() ||
      (l.bidirectional &&
        l.targetCatalogNo.toLowerCase() === supply.catalogNo.toLowerCase())
  ).length;

  const lifecycle = supply.lifecycleStatus || 'active';
  const lotInfo = analyticsState.lotSummaries[supply.catalogNo.trim().toUpperCase()];

  const aliasList = (supply.alias || '')
    .split(/\s*\|\s*|\s*;\s*/)
    .map((a) => a.trim())
    .filter((a) => {
      if (!a) return false;
      const lower = a.toLowerCase();
      if (knownStorageLabels.has(lower)) return false;
      if (/\b(cart|rack|cabinet|supply room|sterile core|outer core|overflow)\b/i.test(lower)) {
        return false;
      }
      return true;
    });

  const stock = getStockStatus(supply.quantityOnHand, supply.parLevel);

  const canManageLocations =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';
  const canManageAliases = canManageLocations;
  const canEditProductId = activeRole === 'Administrator';

  const openSubstitutes = (mode: 'swap' | 'lifecycle' = 'swap') => {
    setSubDrawerInitialMode(mode);
    setSubDrawerOpen(true);
  };

  const handleCopyCatalogNo = () => {
    navigator.clipboard?.writeText(supply.catalogNo);
    setCopiedCat(true);
    setTimeout(() => setCopiedCat(false), 1800);
  };

  const handleVerify = (locId: string) => {
    if (!canManageLocations) return;
    verifyLocation(locId, activeRole);
    setVerifySuccessId(locId);
    setTimeout(() => setVerifySuccessId(null), 3000);
  };

  const handleOpenAddLocation = () => {
    if (!canManageLocations) return;
    setEditingLoc(null);
    setModalOpen(true);
  };

  const handleOpenEditLocation = (loc: SupplyLocation) => {
    if (!canManageLocations) return;
    setEditingLoc(loc);
    setModalOpen(true);
  };

  const handleSaveProductId = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditProductId) return;
    const trimmed = productIdDraft.trim();
    const normalized = trimmed
      ? extractGTINFromUDI(trimmed) || trimmed
      : undefined;
    updateSupply(supply.catalogNo, { productId: normalized });
    setEditingProductId(false);
  };

  const handleAddAlias = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageAliases) return;
    const trimmed = newAliasDraft.trim();
    if (!trimmed) return;
    const merged = mergeAliasStrings(supply.alias, trimmed);
    updateSupply(supply.catalogNo, { alias: merged });
    setNewAliasDraft('');
    setAddingAlias(false);
  };

  const handleRemoveAlias = (aliasToRemove: string) => {
    if (!canManageAliases) return;
    const remaining = (supply.alias || '')
      .split(/\s*\|\s*|\s*;\s*/)
      .map((a) => a.trim())
      .filter((a) => a && a.toLowerCase() !== aliasToRemove.toLowerCase());
    updateSupply(supply.catalogNo, {
      alias: remaining.length > 0 ? remaining.join(' | ') : undefined,
    });
  };

  const handleFlagSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!flagNote.trim()) return;
    flagSupply({
      catalogNo: supply.catalogNo,
      productName: supply.description,
      flagType,
      note: flagNote.trim(),
      submittedBy: activeRole,
    });
    setFlagSubmitted(true);
    setTimeout(() => {
      setFlagSubmitted(false);
      setFlagModalOpen(false);
      setFlagNote('');
    }, 1500);
  };

  const startIconHintPress = (hint: string) => {
    hintTimerRef.current = window.setTimeout(() => {
      setActiveIconHint(hint);
    }, 350);
  };

  const endIconHintPress = () => {
    if (hintTimerRef.current) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
  };

  const hasAnyStatusTag = Boolean(
    supply.isArchived ||
      supply.hasNoLocation ||
      supply.criticalityTier === 'vital' ||
      supply.rgCritical ||
      supply.isTrunkStock
  );

  return (
    <div className="max-w-2xl mx-auto px-4 pt-3 pb-6 space-y-3.5">
      <QuickSearchBar
        onSelectProduct={handleSelectSearchResult}
        onSearchSubmit={onSearchSubmit}
        onOpenBarcodeScanner={onOpenBarcodeScanner}
        onOpenLabelScanner={onOpenLabelScanner}
      />

      <div className="bg-white rounded-3xl border border-gray-200/90 shadow-md overflow-hidden">
        {supply.nonBillable && (
          <div className="px-5 py-2.5 bg-slate-900 text-white flex items-center justify-between gap-2 text-xs font-extrabold tracking-wide">
            <span className="flex items-center gap-2">
              <Ban className="w-4 h-4 text-amber-400 shrink-0" />
              <span>DO NOT SCAN IN QSIGHT — NON-BILLABLE SUPPLY</span>
            </span>
          </div>
        )}

        {/* 1. HEADER: Product Name + REF/CAT# + Action Buttons */}
        <div className="p-4 sm:p-5 border-b border-gray-100">
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <h1 className="text-lg sm:text-xl font-black text-gray-900 leading-snug">
                {supply.description}
              </h1>

              {/* Permanent REF/CAT Row with 1-Tap Copy */}
              <div className="flex items-center gap-2 flex-wrap mt-1.5">
                <button
                  type="button"
                  onClick={handleCopyCatalogNo}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200/80 text-xs font-mono font-extrabold text-[#0078D4] transition"
                  title="Tap to copy Catalog #"
                >
                  <span>REF/CAT: {supply.catalogNo}</span>
                  {copiedCat ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3 h-3 opacity-70" />
                  )}
                </button>
                {supply.manufacturer && (
                  <span className="text-xs font-semibold text-gray-500">
                    {supply.manufacturer}
                  </span>
                )}
              </div>

              {/* Status Badges */}
              {hasAnyStatusTag && (
                <div className="flex items-center gap-1.5 flex-wrap mt-2">
                  {supply.hasNoLocation && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-zinc-200 text-zinc-800 border border-zinc-300">
                      <MapPinOff className="w-3 h-3" /> No Location
                    </span>
                  )}
                  {supply.isArchived && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-slate-200 text-slate-800 border border-slate-300">
                      <Archive className="w-3 h-3" /> Archived
                    </span>
                  )}
                  {supply.criticalityTier === 'vital' && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-red-100 text-red-800 border border-red-200">
                      <ShieldAlert className="w-3 h-3" /> Case-Stopper
                    </span>
                  )}
                  {supply.rgCritical && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200">
                      <Receipt className="w-3 h-3" /> RG-Critical
                    </span>
                  )}
                  {supply.isTrunkStock && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-slate-200 text-slate-800 border border-slate-300">
                      <Truck className="w-3 h-3" /> Trunk / Rep Stock
                    </span>
                  )}
                </div>
              )}

              {/* Labeled Clinical Aliases */}
              {aliasList.length > 0 && (
                <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400">
                    Also Known As:
                  </span>
                  {aliasList.map((a, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-800 bg-blue-50/90 border border-blue-200/70 px-2 py-0.5 rounded-full"
                    >
                      <Tag className="w-3 h-3 text-[#0078D4]" />
                      {a}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row items-end sm:items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  openSubstitutes(
                    lifecycle === 'discontinued_burn_down' ||
                      lifecycle === 'discontinued_replaced'
                      ? 'lifecycle'
                      : 'swap'
                  )
                }
                className="px-3 py-2 rounded-xl text-[#0078D4] bg-blue-50 hover:bg-blue-100 active:scale-95 transition border border-blue-200 flex items-center gap-1.5 text-xs font-bold shadow-2xs"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>Substitutes{verifiedSubCount > 0 ? ` (${verifiedSubCount})` : ''}</span>
              </button>

              <button
                type="button"
                onClick={() => setFlagModalOpen(true)}
                className="px-3 py-2 rounded-xl text-amber-700 bg-amber-50 hover:bg-amber-100 active:scale-95 transition border border-amber-200 flex items-center gap-1.5 text-xs font-bold shadow-2xs"
              >
                <Flag className="w-3.5 h-3.5" />
                <span>Flag Issue</span>
              </button>
            </div>
          </div>
        </div>

        {/* ASSERTIVE 30 / 60 / 90 EXPIRATION ALERT BANNER */}
        {expirationAlert && (
          <div
            className={`px-5 py-3 border-b-2 flex items-center justify-between gap-3 flex-wrap ${
              expirationAlert.severity === 'red'
                ? 'bg-red-600 text-white border-red-700'
                : expirationAlert.severity === 'amber'
                ? 'bg-amber-500 text-white border-amber-600'
                : 'bg-yellow-100 text-yellow-950 border-yellow-300'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  expirationAlert.severity === 'yellow' ? 'text-yellow-700' : 'text-white'
                }`}
              />
              <div className="text-xs">
                <p className="font-black uppercase tracking-wide">
                  {expirationAlert.isExpired
                    ? 'EXPIRED STOCK ON SHELF'
                    : expirationAlert.severity === 'red'
                    ? `EXPIRING WITHIN 30 DAYS (${expirationAlert.minDays}d left)`
                    : expirationAlert.severity === 'amber'
                    ? `EXPIRING WITHIN 60 DAYS (${expirationAlert.minDays}d left)`
                    : `EXPIRING WITHIN 90 DAYS (${expirationAlert.minDays}d left)`}
                </p>
                <p className="font-semibold opacity-95 mt-0.5">
                  Soonest Exp: <strong>{expirationAlert.soonestDate}</strong>
                  {expirationAlert.soonestLotNo ? ` • Lot ${expirationAlert.soonestLotNo}` : ''}
                  {' • '}
                  <strong>
                    {expirationAlert.affectedUnits} unit
                    {expirationAlert.affectedUnits === 1 ? '' : 's'}
                  </strong>
                </p>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-[11px] font-black uppercase shrink-0 ${
                expirationAlert.severity === 'yellow'
                  ? 'bg-yellow-200 text-yellow-900'
                  : 'bg-black/20 text-white'
              }`}
            >
              {expirationAlert.isExpired ? 'Pull Immediately' : 'Check FIFO'}
            </span>
          </div>
        )}

        {/* 2. WHERE IT IS FOUND */}
        <div className="p-4 sm:p-5 bg-slate-50/70 border-b border-gray-100 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-gray-500 flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-[#0078D4]" />
              Where It Is Found
              {activeLocations.length > 1 && (
                <span className="text-[11px] font-bold text-[#0078D4] bg-blue-50 px-2 py-0.5 rounded-full ml-1">
                  {activeLocations.length}
                </span>
              )}
            </span>

            {canManageLocations && !supply.hasNoLocation && (
              <button
                type="button"
                onClick={handleOpenAddLocation}
                className="px-2.5 py-1 rounded-lg bg-[#0078D4] hover:bg-[#106EBE] active:scale-95 text-white text-[11px] font-bold flex items-center gap-1 shadow-2xs transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{activeLocations.length === 0 ? 'Add Location' : 'Add Spot'}</span>
              </button>
            )}
          </div>

          {backupSubStatus.isBackupSub && (
            <div
              className={`rounded-2xl p-3 border text-xs flex items-start justify-between gap-2 flex-wrap ${
                backupSubStatus.isActiveForReporting
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-slate-100/90 border-slate-300 text-slate-700'
              }`}
            >
              <div className="space-y-0.5 min-w-0 flex-1">
                <div className="font-extrabold flex items-center gap-1.5 flex-wrap">
                  <span>
                    {backupSubStatus.isActiveForReporting
                      ? 'Backup Substitute · Activated (Primary on Backorder)'
                      : 'Backup Substitute (Backorder Only)'}
                  </span>
                </div>
                <p className="text-[11px] opacity-90">
                  {backupSubStatus.isActiveForReporting
                    ? 'Active in Huddle, burn, and forecast reporting while the primary item is on backorder.'
                    : 'Not kept in regular inventory; excluded from Huddle, burn, and forecast reports unless the primary item is marked Backordered.'}
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                {backupSubStatus.primaryItems.map((p) => (
                  <button
                    key={p.catalogNo}
                    type="button"
                    onClick={() => handleSelectSearchResult(p.catalogNo)}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-blue-50 border border-slate-300 text-[#0078D4] font-bold text-[11px] flex items-center gap-1 transition"
                  >
                    <span>Primary: {p.catalogNo}</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {supply.hasNoLocation && activeLocations.length === 0 ? (
            <div className="bg-zinc-100/90 rounded-2xl p-3.5 border border-zinc-300 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-zinc-200 text-zinc-700 flex items-center justify-center shrink-0">
                  <MapPinOff className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs sm:text-sm font-extrabold text-zinc-900">
                    No Assigned EP Location
                  </p>
                  <p className="text-[11px] text-zinc-600">
                    Stored in Cath Lab/IR, rep-supplied trunk stock, research study supply, trial
                    item without a permanent bin, or virtual/billing SKU.
                  </p>
                </div>
              </div>

              {canManageLocations && (
                <button
                  type="button"
                  onClick={() =>
                    updateSupply(supply.catalogNo, { hasNoLocation: false })
                  }
                  className="px-3 py-1.5 bg-white hover:bg-zinc-50 text-zinc-800 border border-zinc-300 font-bold rounded-xl text-xs transition"
                >
                  Clear No Location
                </button>
              )}
            </div>
          ) : activeLocations.length === 0 ? (
            <div className="bg-amber-50/90 rounded-2xl p-3.5 border border-dashed border-amber-300 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs sm:text-sm font-extrabold text-amber-950">
                    {supply.isTrunkStock
                      ? 'Trunk / Rep Stock (No Permanent Shelf)'
                      : 'No Location Assigned'}
                  </p>
                  <p className="text-[11px] text-amber-800">
                    {supply.isTrunkStock
                      ? 'Optional: tap Add Location if kept on-site.'
                      : 'Tap Add Location above to map to a cart, cabinet, or shelf.'}
                  </p>
                </div>
              </div>

              {!canManageLocations && (
                <span className="text-[11px] font-semibold text-amber-800 flex items-center gap-1">
                  <Lock className="w-3 h-3" /> Coordinator/Admin needed
                </span>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {activeLocations.map((loc, index) => {
                const formattedAddress = formatDynamicAddress(loc);
                const coLocatedSupplies =
                  suppliesByAddress.get(formattedAddress.toLowerCase()) || [];
                const otherSkusAtSpot = coLocatedSupplies.filter(
                  (s) => s.catalogNo.toLowerCase() !== supply.catalogNo.toLowerCase()
                );
                const isHookLocation = /hook|hanger/i.test(formattedAddress);
                const isSharedExpanded = expandedSharedLocId === loc.id;

                return (
                  <div
                    key={loc.id}
                    className="p-3 sm:p-3.5 rounded-2xl bg-white border border-gray-200/90 shadow-2xs space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() =>
                            onLocateOnMap?.({
                              catalogNo: supply.catalogNo,
                              description: supply.description,
                              area: loc.area,
                              asset: loc.asset,
                              address: formattedAddress,
                            })
                          }
                          title="Jump to Department Floor Map and pin this location"
                          aria-label={`Locate ${formattedAddress} on Department Floor Map`}
                          className="w-9 h-9 rounded-xl bg-emerald-50 hover:bg-emerald-600 text-emerald-600 hover:text-white border border-emerald-200 hover:border-emerald-600 flex items-center justify-center shrink-0 mt-0.5 active:scale-95 transition shadow-2xs cursor-pointer"
                        >
                          <MapPin className="w-4 h-4" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                            {activeLocations.length > 1 && (
                              <span className="inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-blue-50 text-[#0078D4]">
                                {index === 0
                                  ? 'Primary Storage'
                                  : `Location #${index + 1}`}
                              </span>
                            )}
                            {onLocateOnMap && (
                              <button
                                type="button"
                                onClick={() =>
                                  onLocateOnMap({
                                    catalogNo: supply.catalogNo,
                                    description: supply.description,
                                    area: loc.area,
                                    asset: loc.asset,
                                    address: formattedAddress,
                                  })
                                }
                                className="text-[10px] font-bold text-emerald-700 hover:underline"
                              >
                                Show on Floor Map →
                              </button>
                            )}
                          </div>
                          <div className="text-base sm:text-lg font-extrabold text-gray-900 leading-snug">
                            {formattedAddress}
                          </div>
                        </div>
                      </div>

                      {canManageLocations && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleOpenEditLocation(loc)}
                            className="p-2 rounded-lg text-gray-500 hover:text-[#0078D4] hover:bg-blue-50 transition"
                            title="Edit location"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deactivateLocation(loc.id)}
                            className="p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition"
                            title="Remove location"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>

                    {otherSkusAtSpot.length > 0 && (
                      <div className="pl-10">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSharedLocId(isSharedExpanded ? null : loc.id)
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200/80 text-[11px] font-bold transition"
                        >
                          <Layers className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                          <span>
                            {isHookLocation ? 'Shared Hook' : 'Shared Spot'} (
                            {coLocatedSupplies.length} SKUs) — Check behind other items
                          </span>
                          {isSharedExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5 text-indigo-500" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 text-indigo-500" />
                          )}
                        </button>

                        {isSharedExpanded && (
                          <div className="mt-2 p-2.5 rounded-xl bg-indigo-50/50 border border-indigo-100 space-y-1.5">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-700">
                              Other SKUs Stored at This Exact Spot:
                            </p>
                            {otherSkusAtSpot.map((peer) => (
                              <button
                                key={peer.catalogNo}
                                type="button"
                                onClick={() => handleSelectSearchResult(peer.catalogNo)}
                                className="w-full text-left px-2.5 py-1.5 rounded-lg bg-white hover:bg-blue-50 border border-indigo-100 flex items-center justify-between gap-2 text-xs transition"
                              >
                                <div className="min-w-0 truncate">
                                  <span className="font-mono font-bold text-[#0078D4] mr-1.5">
                                    {peer.catalogNo}
                                  </span>
                                  <span className="text-gray-800 font-medium">
                                    {peer.description}
                                  </span>
                                </div>
                                <ArrowRight className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 3. QUANTITY ON HAND */}
        <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
          <div>
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-gray-500 flex items-center gap-1.5">
              <Package className="w-4 h-4 text-[#0078D4]" />
              Quantity On Hand
            </span>
            <div className="flex items-baseline gap-2.5 mt-1">
              <span className="text-3xl sm:text-4xl font-black text-gray-900">
                {supply.quantityOnHand}
              </span>
              <span className="text-xs font-semibold text-gray-500">
                units {supply.parLevel !== undefined ? `• Par ${supply.parLevel}` : ''}
              </span>
            </div>
          </div>

          <div className="text-right space-y-1">
            <span
              className={`inline-block text-xs font-bold px-3 py-1 rounded-full border ${stock.badgeClass}`}
            >
              {stock.label}
            </span>
            {(supply.quantityOnOrder ?? 0) > 0 && (
              <div className="text-[11px] font-bold text-[#0078D4]">
                On Order: {supply.quantityOnOrder}
              </div>
            )}
          </div>
        </div>

        {/* 4. SPECIFICATIONS, USAGE & CONTROLS TOGGLE */}
        <button
          type="button"
          onClick={() => setDetailsExpanded((prev) => !prev)}
          aria-expanded={detailsExpanded}
          className="w-full px-5 py-3 bg-slate-50 hover:bg-blue-50/70 border-t border-gray-200/80 flex items-center justify-between text-xs font-extrabold text-[#0078D4] transition"
        >
          <span className="flex items-center gap-2 uppercase tracking-wider">
            <SlidersHorizontal className="w-4 h-4" />
            <span>
              {detailsExpanded
                ? 'Hide Specifications, Usage & Controls'
                : 'Specifications, Usage History, Lots & Controls'}
            </span>
          </span>
          {detailsExpanded ? (
            <ChevronUp className="w-4 h-4" />
          ) : (
            <ChevronDown className="w-4 h-4" />
          )}
        </button>

        {/* EXPANDABLE DRAWER */}
        {detailsExpanded && (
          <div className="p-4 sm:p-5 bg-slate-50 border-t border-blue-100 space-y-3.5 animate-in fade-in duration-150">
            {/* 1. COMBINED LIFECYCLE & FLAGS CARD */}
            {canManageLocations && (
              <div className="p-3.5 bg-white rounded-2xl border border-blue-200/80 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-bold text-gray-800 flex items-center gap-1.5">
                    <ArrowRightLeft className="w-4 h-4 text-indigo-600" />
                    Lifecycle &amp; Criticality Flags
                  </span>
                  <span className="text-[10px] text-gray-400">
                    Hover or long-press an icon for details
                  </span>
                </div>

                {/* Supply Lifecycle Segmented Control */}
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'active', label: 'Active' },
                      { id: 'backorder', label: 'Backordered' },
                    ] as { id: LifecycleStatus; label: string }[]
                  ).map((opt) => {
                    const isSelected = !supply.isArchived && lifecycle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          if (supply.isArchived) {
                            setSupplyArchived(supply.catalogNo, false, 'manual_item');
                          }
                          setSupplyLifecycle(supply.catalogNo, opt.id);
                        }}
                        className={`py-1.5 px-2 rounded-xl border text-center font-bold text-[11px] transition ${
                          isSelected
                            ? opt.id === 'active'
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-amber-500 text-white border-amber-500'
                            : 'bg-gray-50 hover:bg-gray-100 text-gray-700 border-gray-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() =>
                      setSupplyArchived(supply.catalogNo, !supply.isArchived, 'manual_item')
                    }
                    className={`py-1.5 px-2 rounded-xl border text-center font-bold text-[11px] transition flex items-center justify-center gap-1 ${
                      supply.isArchived
                        ? 'bg-slate-800 text-white border-slate-800'
                        : 'bg-gray-50 hover:bg-gray-100 text-gray-700 border-gray-200'
                    }`}
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>Archived</span>
                  </button>
                </div>

                {/* 5 Criticality, Billing & Location Flags */}
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 pt-1 border-t border-gray-100">
                  {[
                    {
                      id: 'vital',
                      label: 'Case-Stopper',
                      hint: 'Case-Stopper: Vital clinical item with no immediate backup.',
                      active: supply.criticalityTier === 'vital',
                      activeCls: 'bg-red-600 text-white border-red-600',
                      icon: ShieldAlert,
                      onClick: () =>
                        setSupplyCriticality(
                          supply.catalogNo,
                          supply.criticalityTier === 'vital' ? 'standard' : 'vital'
                        ),
                    },
                    {
                      id: 'rg',
                      label: 'RG-Critical',
                      hint: 'RG-Critical: Flagged for Revenue Guardian billing audit monitoring.',
                      active: Boolean(supply.rgCritical),
                      activeCls: 'bg-purple-600 text-white border-purple-600',
                      icon: Receipt,
                      onClick: () => toggleSupplyRgCritical(supply.catalogNo),
                    },
                    {
                      id: 'trunk',
                      label: 'Trunk Stock',
                      hint: 'Trunk Stock: Rep-supplied or off-shelf stock excluded from stockout alerts.',
                      active: Boolean(supply.isTrunkStock),
                      activeCls: 'bg-slate-800 text-white border-slate-800',
                      icon: Truck,
                      onClick: () =>
                        updateSupply(supply.catalogNo, { isTrunkStock: !supply.isTrunkStock }),
                    },
                    {
                      id: 'nonbillable',
                      label: 'Non-Billable',
                      hint: 'Non-Billable: Do not scan in QSight billing.',
                      active: Boolean(supply.nonBillable),
                      activeCls: 'bg-slate-900 text-amber-300 border-slate-900',
                      icon: Ban,
                      onClick: () =>
                        updateSupply(supply.catalogNo, { nonBillable: !supply.nonBillable }),
                    },
                    {
                      id: 'nolocation',
                      label: 'No Location',
                      hint: 'No Location: Stored in Cath Lab or IR without an EP bin, rep-supplied trunk stock, research study supply, trial item without a permanent location, or virtual/billing SKU.',
                      active: Boolean(supply.hasNoLocation),
                      activeCls: 'bg-zinc-700 text-white border-zinc-700',
                      icon: MapPinOff,
                      onClick: () =>
                        updateSupply(supply.catalogNo, { hasNoLocation: !supply.hasNoLocation }),
                    },
                  ].map((flagBtn) => {
                    const Icon = flagBtn.icon;
                    return (
                      <button
                        key={flagBtn.id}
                        type="button"
                        title={flagBtn.hint}
                        onMouseEnter={() => setActiveIconHint(flagBtn.hint)}
                        onMouseLeave={() => setActiveIconHint(null)}
                        onPointerDown={() => startIconHintPress(flagBtn.hint)}
                        onPointerUp={endIconHintPress}
                        onPointerCancel={endIconHintPress}
                        onClick={flagBtn.onClick}
                        className={`py-2 px-1 rounded-xl border flex flex-col items-center justify-center gap-1 transition ${
                          flagBtn.active
                            ? flagBtn.activeCls
                            : 'bg-gray-50 hover:bg-gray-100 text-gray-600 border-gray-200'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span className="text-[10px] font-bold truncate max-w-full">
                          {flagBtn.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {activeIconHint && (
                  <div className="p-2 rounded-lg bg-slate-900 text-white text-[11px] font-medium">
                    {activeIconHint}
                  </div>
                )}
              </div>
            )}

            {/* 2. SPLIT ROW: LAB ALIASES + UDI / GTIN */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 bg-white rounded-2xl border border-gray-200/80 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-gray-700 flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-[#0078D4]" />
                    Lab Aliases
                  </span>
                  {canManageAliases && !addingAlias && (
                    <button
                      type="button"
                      onClick={() => setAddingAlias(true)}
                      className="text-[#0078D4] hover:underline font-bold flex items-center gap-0.5 text-[11px]"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add</span>
                    </button>
                  )}
                </div>

                {aliasList.length === 0 ? (
                  <p className="text-gray-400 italic text-[11px]">No lab aliases linked yet.</p>
                ) : (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {aliasList.map((a, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-900 font-semibold border border-blue-200/80 text-[11px]"
                      >
                        <span>{a}</span>
                        {canManageAliases && (
                          <button
                            type="button"
                            onClick={() => handleRemoveAlias(a)}
                            className="text-blue-400 hover:text-red-600 transition"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                )}

                {canManageAliases && addingAlias && (
                  <form onSubmit={handleAddAlias} className="flex items-center gap-1.5 pt-1">
                    <input
                      type="text"
                      autoFocus
                      value={newAliasDraft}
                      onChange={(e) => setNewAliasDraft(e.target.value)}
                      placeholder="Add alias..."
                      className="flex-1 min-w-0 px-2.5 py-1 bg-gray-50 border border-gray-200 rounded-lg text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                    />
                    <button
                      type="submit"
                      className="px-2.5 py-1 bg-[#0078D4] text-white font-bold rounded-lg text-[11px]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingAlias(false);
                        setNewAliasDraft('');
                      }}
                      className="px-2 py-1 bg-gray-100 text-gray-600 font-semibold rounded-lg text-[11px]"
                    >
                      ✕
                    </button>
                  </form>
                )}
              </div>

              <div className="p-3 bg-white rounded-2xl border border-gray-200/80 space-y-2 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-gray-700 flex items-center gap-1.5">
                    <Barcode className="w-3.5 h-3.5 text-slate-500" />
                    UDI / GTIN
                  </span>
                  {canEditProductId && !editingProductId && (
                    <button
                      type="button"
                      onClick={() => {
                        setProductIdDraft(supply.productId || '');
                        setEditingProductId(true);
                      }}
                      className="text-[#0078D4] hover:underline font-bold text-[11px]"
                    >
                      {supply.productId ? 'Edit' : '+ Link'}
                    </button>
                  )}
                </div>

                {!editingProductId ? (
                  <div>
                    <span className="font-mono font-bold text-gray-900 bg-gray-100 px-2 py-0.5 rounded text-[11px] inline-block">
                      {supply.productId || 'Not linked'}
                    </span>
                  </div>
                ) : (
                  <form onSubmit={handleSaveProductId} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      autoFocus
                      value={productIdDraft}
                      onChange={(e) => setProductIdDraft(e.target.value)}
                      placeholder="14-digit GTIN..."
                      className="flex-1 min-w-0 px-2.5 py-1 bg-gray-50 border border-gray-200 rounded-lg font-mono text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                    />
                    <button
                      type="submit"
                      className="px-2.5 py-1 bg-[#0078D4] text-white font-bold rounded-lg text-[11px]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingProductId(false)}
                      className="px-2 py-1 bg-gray-100 text-gray-600 font-semibold rounded-lg text-[11px]"
                    >
                      ✕
                    </button>
                  </form>
                )}
              </div>
            </div>

            {/* 3. COMPACT INVENTORY & COST METRICS (3x2 Grid) */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <div className="p-2.5 bg-white rounded-xl border border-gray-200/80">
                <span className="block text-[10px] font-bold text-gray-400 uppercase">
                  Catalog # (REF/CAT)
                </span>
                <span className="font-mono text-xs sm:text-sm font-black text-[#0078D4]">
                  {supply.catalogNo}
                </span>
              </div>

              <div className="p-2.5 bg-white rounded-xl border border-gray-200/80">
                <span className="block text-[10px] font-bold text-gray-400 uppercase">
                  Par Level
                </span>
                <span className="text-xs sm:text-sm font-extrabold text-gray-900">
                  {supply.parLevel ?? 'Not set'}
                </span>
              </div>

              <div className="p-2.5 bg-white rounded-xl border border-gray-200/80">
                <span className="block text-[10px] font-bold text-gray-400 uppercase">
                  Qty On Order
                </span>
                <span className="text-xs sm:text-sm font-extrabold text-gray-900">
                  {supply.quantityOnOrder ?? 0}
                </span>
              </div>

              <div className="p-2.5 bg-white rounded-xl border border-gray-200/80">
                <span className="block text-[10px] font-bold text-gray-400 uppercase flex items-center gap-0.5">
                  <DollarSign className="w-3 h-3 text-emerald-600" />
                  Unit Cost
                </span>
                <span className="text-xs sm:text-sm font-extrabold text-emerald-700">
                  {supply.unitCost !== undefined
                    ? `$${Number(supply.unitCost).toFixed(2)}`
                    : 'N/A'}
                </span>
              </div>

              <div className="p-2.5 bg-white rounded-xl border border-gray-200/80">
                <span className="block text-[10px] font-bold text-gray-400 uppercase">
                  Manufacturer
                </span>
                <span className="text-xs font-bold text-gray-800 truncate block">
                  {supply.manufacturer || 'N/A'}
                </span>
              </div>

              <div className="p-2.5 bg-white rounded-xl border border-gray-200/80">
                <span className="block text-[10px] font-bold text-gray-400 uppercase">
                  Category / Dept
                </span>
                <span className="text-xs font-bold text-gray-800 truncate block">
                  {supply.category || supply.department || 'General'}
                </span>
              </div>

              {supply.epicCdm && (
                <div className="p-2.5 bg-white rounded-xl border border-gray-200/80 col-span-2 sm:col-span-3">
                  <span className="block text-[10px] font-bold text-gray-400 uppercase">
                    Epic CDM Code
                  </span>
                  <span className="font-mono text-xs font-bold text-gray-800">
                    {supply.epicCdm}
                  </span>
                </div>
              )}
            </div>

            {/* ACTIVE LOTS */}
            {lotInfo && lotInfo.lots.length > 0 && (
              <div className="p-3 bg-white rounded-2xl border border-gray-200/80 space-y-2 text-xs">
                <div className="font-bold text-gray-700 flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-emerald-600" />
                    Active Lots ({lotInfo.activeLotCount})
                  </span>
                  <span className="text-[11px] text-gray-500">
                    Soonest Exp: <strong>{lotInfo.soonestExpiration}</strong>
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {lotInfo.lots.slice(0, 6).map((l, idx) => (
                    <div
                      key={`${l.lotNo}-${idx}`}
                      className="p-2 rounded-lg bg-gray-50 border border-gray-100 text-[11px]"
                    >
                      <div className="font-mono font-bold text-gray-800 truncate">{l.lotNo}</div>
                      <div className="text-gray-500">
                        Exp {l.expirationDate} • <strong>{l.qty} ea</strong>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 4. LOCATION VERIFICATION */}
            {activeLocations.length > 0 && (
              <div className="space-y-2">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-gray-500">
                  Location Verification &amp; Ordering Controls
                </span>

                <div className="space-y-2">
                  {activeLocations.map((loc, index) => {
                    const tokens = getDynamicBreadcrumbTokens(loc);
                    const formattedAddress = formatDynamicAddress(loc);
                    const isJustVerified = verifySuccessId === loc.id;
                    const isFirst = index === 0;
                    const isLast = index === activeLocations.length - 1;

                    return (
                      <div
                        key={loc.id}
                        className="p-3.5 bg-white rounded-2xl border border-gray-200/80 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-xs font-extrabold text-gray-900">
                            {isFirst ? 'Primary: ' : `#${index + 1}: `}
                            {formattedAddress}
                          </span>
                          {loc.lastVerified && (
                            <span className="text-[11px] text-gray-500 flex items-center gap-1">
                              <Calendar className="w-3 h-3 text-gray-400" />
                              Verified: {new Date(loc.lastVerified).toLocaleDateString()}
                              {loc.verifiedBy ? ` (${loc.verifiedBy})` : ''}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          {tokens.map((t, tIdx) => (
                            <span
                              key={tIdx}
                              className="text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-gray-100 text-gray-700 border border-gray-200/60"
                            >
                              <span className="text-gray-400 font-normal mr-1">{t.label}:</span>
                              {t.value}
                            </span>
                          ))}
                        </div>

                        {canManageLocations ? (
                          <div className="pt-2 border-t border-gray-100 flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() => handleVerify(loc.id)}
                                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
                                  isJustVerified
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200'
                                }`}
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                                <span>
                                  {isJustVerified ? 'Verified Just Now!' : 'Verify Location'}
                                </span>
                              </button>

                              {activeLocations.length > 1 && !isFirst && (
                                <button
                                  type="button"
                                  onClick={() => setPrimaryLocation(loc.id)}
                                  className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#0078D4] border border-blue-200 text-xs font-bold transition flex items-center gap-1"
                                >
                                  <Star className="w-3.5 h-3.5" />
                                  <span>Make Primary</span>
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              {activeLocations.length > 1 && (
                                <div className="flex items-center gap-1 mr-0.5">
                                  <button
                                    type="button"
                                    disabled={isFirst}
                                    onClick={() => moveLocationOrder(loc.id, 'up')}
                                    className="p-1.5 rounded-lg border border-gray-200 hover:bg-gray-50 disabled:opacity-35 text-gray-600 transition"
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isLast}
                                    onClick={() => moveLocationOrder(loc.id, 'down')}
                                    className="p-1.5 rounded-lg border border-gray-200 hover:bg-gray-50 disabled:opacity-35 text-gray-600 transition"
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}

                              <button
                                type="button"
                                onClick={() => handleOpenEditLocation(loc)}
                                className="px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50 text-gray-700 text-xs font-semibold transition flex items-center gap-1"
                              >
                                <Edit2 className="w-3.5 h-3.5 text-gray-500" />
                                <span>Modify</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => deactivateLocation(loc.id)}
                                className="px-3 py-1.5 rounded-lg border border-red-200 hover:bg-red-50 text-red-700 text-xs font-semibold transition flex items-center gap-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Deactivate</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="pt-2 border-t border-gray-100 text-[11px] text-gray-400 flex items-center gap-1">
                            <Lock className="w-3 h-3" />
                            <span>
                              Inventory Coordinator or Administrator required to verify or modify locations.
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 5. HISTORICAL & PHYSICIAN USAGE */}
            {usageHistory && (
              <div className="p-3.5 bg-white rounded-2xl border border-blue-200/80 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-extrabold text-gray-900 flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-[#0078D4]" />
                    Historical &amp; Physician Usage
                  </span>
                  {usageHistory.dateFirstAdded && (
                    <span className="text-[11px] text-gray-500 tabular-nums">
                      First Added: <strong>{usageHistory.dateFirstAdded}</strong>
                    </span>
                  )}
                </div>

                {/* Recent Physician Usage moved ABOVE date KPIs with Total Usage inline */}
                <div className="space-y-1.5 pb-2.5 border-b border-gray-100">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-gray-500 flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-[#0078D4]" />
                      Recent Physician Usage (tap for transactions &amp; encounters)
                    </span>
                    <span className="text-[11px] font-extrabold text-[#0078D4] tabular-nums">
                      Total Usage: {usageHistory.effectiveTotalUsage} ea
                    </span>
                  </div>

                  {usageHistory.topPhysicians.length > 0 ? (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {usageHistory.topPhysicians.map((doc) => (
                        <button
                          key={doc.name}
                          type="button"
                          onClick={() => setSelectedPhysicianModal(doc.name)}
                          className="px-2.5 py-1 rounded-full bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200/80 font-semibold text-[11px] transition tabular-nums"
                        >
                          {doc.name}: <strong>{doc.count}</strong>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-gray-400 italic">
                      No recent physician-attributed scans in loaded Transaction Detail history.
                    </p>
                  )}
                </div>

                {/* 3-Column Date Strip: Last Used | Last Ordered | Last Received */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-gray-200/70">
                    <span className="block text-[10px] font-bold uppercase text-gray-400">
                      Last Used
                    </span>
                    <span className="font-mono font-extrabold text-gray-900 tabular-nums">
                      {usageHistory.lastDateUsed || 'No record'}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-gray-200/70">
                    <span className="block text-[10px] font-bold uppercase text-gray-400">
                      Last Ordered
                    </span>
                    <span className="font-mono font-extrabold text-gray-900 tabular-nums">
                      {usageHistory.lastOrderDate || 'No record'}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-gray-200/70">
                    <span className="block text-[10px] font-bold uppercase text-gray-400">
                      Last Received
                    </span>
                    <span className="font-mono font-extrabold text-gray-900 tabular-nums">
                      {usageHistory.lastReceiptDate || 'No record'}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Substitute Finder Drawer */}
      <SubstituteDrawer
        key={`${supply.catalogNo}-${subDrawerInitialMode}`}
        supply={supply}
        isOpen={subDrawerOpen}
        initialMode={subDrawerInitialMode}
        onClose={() => setSubDrawerOpen(false)}
        onOpenProduct={handleSelectSearchResult}
      />

      {/* Physician Transactions & Encounters Modal */}
      {selectedPhysicianModal && (
        <PhysicianTransactionsModal
          key={`${selectedPhysicianModal}-${supply.catalogNo}`}
          physicianName={selectedPhysicianModal}
          initialCatalogNo={supply.catalogNo}
          isOpen={Boolean(selectedPhysicianModal)}
          onClose={() => setSelectedPhysicianModal(null)}
          onOpenProduct={handleSelectSearchResult}
          onFilterAllItemsInInventory={onFilterByPhysician}
        />
      )}

      {canManageLocations && (
        <AssignLocationModal
          supply={supply}
          existingLocation={editingLoc}
          isOpen={modalOpen}
          onClose={() => setModalOpen(false)}
          onSaved={() => {
            setModalOpen(false);
          }}
        />
      )}

      {flagModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-gray-100">
              <h3 className="font-bold text-gray-900 text-sm flex items-center gap-1.5">
                <Flag className="w-4 h-4 text-amber-600" />
                Flag Item for Review
              </h3>
              <button
                onClick={() => setFlagModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 text-sm font-bold px-2"
              >
                ✕
              </button>
            </div>

            {flagSubmitted ? (
              <div className="py-6 text-center space-y-2">
                <CheckCircle className="w-10 h-10 text-emerald-600 mx-auto" />
                <p className="font-bold text-gray-800 text-sm">Flag Logged Successfully</p>
                <p className="text-xs text-gray-500">
                  The Room Lead &amp; Coordinator have been notified.
                </p>
              </div>
            ) : (
              <form onSubmit={handleFlagSubmit} className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Discrepancy Type
                  </label>
                  <select
                    value={flagType}
                    onChange={(e) => setFlagType(e.target.value as typeof flagType)}
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-medium"
                  >
                    <option value="wrong_location">Wrong Location Mapped</option>
                    <option value="stock_discrepancy">
                      Count Discrepancy (Physical vs System)
                    </option>
                    <option value="barcode_scan_error">
                      Barcode Scan Error — Scanning resolves to the wrong item
                    </option>
                    <option value="substitute_needed">Need Verified Substitute</option>
                    <option value="missing_label">Missing Shelf / Bin Barcode Label</option>
                    <option value="damaged">Damaged Sterile Packaging</option>
                    <option value="other">Other Inquiry</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Details / Observations
                  </label>
                  <textarea
                    rows={3}
                    value={flagNote}
                    onChange={(e) => setFlagNote(e.target.value)}
                    placeholder="Describe what is wrong or where this item was found..."
                    className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs"
                    required
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setFlagModalOpen(false)}
                    className="px-3 py-2 text-xs font-bold text-gray-600 hover:bg-gray-100 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-xl shadow-xs"
                  >
                    Submit Review Flag
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};