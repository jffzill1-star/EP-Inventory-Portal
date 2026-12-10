import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  ClipboardList,
  Search,
  MapPin,
  MapPinOff,
  AlertTriangle,
  ArrowRight,
  Package,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  X,
  RotateCcw,
  Archive,
  Truck,
  Ban,
  CheckSquare,
  Square,
  Users,
  Calendar,
  FlaskConical,
  Sparkles,
  Info,
  ChevronRight,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { getStockStatus, searchSupplies } from '../../utils/inventoryLogic';
import { formatDynamicAddress } from '../../utils/locationFormatter';
import { getBackupSubStatus } from '../../utils/substituteHelpers';
import { PhysicianTransactionsModal } from '../common/PhysicianTransactionsModal';

interface InventoryListViewProps {
  onOpenProduct: (catalogNo: string) => void;
  onAssignLocation: (catalogNo: string) => void;
  initialFilter?: string;
  initialQuery?: string;
  initialIncludeArchived?: boolean;
  searchSubmissionId?: number;
  onQueryChange?: (query: string) => void;
  initialPhysician?: string;
  onPhysicianChange?: (physician: string) => void;
}

type SortField =
  | 'description'
  | 'catalogNo'
  | 'category'
  | 'quantityOnHand'
  | 'parLevel'
  | 'quantityOnOrder'
  | 'unitCost'
  | 'totalValue'
  | 'totalUsage'
  | 'manufacturer'
  | 'area';

interface SortRule {
  field: SortField;
  dir: 'asc' | 'desc';
}

type PhysicianTimeframe = 'all' | '7' | '30' | '60' | '90' | '365' | 'custom';

interface PhysicianItemUsage {
  usedQty: number;
  attemptedQty: number;
  totalQty: number;
  lastDate: string;
}

interface PersistedInventoryViewState {
  statusFilter: string;
  deptFilter: 'All' | 'EP' | 'Cath Lab' | 'IR' | 'General';
  zoneFilter: string;
  mfgFilter: string;
  productTypeFilter: string;
  includeArchivedInSearch: boolean;
  physicianTimeframe: PhysicianTimeframe;
  customStartDate: string;
  customEndDate: string;
  sortChain: SortRule[];
  scrollY: number;
  restoreScrollOnMount: boolean;
}

const DEFAULT_SORT_CHAIN: SortRule[] = [{ field: 'description', dir: 'asc' }];

const SORT_FIELD_LABELS: Record<SortField, string> = {
  description: 'Product Name',
  catalogNo: 'Catalog #',
  unitCost: 'Unit Cost',
  totalValue: 'Total Value',
  totalUsage: 'Total Usage',
  category: 'Product Type',
  quantityOnHand: 'On Hand',
  parLevel: 'Par Level',
  quantityOnOrder: 'Qty on Order',
  manufacturer: 'Manufacturer',
  area: 'Area (Zone)',
};

// Module-level cache so filters, chained sorts, and scroll position survive product detail navigation
let persistedViewState: PersistedInventoryViewState | null = null;
let lastHandledSearchSubmissionId = 0;

function formatCurrency(val: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(val);
}

function toISODateString(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const InventoryListView: React.FC<InventoryListViewProps> = ({
  onOpenProduct,
  onAssignLocation,
  initialFilter,
  initialQuery = '',
  initialIncludeArchived = false,
  searchSubmissionId = 0,
  onQueryChange,
  initialPhysician = '',
  onPhysicianChange,
}) => {
  const {
    supplies,
    locations,
    substituteLinks,
    analyticsState,
    activeRole,
    updateSupply,
    setSupplyArchived,
    batchUpdateSupplies,
  } = useInventory();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  const canManageLocations =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';

  const isFreshSearchOnMount =
    searchSubmissionId > 0 && searchSubmissionId !== lastHandledSearchSubmissionId;
  const restoredState = isFreshSearchOnMount ? null : persistedViewState;

  const [searchTerm, setSearchTerm] = useState(initialQuery);
  const [includeArchivedInSearch, setIncludeArchivedInSearch] = useState(() =>
    isFreshSearchOnMount
      ? Boolean(initialIncludeArchived)
      : restoredState?.includeArchivedInSearch ?? false
  );
  const [statusFilter, setStatusFilter] = useState<string>(() => {
    if (isFreshSearchOnMount) return 'all';
    if (restoredState) return restoredState.statusFilter;
    return initialFilter === 'inventory-unlocated' ? 'unlocated' : 'all';
  });
  const [deptFilter, setDeptFilter] = useState<'All' | 'EP' | 'Cath Lab' | 'IR' | 'General'>(
    () => (isFreshSearchOnMount ? 'All' : restoredState?.deptFilter ?? 'All')
  );
  const [zoneFilter, setZoneFilter] = useState<string>(
    () => (isFreshSearchOnMount ? 'all' : restoredState?.zoneFilter ?? 'all')
  );
  const [mfgFilter, setMfgFilter] = useState<string>(
    () => (isFreshSearchOnMount ? 'all' : restoredState?.mfgFilter ?? 'all')
  );
  const [productTypeFilter, setProductTypeFilter] = useState<string>(
    () => (isFreshSearchOnMount ? 'all' : restoredState?.productTypeFilter ?? 'all')
  );

  // Direct Physician dropdown + Timeframe sub-filter
  const [selectedPhysician, setSelectedPhysician] = useState<string>(
    isFreshSearchOnMount ? 'all' : initialPhysician || 'all'
  );
  const [physicianTimeframe, setPhysicianTimeframe] = useState<PhysicianTimeframe>(
    () => (isFreshSearchOnMount ? 'all' : restoredState?.physicianTimeframe ?? 'all')
  );
  const [customStartDate, setCustomStartDate] = useState<string>(
    () => (isFreshSearchOnMount ? '' : restoredState?.customStartDate ?? '')
  );
  const [customEndDate, setCustomEndDate] = useState<string>(
    () => (isFreshSearchOnMount ? '' : restoredState?.customEndDate ?? '')
  );

  // Chained multi-level sort stack
  const [sortChain, setSortChain] = useState<SortRule[]>(() =>
    persistedViewState?.sortChain && persistedViewState.sortChain.length > 0
      ? persistedViewState.sortChain
      : DEFAULT_SORT_CHAIN
  );

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedCatalogs, setSelectedCatalogs] = useState<Set<string>>(new Set());
  const [showCardLegend, setShowCardLegend] = useState(false);
  const [mdModalTarget, setMdModalTarget] = useState<{
    physicianName: string;
    catalogNo: string;
  } | null>(null);

  // Sync persisted filter & sort state on every change
  useEffect(() => {
    persistedViewState = {
      statusFilter,
      deptFilter,
      zoneFilter,
      mfgFilter,
      productTypeFilter,
      includeArchivedInSearch,
      physicianTimeframe,
      customStartDate,
      customEndDate,
      sortChain,
      scrollY: persistedViewState?.scrollY ?? 0,
      restoreScrollOnMount: persistedViewState?.restoreScrollOnMount ?? false,
    };
  }, [
    statusFilter,
    deptFilter,
    zoneFilter,
    mfgFilter,
    productTypeFilter,
    includeArchivedInSearch,
    physicianTimeframe,
    customStartDate,
    customEndDate,
    sortChain,
  ]);

  // Reset prior inventory filters whenever a fresh search is submitted from Home or Quick Search
  useEffect(() => {
    if (searchSubmissionId > 0 && searchSubmissionId !== lastHandledSearchSubmissionId) {
      lastHandledSearchSubmissionId = searchSubmissionId;
      setIncludeArchivedInSearch(Boolean(initialIncludeArchived));
      setStatusFilter('all');
      setDeptFilter('All');
      setZoneFilter('all');
      setMfgFilter('all');
      setProductTypeFilter('all');
      setSelectedPhysician('all');
      setPhysicianTimeframe('all');
      setCustomStartDate('');
      setCustomEndDate('');
      if (persistedViewState) {
        persistedViewState.scrollY = 0;
        persistedViewState.restoreScrollOnMount = false;
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [searchSubmissionId, initialIncludeArchived]);

  // Restore scroll position when returning from a product card
  useEffect(() => {
    if (isFreshSearchOnMount) return;
    if (persistedViewState?.restoreScrollOnMount && persistedViewState.scrollY > 0) {
      const targetY = persistedViewState.scrollY;
      persistedViewState.restoreScrollOnMount = false;
      const timer = window.setTimeout(() => {
        window.scrollTo({ top: targetY, behavior: 'auto' });
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [isFreshSearchOnMount]);

  useEffect(() => {
    setSearchTerm(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    if (initialPhysician) {
      setSelectedPhysician(initialPhysician);
    }
  }, [initialPhysician]);

  const handleOpenProductWithScrollSave = (catalogNo: string) => {
    if (persistedViewState) {
      persistedViewState.scrollY = window.scrollY;
      persistedViewState.restoreScrollOnMount = true;
    }
    onOpenProduct(catalogNo);
  };

  const handleUpdateSearch = (val: string) => {
    setSearchTerm(val);
    onQueryChange?.(val);
  };

  const handlePhysicianChange = (val: string) => {
    setSelectedPhysician(val);
    onPhysicianChange?.(val === 'all' ? '' : val);
    if (val === 'all') {
      setPhysicianTimeframe('all');
      setCustomStartDate('');
      setCustomEndDate('');
    }
  };

  const locationsByCatalog = useMemo(() => {
    const map = new Map<string, typeof locations>();
    locations.forEach((loc) => {
      if (!loc.active) return;
      const key = loc.catalogNo.toLowerCase();
      const existing = map.get(key) || [];
      existing.push(loc);
      map.set(key, existing);
    });
    return map;
  }, [locations]);

  // Compute earliest date in imported analytics history for the "All Time (since YYYY-MM-DD)" label
  const earliestDataDate = useMemo(() => {
    let earliest: string | undefined;
    const consider = (iso?: string) => {
      if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return;
      if (!earliest || iso < earliest) earliest = iso;
    };
    for (const rollup of analyticsState.transactionRollups || []) {
      consider(rollup.date);
    }
    if (!earliest) {
      for (const m of Object.values(analyticsState.monthlyUsageRollups || {})) {
        if (m.month && /^\d{4}-\d{2}$/.test(m.month)) {
          consider(`${m.month}-01`);
        }
      }
    }
    if (!earliest) {
      Object.values(analyticsState.usagePacing || {}).forEach((rec) => {
        consider(rec.dateFirstAdded);
      });
    }
    return earliest;
  }, [
    analyticsState.transactionRollups,
    analyticsState.monthlyUsageRollups,
    analyticsState.usagePacing,
  ]);

  const activeTimeframeShortLabel = useMemo(() => {
    if (physicianTimeframe === 'all') return 'All Time';
    if (physicianTimeframe === 'custom') {
      if (customStartDate || customEndDate) {
        return `${customStartDate || 'Start'}–${customEndDate || 'Now'}`;
      }
      return 'Custom';
    }
    return `${physicianTimeframe}d`;
  }, [physicianTimeframe, customStartDate, customEndDate]);

  // Compute active date bounds for the Physician Timeframe filter
  const { minDateIso, maxDateIso } = useMemo(() => {
    if (selectedPhysician === 'all' || physicianTimeframe === 'all') {
      return {
        minDateIso: undefined as string | undefined,
        maxDateIso: undefined as string | undefined,
      };
    }
    if (physicianTimeframe === 'custom') {
      return {
        minDateIso: customStartDate || undefined,
        maxDateIso: customEndDate || undefined,
      };
    }
    const days = Number(physicianTimeframe);
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    return {
      minDateIso: toISODateString(cutoff),
      maxDateIso: undefined,
    };
  }, [selectedPhysician, physicianTimeframe, customStartDate, customEndDate]);

  // Collect all available physicians + cumulative department usage (all-time & active timeframe) + selected physician usage
  const {
    availablePhysicians,
    selectedPhysicianUsageByCat,
    totalUsageByCat,
    periodDeptUsageByCat,
  } = useMemo(() => {
    const docSet = new Set<string>();
    const selectedDocMap = new Map<string, PhysicianItemUsage>();
    const pacingMap = new Map<string, { totalUsage: number; lastDate?: string }>();
    const txAllTimeMap = new Map<string, { totalUsage: number; lastDate?: string }>();
    const txPeriodMap = new Map<string, number>();

    Object.entries(analyticsState.usagePacing || {}).forEach(([catKey, rec]) => {
      const upper = catKey.trim().toUpperCase();
      pacingMap.set(upper, {
        totalUsage: rec.totalUsage || 0,
        lastDate: rec.lastDateUsed,
      });
    });

    const isDateInRange = (dateIso: string): boolean => {
      if (!dateIso) return false;
      if (minDateIso && dateIso < minDateIso) return false;
      if (maxDateIso && dateIso > maxDateIso) return false;
      return true;
    };

    const addSelectedDocUsage = (
      catUpper: string,
      date: string,
      usedDelta: number,
      attemptedDelta: number
    ) => {
      const existing = selectedDocMap.get(catUpper) || {
        usedQty: 0,
        attemptedQty: 0,
        totalQty: 0,
        lastDate: date,
      };
      existing.usedQty += usedDelta;
      existing.attemptedQty += attemptedDelta;
      existing.totalQty += usedDelta + attemptedDelta;
      if (date && (!existing.lastDate || date > existing.lastDate)) {
        existing.lastDate = date;
      }
      selectedDocMap.set(catUpper, existing);
    };

    const selectedDocLower =
      selectedPhysician !== 'all' ? selectedPhysician.trim().toLowerCase() : '';

    for (const rollup of analyticsState.transactionRollups || []) {
      const inRange = isDateInRange(rollup.date);

      Object.entries(rollup.items || {}).forEach(([catKey, metrics]) => {
        const upper = catKey.trim().toUpperCase();
        const txQty = (metrics.used || 0) + (metrics.wasteAttempted || 0);
        if (txQty <= 0) return;

        const currAll = txAllTimeMap.get(upper) || { totalUsage: 0, lastDate: undefined };
        currAll.totalUsage += txQty;
        if (!currAll.lastDate || rollup.date > currAll.lastDate) {
          currAll.lastDate = rollup.date;
        }
        txAllTimeMap.set(upper, currAll);

        if (inRange) {
          txPeriodMap.set(upper, (txPeriodMap.get(upper) || 0) + txQty);
        }
      });

      for (const cluster of rollup.physicianClusters || []) {
        const docName = (cluster.leadPhysician || '').trim();
        if (!docName) continue;
        docSet.add(docName);

        if (
          selectedDocLower &&
          docName.toLowerCase() === selectedDocLower &&
          inRange
        ) {
          Object.entries(cluster.catalogCounts || {}).forEach(([cat, count]) => {
            if (count > 0) {
              addSelectedDocUsage(cat.trim().toUpperCase(), rollup.date, count, 0);
            }
          });
        }
      }

      for (const ev of rollup.wasteEvents || []) {
        if (ev.bucket !== 'opened_attempted') continue;
        const docName = (ev.leadPhysician || '').trim();
        if (!docName) continue;
        docSet.add(docName);

        if (
          selectedDocLower &&
          docName.toLowerCase() === selectedDocLower &&
          isDateInRange(ev.date)
        ) {
          addSelectedDocUsage(ev.catalogNo.trim().toUpperCase(), ev.date, 0, ev.qty || 1);
        }
      }
    }

    // Merge all-time department totals without double-counting overlapping pacing & transaction reports
    const overallMap = new Map<string, { totalUsage: number; lastDate?: string }>();
    const allCats = new Set<string>([
      ...pacingMap.keys(),
      ...txAllTimeMap.keys(),
      ...selectedDocMap.keys(),
    ]);
    allCats.forEach((upper) => {
      const p = pacingMap.get(upper);
      const t = txAllTimeMap.get(upper);
      const d = selectedDocMap.get(upper);
      const bestTotal = Math.max(p?.totalUsage || 0, t?.totalUsage || 0, d?.totalQty || 0);
      let latest = p?.lastDate;
      if (t?.lastDate && (!latest || t.lastDate > latest)) latest = t.lastDate;
      if (d?.lastDate && (!latest || d.lastDate > latest)) latest = d.lastDate;
      overallMap.set(upper, { totalUsage: bestTotal, lastDate: latest });
    });

    // Period-aligned department usage for the active timeframe (guarantees Dept Usage >= MD Usage)
    const periodMap = new Map<string, number>();
    const isAllTime = physicianTimeframe === 'all';
    allCats.forEach((upper) => {
      const docQty = selectedDocMap.get(upper)?.totalQty || 0;
      if (isAllTime) {
        periodMap.set(upper, Math.max(overallMap.get(upper)?.totalUsage || 0, docQty));
      } else {
        periodMap.set(upper, Math.max(txPeriodMap.get(upper) || 0, docQty));
      }
    });

    return {
      availablePhysicians: Array.from(docSet).sort((a, b) => a.localeCompare(b)),
      selectedPhysicianUsageByCat: selectedDocMap,
      totalUsageByCat: overallMap,
      periodDeptUsageByCat: periodMap,
    };
  }, [
    analyticsState.transactionRollups,
    analyticsState.usagePacing,
    selectedPhysician,
    physicianTimeframe,
    minDateIso,
    maxDateIso,
  ]);

  const activeSuppliesCount = useMemo(
    () => supplies.filter((s) => !s.isArchived).length,
    [supplies]
  );

  const archivedSuppliesCount = useMemo(
    () => supplies.filter((s) => Boolean(s.isArchived)).length,
    [supplies]
  );

  const researchSuppliesCount = useMemo(
    () => supplies.filter((s) => !s.isArchived && Boolean(s.isResearch)).length,
    [supplies]
  );

  const mappedSuppliesCount = useMemo(
    () =>
      supplies.filter(
        (s) => !s.isArchived && locationsByCatalog.has(s.catalogNo.toLowerCase())
      ).length,
    [supplies, locationsByCatalog]
  );

  const availableZones = useMemo(() => {
    const set = new Set<string>();
    locations.forEach((l) => {
      if (l.active && l.area.trim()) set.add(l.area.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [locations]);

  const availableManufacturers = useMemo(() => {
    const set = new Set<string>();
    supplies.forEach((s) => {
      if (s.manufacturer && s.manufacturer.trim()) set.add(s.manufacturer.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [supplies]);

  const availableProductTypes = useMemo(() => {
    const set = new Set<string>();
    supplies.forEach((s) => {
      if (s.category && s.category.trim()) set.add(s.category.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [supplies]);

  const getDefaultDirForField = (field: SortField): 'asc' | 'desc' => {
    if (
      field === 'quantityOnOrder' ||
      field === 'parLevel' ||
      field === 'unitCost' ||
      field === 'totalValue' ||
      field === 'totalUsage'
    ) {
      return 'desc';
    }
    return 'asc';
  };

  const handleAddSortRule = (field: SortField) => {
    setSortChain((prev) => {
      const existingIdx = prev.findIndex((r) => r.field === field);
      if (existingIdx !== -1) {
        const next = [...prev];
        next[existingIdx] = {
          ...next[existingIdx],
          dir: next[existingIdx].dir === 'asc' ? 'desc' : 'asc',
        };
        return next;
      }
      // If only default description sort is active and user picks a new primary, append so chaining is effortless
      return [...prev, { field, dir: getDefaultDirForField(field) }];
    });
  };

  const handleFlipSortRule = (field: SortField) => {
    setSortChain((prev) =>
      prev.map((r) =>
        r.field === field ? { ...r, dir: r.dir === 'asc' ? 'desc' : 'asc' } : r
      )
    );
  };

  const handleRemoveSortRule = (field: SortField) => {
    setSortChain((prev) => {
      const next = prev.filter((r) => r.field !== field);
      return next.length > 0 ? next : DEFAULT_SORT_CHAIN;
    });
  };

  const filteredAndSortedSupplies = useMemo(() => {
    const hasSearch = searchTerm.trim() !== '';
    const baseList = hasSearch ? searchSupplies(supplies, searchTerm) : supplies;

    const filtered = baseList.filter((s) => {
      const isArchived = Boolean(s.isArchived);

      if (statusFilter === 'archived') {
        if (!isArchived) return false;
      } else {
        if (isArchived && !includeArchivedInSearch) return false;
      }

      const itemLocs = locationsByCatalog.get(s.catalogNo.toLowerCase()) || [];
      const isLocated = itemLocs.length > 0;

      if (
        statusFilter === 'unlocated' &&
        (isLocated || s.isTrunkStock || s.hasNoLocation)
      ) {
        return false;
      }
      if (statusFilter === 'located' && !isLocated) return false;
      if (statusFilter === 'research' && !s.isResearch) return false;
      if (statusFilter === 'low_stock') {
        const st = getStockStatus(s.quantityOnHand, s.parLevel);
        if (st.status !== 'low' && st.status !== 'critical') return false;
      }

      if (deptFilter !== 'All' && s.department !== deptFilter) {
        return false;
      }

      if (zoneFilter !== 'all') {
        const inZone = itemLocs.some(
          (l) => l.area.toLowerCase() === zoneFilter.toLowerCase()
        );
        if (!inZone) return false;
      }

      if (mfgFilter !== 'all') {
        if ((s.manufacturer || '').toLowerCase() !== mfgFilter.toLowerCase()) {
          return false;
        }
      }

      if (productTypeFilter !== 'all') {
        if ((s.category || '').toLowerCase() !== productTypeFilter.toLowerCase()) {
          return false;
        }
      }

      if (selectedPhysician !== 'all') {
        const catUpper = s.catalogNo.trim().toUpperCase();
        if (!selectedPhysicianUsageByCat.has(catUpper)) return false;
      }

      return true;
    });

    const compareByField = (a: (typeof supplies)[number], b: (typeof supplies)[number], field: SortField): number => {
      switch (field) {
        case 'catalogNo':
          return a.catalogNo.localeCompare(b.catalogNo, undefined, {
            numeric: true,
            sensitivity: 'base',
          });

        case 'category': {
          const catA = (a.category || '').trim();
          const catB = (b.category || '').trim();
          if (!catA && !catB) return 0;
          if (!catA) return 1;
          if (!catB) return -1;
          return catA.localeCompare(catB, undefined, { sensitivity: 'base' });
        }

        case 'quantityOnHand':
          return a.quantityOnHand - b.quantityOnHand;

        case 'parLevel': {
          const parA = a.parLevel ?? -1;
          const parB = b.parLevel ?? -1;
          if (parA === -1 && parB === -1) return 0;
          if (parA === -1) return 1;
          if (parB === -1) return -1;
          return parA - parB;
        }

        case 'quantityOnOrder':
          return (a.quantityOnOrder ?? 0) - (b.quantityOnOrder ?? 0);

        case 'unitCost': {
          const costA = a.unitCost ?? -1;
          const costB = b.unitCost ?? -1;
          if (costA === -1 && costB === -1) return 0;
          if (costA === -1) return 1;
          if (costB === -1) return -1;
          return costA - costB;
        }

        case 'totalValue': {
          const valA = (a.unitCost ?? 0) * (a.quantityOnHand || 0);
          const valB = (b.unitCost ?? 0) * (b.quantityOnHand || 0);
          return valA - valB;
        }

        case 'totalUsage': {
          const catA = a.catalogNo.trim().toUpperCase();
          const catB = b.catalogNo.trim().toUpperCase();
          const useA =
            selectedPhysician !== 'all'
              ? selectedPhysicianUsageByCat.get(catA)?.totalQty ?? 0
              : totalUsageByCat.get(catA)?.totalUsage ?? 0;
          const useB =
            selectedPhysician !== 'all'
              ? selectedPhysicianUsageByCat.get(catB)?.totalQty ?? 0
              : totalUsageByCat.get(catB)?.totalUsage ?? 0;
          return useA - useB;
        }

        case 'manufacturer': {
          const mfgA = (a.manufacturer || '').trim();
          const mfgB = (b.manufacturer || '').trim();
          if (!mfgA && !mfgB) return 0;
          if (!mfgA) return 1;
          if (!mfgB) return -1;
          return mfgA.localeCompare(mfgB, undefined, { sensitivity: 'base' });
        }

        case 'area': {
          const locA = locationsByCatalog.get(a.catalogNo.toLowerCase())?.[0]?.area || '';
          const locB = locationsByCatalog.get(b.catalogNo.toLowerCase())?.[0]?.area || '';
          if (!locA && !locB) return 0;
          if (!locA) return 1;
          if (!locB) return -1;
          return locA.localeCompare(locB, undefined, { sensitivity: 'base' });
        }

        case 'description':
        default:
          return a.description.localeCompare(b.description, undefined, {
            numeric: true,
            sensitivity: 'base',
          });
      }
    };

    // Always keep Best Match relevance order from searchSupplies while a search query is active
    if (hasSearch) {
      return filtered;
    }

    return [...filtered].sort((a, b) => {
      for (const rule of sortChain) {
        const cmp = compareByField(a, b, rule.field);
        if (cmp !== 0) {
          return rule.dir === 'asc' ? cmp : -cmp;
        }
      }
      return 0;
    });
  }, [
    supplies,
    locationsByCatalog,
    searchTerm,
    includeArchivedInSearch,
    statusFilter,
    deptFilter,
    zoneFilter,
    mfgFilter,
    productTypeFilter,
    selectedPhysician,
    selectedPhysicianUsageByCat,
    totalUsageByCat,
    sortChain,
  ]);

  // Summary cost & usage metrics for selected Physician + Timeframe
  const physicianSummary = useMemo(() => {
    if (selectedPhysician === 'all') return null;
    let totalUnits = 0;
    let estSpend = 0;
    for (const s of filteredAndSortedSupplies) {
      const stats = selectedPhysicianUsageByCat.get(s.catalogNo.trim().toUpperCase());
      if (!stats) continue;
      totalUnits += stats.totalQty;
      estSpend += stats.totalQty * (s.unitCost ?? 0);
    }
    return {
      skuCount: filteredAndSortedSupplies.length,
      totalUnits,
      estSpend,
    };
  }, [selectedPhysician, filteredAndSortedSupplies, selectedPhysicianUsageByCat]);

  const isDefaultSort =
    sortChain.length === 1 &&
    sortChain[0].field === 'description' &&
    sortChain[0].dir === 'asc';

  const hasActiveFilters =
    searchTerm.trim() !== '' ||
    includeArchivedInSearch ||
    statusFilter !== 'all' ||
    deptFilter !== 'All' ||
    zoneFilter !== 'all' ||
    mfgFilter !== 'all' ||
    productTypeFilter !== 'all' ||
    selectedPhysician !== 'all' ||
    !isDefaultSort;

  const handleResetFilters = () => {
    handleUpdateSearch('');
    setIncludeArchivedInSearch(false);
    setStatusFilter('all');
    setDeptFilter('All');
    setZoneFilter('all');
    setMfgFilter('all');
    setProductTypeFilter('all');
    handlePhysicianChange('all');
    setSortChain(DEFAULT_SORT_CHAIN);
    persistedViewState = null;
  };

  const toggleSelectItem = (catalogNo: string) => {
    setSelectedCatalogs((prev) => {
      const next = new Set(prev);
      if (next.has(catalogNo)) next.delete(catalogNo);
      else next.add(catalogNo);
      if (next.size === 0) setSelectionMode(false);
      return next;
    });
  };

  const handleSelectAllVisible = () => {
    setSelectionMode(true);
    if (selectedCatalogs.size === filteredAndSortedSupplies.length) {
      setSelectedCatalogs(new Set());
      setSelectionMode(false);
    } else {
      setSelectedCatalogs(new Set(filteredAndSortedSupplies.map((s) => s.catalogNo)));
    }
  };

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedCatalogs(new Set());
  };

  const startLongPress = (catalogNo: string) => {
    if (!canManageLocations) return;
    longPressTimerRef.current = window.setTimeout(() => {
      setSelectionMode(true);
      setSelectedCatalogs((prev) => new Set(prev).add(catalogNo));
    }, 450);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleBatchAction = (
    action:
      | 'archive'
      | 'unarchive'
      | 'set_trunk_stock'
      | 'set_non_billable'
      | 'set_no_location'
      | 'set_research'
  ) => {
    const list = Array.from(selectedCatalogs);
    if (list.length === 0) return;
    if (action === 'set_research') {
      list.forEach((cat) => updateSupply(cat, { isResearch: true }));
    } else {
      batchUpdateSupplies(list, action);
    }
    exitSelectionMode();
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-5 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-lg font-bold text-gray-900 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-slate-700" />
            Clinical Master Inventory
          </h1>
          <p className="text-xs text-gray-500">
            {activeSuppliesCount} active SKUs • {mappedSuppliesCount} mapped
            {researchSuppliesCount > 0 ? ` • ${researchSuppliesCount} research` : ''}
            {archivedSuppliesCount > 0 ? ` • ${archivedSuppliesCount} archived` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setShowCardLegend((prev) => !prev)}
            aria-expanded={showCardLegend}
            title="View Card Legend & metric definitions"
            className={`px-2.5 py-1 rounded-full text-xs font-bold border transition flex items-center gap-1.5 ${
              showCardLegend
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50 hover:border-indigo-300'
            }`}
          >
            <Info className="w-3.5 h-3.5" />
            <span>Card Legend</span>
          </button>
          {canManageLocations && (
            <button
              type="button"
              onClick={handleSelectAllVisible}
              className={`px-3 py-1 rounded-full text-xs font-bold border transition flex items-center gap-1.5 ${
                selectionMode
                  ? 'bg-[#0078D4] text-white border-[#0078D4]'
                  : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
              }`}
            >
              {selectionMode && selectedCatalogs.size === filteredAndSortedSupplies.length ? (
                <CheckSquare className="w-3.5 h-3.5" />
              ) : (
                <Square className="w-3.5 h-3.5" />
              )}
              <span>
                {selectionMode
                  ? selectedCatalogs.size === filteredAndSortedSupplies.length
                    ? 'Deselect All'
                    : 'Select All'
                  : 'Select All'}
              </span>
            </button>
          )}
          <span className="text-xs font-bold px-3 py-1 rounded-full bg-blue-50 text-[#0078D4] border border-blue-100 tabular-nums">
            Showing {filteredAndSortedSupplies.length}
          </span>
        </div>
      </div>

      {/* Interactive Card Legend Popover */}
      {showCardLegend && (
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3 text-xs text-slate-700">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Info className="w-4 h-4 text-indigo-600" />
              <span>Inventory Card Legend &amp; Metric Definitions</span>
            </div>
            <button
              type="button"
              onClick={() => setShowCardLegend(false)}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition"
              aria-label="Close card legend"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-white rounded-xl p-3 border border-slate-200/80 space-y-1.5">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-700">
                Usage &amp; Date Scope
              </div>
              <p>
                <strong className="text-slate-900">MD Usage (Period):</strong> Units used or
                opened-attempted by the selected physician during the active timeframe.{' '}
                <span className="text-indigo-700 font-semibold">Click the badge</span> to inspect
                chronological Transaction Details &amp; Clinical Encounters.
              </p>
              <p>
                <strong className="text-slate-900">Last Used by MD:</strong> Most recent procedure
                date the selected physician scanned this item within the active timeframe.
              </p>
              <p>
                <strong className="text-slate-900">Dept Usage (Period):</strong> Cumulative
                department-wide consumption across all physicians over the same timeframe
                {earliestDataDate
                  ? ` (All Time covers history since ${earliestDataDate})`
                  : ''}
                .
              </p>
            </div>

            <div className="bg-white rounded-xl p-3 border border-slate-200/80 space-y-1.5">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
                Badges &amp; Bottom Quick-Action Icons
              </div>
              <p>
                <strong className="text-slate-900">Backup Sub:</strong> Type 2 backorder-only
                alternate. Excluded from Huddle, Watchlist, Burn &amp; Forecast alerts unless its
                linked primary item is marked <em>Backorder</em>.
              </p>
              <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px]">
                <span className="inline-flex items-center gap-1.5">
                  <MapPinOff className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                  <span>No EP Location / Trial / Cath</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                  <span>Trunk Stock (Rep)</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <FlaskConical className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                  <span>Research / Trial</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Ban className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>Non-Billable SKU</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Archive className="w-3.5 h-3.5 text-red-600 shrink-0" />
                  <span>Archive / Restore</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>Assign Storage Location</span>
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Contextual Bulk Action Bar */}
      {canManageLocations && selectionMode && selectedCatalogs.size > 0 && (
        <div className="sticky top-16 z-30 bg-slate-900 text-white rounded-2xl p-3 shadow-xl flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 text-xs font-bold">
            <span className="px-2.5 py-1 rounded-full bg-[#0078D4] text-white">
              {selectedCatalogs.size} selected
            </span>
            <button
              type="button"
              onClick={exitSelectionMode}
              className="text-slate-300 hover:text-white underline text-[11px]"
            >
              Cancel
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {selectedCatalogs.size === 1 && (
              <button
                type="button"
                onClick={() => {
                  const only = Array.from(selectedCatalogs)[0];
                  exitSelectionMode();
                  onAssignLocation(only);
                }}
                title="Map Location"
                className="px-2.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>Map</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleBatchAction('set_no_location')}
              title="Mark No Location"
              className="px-2.5 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold flex items-center gap-1"
            >
              <MapPinOff className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">No Location</span>
            </button>
            <button
              type="button"
              onClick={() => handleBatchAction('set_trunk_stock')}
              title="Mark Trunk Stock"
              className="px-2.5 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold flex items-center gap-1"
            >
              <Truck className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Trunk</span>
            </button>
            <button
              type="button"
              onClick={() => handleBatchAction('set_research')}
              title="Mark as Research Item"
              className="px-2.5 py-1.5 rounded-xl bg-purple-700 hover:bg-purple-600 text-white text-xs font-bold flex items-center gap-1"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Research</span>
            </button>
            <button
              type="button"
              onClick={() => handleBatchAction('set_non_billable')}
              title="Mark Non-Billable"
              className="px-2.5 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold flex items-center gap-1"
            >
              <Ban className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Non-Billable</span>
            </button>
            <button
              type="button"
              onClick={() =>
                handleBatchAction(statusFilter === 'archived' ? 'unarchive' : 'archive')
              }
              title={statusFilter === 'archived' ? 'Restore Selected' : 'Archive Selected'}
              className="px-2.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>{statusFilter === 'archived' ? 'Restore' : 'Archive'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Search, Filter & Chained Sort Toolbar */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs space-y-3">
        {/* Search Bar + Include Archived Radial Toggle */}
        <div className="space-y-1.5">
          <div className="relative flex items-center">
            <Search className="w-5 h-5 text-gray-400 absolute left-3.5 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchTerm}
              onChange={(e) => handleUpdateSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  searchInputRef.current?.blur();
                }
              }}
              placeholder="Search catalog, item name, alias, product type, or manufacturer..."
              className="w-full pl-11 pr-10 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => handleUpdateSearch('')}
                className="absolute right-3 p-1 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-200"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {statusFilter !== 'archived' && (
            <div className="flex items-center justify-end px-1">
              <button
                type="button"
                role="radio"
                aria-checked={includeArchivedInSearch}
                onClick={() => setIncludeArchivedInSearch((prev) => !prev)}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-gray-600 hover:text-[#0078D4] transition"
              >
                <span
                  className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center transition ${
                    includeArchivedInSearch ? 'border-[#0078D4]' : 'border-gray-400'
                  }`}
                >
                  {includeArchivedInSearch && (
                    <span className="w-2 h-2 rounded-full bg-[#0078D4]" />
                  )}
                </span>
                <span>Include Archived Supplies</span>
              </button>
            </div>
          )}
        </div>

        {/* Status, Research, Archived & Department Filter Pills */}
        <div className="flex items-center gap-2 overflow-x-auto text-xs pb-0.5">
          <button
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition shrink-0 ${
              statusFilter === 'all'
                ? 'bg-slate-800 text-white'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            All Items
          </button>
          <button
            onClick={() => setStatusFilter('unlocated')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition flex items-center gap-1.5 shrink-0 ${
              statusFilter === 'unlocated'
                ? 'bg-amber-600 text-white'
                : 'bg-amber-50 text-amber-700 hover:bg-amber-100'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Needs Location</span>
          </button>
          <button
            onClick={() => setStatusFilter('located')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition shrink-0 ${
              statusFilter === 'located'
                ? 'bg-emerald-600 text-white'
                : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
            }`}
          >
            Mapped Only
          </button>
          <button
            onClick={() => setStatusFilter('low_stock')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition shrink-0 ${
              statusFilter === 'low_stock'
                ? 'bg-red-600 text-white'
                : 'bg-red-50 text-red-700 hover:bg-red-100'
            }`}
          >
            Low / Critical Stock
          </button>
          <button
            onClick={() => setStatusFilter('research')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition flex items-center gap-1.5 shrink-0 ${
              statusFilter === 'research'
                ? 'bg-purple-600 text-white'
                : 'bg-purple-50 text-purple-700 hover:bg-purple-100'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5" />
            <span>Research ({researchSuppliesCount})</span>
          </button>
          <button
            onClick={() => setStatusFilter('archived')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition flex items-center gap-1.5 shrink-0 ${
              statusFilter === 'archived'
                ? 'bg-slate-700 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Archived ({archivedSuppliesCount})</span>
          </button>

          <div className="h-4 w-px bg-gray-200 mx-0.5 shrink-0" />

          {(['All', 'EP', 'Cath Lab', 'IR', 'General'] as const).map((dept) => (
            <button
              key={dept}
              type="button"
              onClick={() => setDeptFilter(dept)}
              className={`px-2.5 py-1.5 rounded-lg font-semibold transition shrink-0 ${
                deptFilter === dept
                  ? 'bg-[#0078D4] text-white'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {dept === 'All' ? 'All Depts' : dept}
            </button>
          ))}
        </div>

        {/* Secondary Filters: Product Type, Area, Manufacturer, Physician, Add Sort Level */}
        <div className="pt-2.5 border-t border-gray-100 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
          <div className="sm:col-span-2">
            <select
              value={productTypeFilter}
              onChange={(e) => setProductTypeFilter(e.target.value)}
              aria-label="Filter by Product Type"
              className="w-full px-2.5 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
            >
              <option value="all">Product Type: All</option>
              {availableProductTypes.map((pt) => (
                <option key={pt} value={pt}>
                  {pt}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <select
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value)}
              aria-label="Filter by Area (Zone)"
              className="w-full px-2.5 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
            >
              <option value="all">Area (Zone): All</option>
              {availableZones.map((zone) => (
                <option key={zone} value={zone}>
                  Zone: {zone}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <select
              value={mfgFilter}
              onChange={(e) => setMfgFilter(e.target.value)}
              aria-label="Filter by Manufacturer"
              className="w-full px-2.5 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
            >
              <option value="all">Manufacturer: All</option>
              {availableManufacturers.map((mfg) => (
                <option key={mfg} value={mfg}>
                  Mfg: {mfg}
                </option>
              ))}
            </select>
          </div>

          {/* Direct Physician Dropdown */}
          <div className="sm:col-span-3">
            <div className="relative">
              <Users className="w-3.5 h-3.5 text-indigo-500 absolute left-2.5 top-2.5 pointer-events-none" />
              <select
                value={selectedPhysician}
                onChange={(e) => handlePhysicianChange(e.target.value)}
                aria-label="Filter by Physician"
                className={`w-full pl-8 pr-2 py-2 border rounded-xl text-xs font-bold focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4] ${
                  selectedPhysician !== 'all'
                    ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                    : 'bg-gray-50 border-gray-200 text-gray-700'
                }`}
              >
                <option value="all">Physician: All</option>
                {availablePhysicians.map((doc) => (
                  <option key={doc} value={doc}>
                    MD: {doc}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Add Sort Priority Dropdown */}
          <div className="sm:col-span-3">
            <div className="relative">
              <ArrowUpDown
                className={`w-3.5 h-3.5 absolute left-2.5 top-2.5 pointer-events-none ${
                  searchTerm.trim() !== '' ? 'text-gray-400' : 'text-[#0078D4]'
                }`}
              />
              <select
                value=""
                disabled={searchTerm.trim() !== ''}
                onChange={(e) => {
                  if (e.target.value) {
                    handleAddSortRule(e.target.value as SortField);
                  }
                }}
                aria-label="Add sort priority"
                title={
                  searchTerm.trim() !== ''
                    ? 'Best Match sorting is active while searching'
                    : 'Add a sort priority'
                }
                className={`w-full pl-8 pr-2 py-2 border rounded-xl text-xs font-bold focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4] ${
                  searchTerm.trim() !== ''
                    ? 'bg-gray-100 border-gray-200 text-gray-400 cursor-not-allowed'
                    : 'bg-blue-50/70 border-blue-200/80 text-[#0078D4]'
                }`}
              >
                <option value="">
                  {searchTerm.trim() !== '' ? 'Best Match Active' : '+ Add Sort Priority...'}
                </option>
                {(Object.keys(SORT_FIELD_LABELS) as SortField[]).map((field) => (
                  <option key={field} value={field}>
                    Sort: {SORT_FIELD_LABELS[field]}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Active Chained Sort Stack */}
        <div className="flex items-center gap-1.5 flex-wrap pt-1 text-[11px]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mr-0.5">
            Sort Order:
          </span>
          {searchTerm.trim() !== '' ? (
            <>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-[#0078D4] font-bold">
                <Sparkles className="w-3 h-3" />
                <span>Best Match (Search Relevance)</span>
              </span>
              <span className="text-[11px] text-gray-400 font-medium">
                Custom sort resumes when search is cleared
              </span>
            </>
          ) : (
            sortChain.map((rule, idx) => (
              <div
                key={rule.field}
                className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-[#0078D4] font-bold"
              >
                <button
                  type="button"
                  onClick={() => handleFlipSortRule(rule.field)}
                  title="Click to flip Ascending / Descending"
                  className="inline-flex items-center gap-1 hover:underline"
                >
                  <span className="text-[10px] text-blue-400">{idx + 1}.</span>
                  <span>{SORT_FIELD_LABELS[rule.field]}</span>
                  {rule.dir === 'asc' ? (
                    <ArrowUp className="w-3 h-3" />
                  ) : (
                    <ArrowDown className="w-3 h-3" />
                  )}
                </button>
                {sortChain.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveSortRule(rule.field)}
                    title="Remove sort level"
                    aria-label={`Remove ${SORT_FIELD_LABELS[rule.field]} sort`}
                    className="p-0.5 rounded-full hover:bg-blue-200/60 text-blue-500 hover:text-red-600"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>

        {/* Physician Timeframe Dropdown + Custom Date Range + Spend Summary */}
        {selectedPhysician !== 'all' && (
          <div className="p-3 rounded-xl bg-indigo-50/60 border border-indigo-200/80 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative">
                  <Calendar className="w-3.5 h-3.5 text-indigo-600 absolute left-2.5 top-2.5 pointer-events-none" />
                  <select
                    value={physicianTimeframe}
                    onChange={(e) =>
                      setPhysicianTimeframe(e.target.value as PhysicianTimeframe)
                    }
                    aria-label="Physician usage timeframe"
                    className="pl-8 pr-3 py-1.5 bg-white border border-indigo-200 rounded-xl text-xs font-bold text-indigo-900 focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                  >
                    <option value="all">
                      {earliestDataDate
                        ? `Timeframe: All Time (since ${earliestDataDate})`
                        : 'Timeframe: All Time'}
                    </option>
                    <option value="7">Last 7 Days</option>
                    <option value="30">Last 30 Days</option>
                    <option value="60">Last 60 Days</option>
                    <option value="90">Last 90 Days</option>
                    <option value="365">Last 365 Days</option>
                    <option value="custom">Custom Date Range</option>
                  </select>
                </div>

                {physicianTimeframe === 'custom' && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <input
                      type="date"
                      value={customStartDate}
                      onChange={(e) => setCustomStartDate(e.target.value)}
                      aria-label="Start date"
                      className="px-2.5 py-1.5 bg-white border border-indigo-200 rounded-xl text-xs font-mono text-gray-800"
                    />
                    <span className="text-indigo-700 font-bold">to</span>
                    <input
                      type="date"
                      value={customEndDate}
                      onChange={(e) => setCustomEndDate(e.target.value)}
                      aria-label="End date"
                      className="px-2.5 py-1.5 bg-white border border-indigo-200 rounded-xl text-xs font-mono text-gray-800"
                    />
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => handlePhysicianChange('all')}
                className="text-indigo-700 hover:underline font-bold text-[11px]"
              >
                Clear Physician
              </button>
            </div>

            {physicianSummary && (
              <div className="pt-2 border-t border-indigo-200/70 flex items-center gap-4 flex-wrap text-indigo-950 tabular-nums">
                <span>
                  Physician: <strong>{selectedPhysician}</strong>
                </span>
                <span>
                  SKUs Used/Attempted: <strong>{physicianSummary.skuCount}</strong>
                </span>
                <span>
                  Total Units ({activeTimeframeShortLabel}): <strong>{physicianSummary.totalUnits}</strong>
                </span>
                <span>
                  Est. Cost: <strong>{formatCurrency(physicianSummary.estSpend)}</strong>
                </span>
              </div>
            )}
          </div>
        )}

        {hasActiveFilters && (
          <div className="flex items-center justify-between pt-1 text-[11px]">
            <span className="text-gray-500">
              Filtered view active ({filteredAndSortedSupplies.length} matching items)
            </span>
            <button
              type="button"
              onClick={handleResetFilters}
              className="text-[#0078D4] hover:underline font-bold flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset All Filters &amp; Sort</span>
            </button>
          </div>
        )}
      </div>

      {/* Items List */}
      <div className="space-y-3">
        {filteredAndSortedSupplies.length === 0 ? (
          <div className="bg-white rounded-2xl p-8 border border-gray-200 text-center space-y-3">
            <Package className="w-10 h-10 text-gray-300 mx-auto" />
            <p className="font-bold text-gray-700 text-sm">No supplies match filters</p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold"
              >
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          filteredAndSortedSupplies.map((supply, idx) => {
            const locs = locationsByCatalog.get(supply.catalogNo.toLowerCase()) || [];
            const isLocated = locs.length > 0;
            const primaryLoc = locs[0];
            const stock = getStockStatus(supply.quantityOnHand, supply.parLevel);
            const isSelected = selectedCatalogs.has(supply.catalogNo);

            const catUpper = supply.catalogNo.trim().toUpperCase();
            const docStats =
              selectedPhysician !== 'all'
                ? selectedPhysicianUsageByCat.get(catUpper) || null
                : null;
            const overallStats = totalUsageByCat.get(catUpper);
            const periodDeptUsage = periodDeptUsageByCat.get(catUpper) ?? overallStats?.totalUsage ?? 0;
            const backupStatus = getBackupSubStatus(supply.catalogNo, supplies, substituteLinks);

            return (
              <div
                key={`${supply.catalogNo}-${idx}`}
                onPointerDown={() => startLongPress(supply.catalogNo)}
                onPointerUp={cancelLongPress}
                onPointerLeave={cancelLongPress}
                onClick={() => {
                  if (selectionMode) {
                    toggleSelectItem(supply.catalogNo);
                  }
                }}
                className={`rounded-2xl p-4 border shadow-xs transition space-y-3 select-none ${
                  isSelected
                    ? 'border-[#0078D4] ring-2 ring-[#0078D4]/25 bg-blue-50/30'
                    : backupStatus.isBackupSub && !backupStatus.isActiveForReporting
                      ? 'bg-slate-50/50 border-slate-200/90 hover:border-blue-300'
                      : 'bg-white border-gray-200/80 hover:border-blue-300'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {selectionMode && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelectItem(supply.catalogNo);
                        }}
                        className="mt-0.5 text-[#0078D4] shrink-0"
                        aria-label="Select item"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-5 h-5" />
                        ) : (
                          <Square className="w-5 h-5 text-gray-400" />
                        )}
                      </button>
                    )}

                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-[#0078D4] bg-blue-50 px-2 py-0.5 rounded">
                          {supply.catalogNo}
                        </span>
                        {backupStatus.isBackupSub && (
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border inline-flex items-center gap-1 ${
                              backupStatus.isActiveForReporting
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            <span>
                              {backupStatus.isActiveForReporting
                                ? 'Backup Sub · Active'
                                : 'Backup Sub'}
                            </span>
                            {backupStatus.primaryItems[0] && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenProductWithScrollSave(
                                    backupStatus.primaryItems[0].catalogNo
                                  );
                                }}
                                className="underline font-mono text-[#0078D4] hover:text-blue-800"
                                title={`Open primary item ${backupStatus.primaryItems[0].catalogNo}`}
                              >
                                → {backupStatus.primaryItems[0].catalogNo}
                              </button>
                            )}
                          </span>
                        )}
                        {supply.isResearch && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200 inline-flex items-center gap-1">
                            <FlaskConical className="w-2.5 h-2.5" />
                            Research
                          </span>
                        )}
                        {supply.isArchived && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                            Archived
                          </span>
                        )}
                        {supply.department && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                            {supply.department}
                          </span>
                        )}
                        {supply.category && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                            {supply.category}
                          </span>
                        )}
                        {supply.manufacturer && (
                          <span className="text-[11px] font-medium text-gray-500">
                            {supply.manufacturer}
                          </span>
                        )}
                      </div>
                      <h2
                        onClick={(e) => {
                          if (selectionMode) return;
                          e.stopPropagation();
                          handleOpenProductWithScrollSave(supply.catalogNo);
                        }}
                        className="font-bold text-gray-900 text-sm mt-1 cursor-pointer hover:text-[#0078D4] transition"
                      >
                        {supply.description}
                      </h2>

                      {/* Physician & Department Usage Strip (Clickable MD Usage → Transactions & Encounters) */}
                      {docStats && (
                        <div className="mt-1.5 flex items-center gap-x-3 gap-y-1 flex-wrap text-[11px] tabular-nums">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMdModalTarget({
                                physicianName: selectedPhysician,
                                catalogNo: supply.catalogNo,
                              });
                            }}
                            title="Inspect physician transaction history & clinical encounters"
                            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 hover:border-indigo-300 font-bold transition cursor-pointer"
                          >
                            <span>
                              MD Usage ({activeTimeframeShortLabel}): {docStats.totalQty}
                              {docStats.attemptedQty > 0
                                ? ` (${docStats.usedQty} used, ${docStats.attemptedQty} attempted)`
                                : ''}
                            </span>
                            <ChevronRight className="w-3 h-3 text-indigo-500" />
                          </button>
                          <span className="text-gray-600">
                            Last Used by MD:{' '}
                            <strong className="font-mono text-gray-800">
                              {docStats.lastDate || '—'}
                            </strong>
                          </span>
                          <span className="text-gray-500">
                            Dept Usage ({activeTimeframeShortLabel}):{' '}
                            <strong className="text-gray-800">{periodDeptUsage}</strong>
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Stock, Cost & Order Metrics */}
                  <div className="shrink-0 text-right space-y-1 tabular-nums">
                    <span
                      className={`inline-block text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${stock.badgeClass}`}
                    >
                      {supply.quantityOnHand} on hand
                    </span>
                    <div className="flex items-center justify-end gap-2 text-[10px] text-gray-500 font-medium">
                      {supply.parLevel !== undefined && <span>Par: {supply.parLevel}</span>}
                      {supply.unitCost !== undefined && (
                        <span className="text-emerald-700 font-bold">
                          ${Number(supply.unitCost).toFixed(2)}
                        </span>
                      )}
                      {(supply.quantityOnOrder ?? 0) > 0 && (
                        <span className="text-[#0078D4] font-bold">
                          On Order: {supply.quantityOnOrder}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Compact Location & Action Icon Row */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-100 text-xs">
                  <div className="min-w-0 flex-1">
                    {isLocated && primaryLoc ? (
                      <div className="flex items-center gap-1.5 text-emerald-800 truncate font-semibold">
                        <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="truncate">{formatDynamicAddress(primaryLoc)}</span>
                      </div>
                    ) : (
                      <span className="text-[11px] text-gray-400 tabular-nums">
                        {!docStats && overallStats && overallStats.totalUsage > 0
                          ? `All-Time Dept Usage: ${overallStats.totalUsage}`
                          : ''}
                      </span>
                    )}
                  </div>

                  <div
                    className="flex items-center gap-1 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {canManageLocations && (
                      <>
                        {!isLocated && (
                          <button
                            type="button"
                            onClick={() => onAssignLocation(supply.catalogNo)}
                            title="Map Location (No Location Assigned)"
                            className="p-1.5 rounded-lg bg-amber-100 text-amber-700 hover:bg-amber-200 transition"
                          >
                            <MapPin className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            updateSupply(supply.catalogNo, {
                              hasNoLocation: !supply.hasNoLocation,
                            })
                          }
                          title={
                            supply.hasNoLocation
                              ? 'Marked No Location (click to clear)'
                              : 'Mark No Location'
                          }
                          className={`p-1.5 rounded-lg transition ${
                            supply.hasNoLocation
                              ? 'bg-slate-800 text-white'
                              : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                          }`}
                        >
                          <MapPinOff className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSupply(supply.catalogNo, {
                              isTrunkStock: !supply.isTrunkStock,
                            })
                          }
                          title={
                            supply.isTrunkStock
                              ? 'Trunk Stock: ON (click to remove)'
                              : 'Mark as Trunk Stock'
                          }
                          className={`p-1.5 rounded-lg transition ${
                            supply.isTrunkStock
                              ? 'bg-slate-800 text-white'
                              : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                          }`}
                        >
                          <Truck className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSupply(supply.catalogNo, {
                              isResearch: !supply.isResearch,
                            })
                          }
                          title={
                            supply.isResearch
                              ? 'Research Item: ON (click to remove)'
                              : 'Mark as Research Item'
                          }
                          className={`p-1.5 rounded-lg transition ${
                            supply.isResearch
                              ? 'bg-purple-600 text-white'
                              : 'bg-gray-100 text-gray-500 hover:bg-purple-50 hover:text-purple-700'
                          }`}
                        >
                          <FlaskConical className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSupply(supply.catalogNo, {
                              nonBillable: !supply.nonBillable,
                            })
                          }
                          title={
                            supply.nonBillable
                              ? 'Non-Billable: ON (click to remove)'
                              : 'Mark as Non-Billable'
                          }
                          className={`p-1.5 rounded-lg transition ${
                            supply.nonBillable
                              ? 'bg-slate-900 text-amber-300'
                              : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                          }`}
                        >
                          <Ban className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setSupplyArchived(supply.catalogNo, !supply.isArchived, 'manual_item')
                          }
                          title={
                            supply.isArchived
                              ? 'Archived (click to restore)'
                              : 'Archive Item'
                          }
                          className={`p-1.5 rounded-lg transition ${
                            supply.isArchived
                              ? 'bg-red-600 text-white'
                              : 'bg-gray-100 text-gray-500 hover:bg-red-50 hover:text-red-600'
                          }`}
                        >
                          <Archive className="w-4 h-4" />
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => handleOpenProductWithScrollSave(supply.catalogNo)}
                      className="px-2 py-1.5 text-[#0078D4] hover:bg-blue-50 rounded-lg font-bold text-xs flex items-center gap-0.5"
                    >
                      <span>Details</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {mdModalTarget && (
        <PhysicianTransactionsModal
          physicianName={mdModalTarget.physicianName}
          initialCatalogNo={mdModalTarget.catalogNo}
          isOpen={Boolean(mdModalTarget)}
          onClose={() => setMdModalTarget(null)}
          onOpenProduct={(cat) => {
            setMdModalTarget(null);
            handleOpenProductWithScrollSave(cat);
          }}
        />
      )}
    </div>
  );
};