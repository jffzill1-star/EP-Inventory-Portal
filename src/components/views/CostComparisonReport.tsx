import React, { useState, useMemo } from 'react';
import * as XLSX from 'xlsx';
import {
  Search,
  Plus,
  X,
  Download,
  Users,
  TrendingDown,
  LayoutGrid,
  Table as TableIcon,
  Calendar,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Scale,
  Check,
  ListFilter,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { searchSupplies } from '../../utils/inventoryLogic';
import { MonthlyUsageRollup, Supply } from '../../types/inventory';

interface CostComparisonReportProps {
  onOpenProduct: (catalogNo: string) => void;
}

type MonthWindow = '3' | '6' | '12' | 'all';
type PickerSortField = 'catalogNo' | 'description' | 'unitCost' | 'quantityOnHand' | 'totalUsage';
type SortDirection = 'asc' | 'desc';

interface PickerSortRule {
  field: PickerSortField;
  dir: SortDirection;
}

interface PhysicianBreakdownRow {
  physician: string;
  totalUsed: number;
  totalAttempted: number;
  totalQty: number;
  estSpend: number;
  monthly: Record<string, number>;
}

interface ComparedItemStats {
  supply: Supply;
  unitCost: number;
  totalUsed: number;
  totalAttempted: number;
  totalQty: number;
  totalSpend: number;
  monthly: Record<string, number>;
  physicians: PhysicianBreakdownRow[];
  usingPacingFallback: boolean;
}

function formatCurrency(val: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: val >= 100 ? 0 : 2,
  }).format(val);
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const monthIdx = Number(m) - 1;
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (!y || Number.isNaN(monthIdx) || monthIdx < 0 || monthIdx > 11) return ym;
  return `${names[monthIdx]} '${y.slice(2)}`;
}

const PICKER_SORT_LABELS: Record<PickerSortField, string> = {
  totalUsage: 'Total Usage',
  quantityOnHand: 'On-Hand',
  unitCost: 'Unit Cost',
  catalogNo: 'Catalog #',
  description: 'Name',
};

export const CostComparisonReport: React.FC<CostComparisonReportProps> = ({
  onOpenProduct,
}) => {
  const { supplies, locations, analyticsState } = useInventory();

  const [selectedCatalogs, setSelectedCatalogs] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [stagedSearchCatalogs, setStagedSearchCatalogs] = useState<string[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [monthWindow, setMonthWindow] = useState<MonthWindow>('6');
  const [showPhysicians, setShowPhysicians] = useState(false);
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');

  // Master Inventory Picker modal state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerFilterNeedsLoc, setPickerFilterNeedsLoc] = useState(false);
  const [pickerFilterResearch, setPickerFilterResearch] = useState(false);
  const [pickerCategory, setPickerCategory] = useState<string>('ALL');
  const [pickerSortStack, setPickerSortStack] = useState<PickerSortRule[]>([
    { field: 'description', dir: 'asc' },
  ]);
  const [pickerChecked, setPickerChecked] = useState<string[]>([]);

  const activeLocCatalogSet = useMemo(() => {
    const s = new Set<string>();
    for (const loc of locations) {
      if (loc.active) s.add(loc.catalogNo.trim().toUpperCase());
    }
    return s;
  }, [locations]);

  const searchablePool = useMemo(
    () => (includeArchived ? supplies : supplies.filter((s) => !s.isArchived)),
    [supplies, includeArchived]
  );

  const searchMatches = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const selectedLower = new Set(selectedCatalogs.map((c) => c.toLowerCase()));
    return searchSupplies(searchablePool, searchQuery)
      .filter((s) => !selectedLower.has(s.catalogNo.toLowerCase()))
      .slice(0, 20);
  }, [searchablePool, searchQuery, selectedCatalogs]);

  // Build unified monthly usage map: prefer persisted monthlyUsageRollups,
  // and backfill any missing months from existing daily transactionRollups
  const unifiedMonthlyMap = useMemo(() => {
    const map = new Map<string, MonthlyUsageRollup>();

    Object.entries(analyticsState.monthlyUsageRollups || {}).forEach(([mk, rollup]) => {
      const itemsCopy: MonthlyUsageRollup['items'] = {};
      Object.entries(rollup.items || {}).forEach(([k, v]) => {
        itemsCopy[k.toUpperCase()] = { used: v.used || 0, attempted: v.attempted || 0 };
      });
      const docsCopy: MonthlyUsageRollup['physicians'] = {};
      Object.entries(rollup.physicians || {}).forEach(([doc, catMap]) => {
        docsCopy[doc] = {};
        Object.entries(catMap || {}).forEach(([k, v]) => {
          docsCopy[doc][k.toUpperCase()] = { used: v.used || 0, attempted: v.attempted || 0 };
        });
      });
      map.set(mk, { month: mk, items: itemsCopy, physicians: docsCopy });
    });

    for (const dayRollup of analyticsState.transactionRollups || []) {
      const mk = (dayRollup.date || '').slice(0, 7);
      if (!mk || analyticsState.monthlyUsageRollups?.[mk]) continue;

      let mEntry = map.get(mk);
      if (!mEntry) {
        mEntry = { month: mk, items: {}, physicians: {} };
        map.set(mk, mEntry);
      }

      Object.entries(dayRollup.items || {}).forEach(([catKey, metrics]) => {
        const upper = catKey.toUpperCase();
        const used = metrics.used || 0;
        const attempted = metrics.wasteAttempted || 0;
        if (used <= 0 && attempted <= 0) return;
        if (!mEntry!.items[upper]) mEntry!.items[upper] = { used: 0, attempted: 0 };
        mEntry!.items[upper].used += used;
        mEntry!.items[upper].attempted += attempted;
      });

      for (const cluster of dayRollup.physicianClusters || []) {
        const doc = (cluster.leadPhysician || '').trim();
        if (!doc) continue;
        if (!mEntry.physicians[doc]) mEntry.physicians[doc] = {};
        Object.entries(cluster.catalogCounts || {}).forEach(([catKey, qty]) => {
          if (qty <= 0) return;
          const upper = catKey.toUpperCase();
          if (!mEntry!.physicians[doc][upper]) {
            mEntry!.physicians[doc][upper] = { used: 0, attempted: 0 };
          }
          mEntry!.physicians[doc][upper].used += qty;
        });
      }

      for (const ev of dayRollup.wasteEvents || []) {
        if (ev.bucket !== 'opened_attempted') continue;
        const doc = (ev.leadPhysician || '').trim();
        if (!doc) continue;
        const upper = ev.catalogNo.trim().toUpperCase();
        if (!mEntry.physicians[doc]) mEntry.physicians[doc] = {};
        if (!mEntry.physicians[doc][upper]) {
          mEntry.physicians[doc][upper] = { used: 0, attempted: 0 };
        }
        mEntry.physicians[doc][upper].attempted += ev.qty || 1;
      }
    }

    return map;
  }, [analyticsState.monthlyUsageRollups, analyticsState.transactionRollups]);

  const activeMonths = useMemo(() => {
    const allSorted = Array.from(unifiedMonthlyMap.keys()).sort((a, b) => a.localeCompare(b));
    if (monthWindow === 'all') return allSorted;
    const limit = Number(monthWindow);
    return allSorted.slice(-limit);
  }, [unifiedMonthlyMap, monthWindow]);

  const getTotalUsageForCatalog = (catUpper: string): number => {
    let sum = 0;
    unifiedMonthlyMap.forEach((m) => {
      const im = m.items[catUpper];
      if (im) sum += (im.used || 0) + (im.attempted || 0);
    });
    if (sum > 0) return sum;
    return analyticsState.usagePacing?.[catUpper]?.totalUsage || 0;
  };

  const getUnitCostForSupply = (s: Supply): number => {
    const key = s.catalogNo.trim().toUpperCase();
    return (
      s.unitCost ??
      analyticsState.lotSummaries[key]?.unitPrice ??
      analyticsState.usagePacing?.[key]?.unitPrice ??
      0
    );
  };

  const pickerCategories = useMemo(() => {
    const set = new Set<string>();
    for (const s of searchablePool) {
      if (s.category) set.add(s.category);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [searchablePool]);

  const filteredPickerSupplies = useMemo(() => {
    const selectedLower = new Set(selectedCatalogs.map((c) => c.toLowerCase()));
    let list = searchablePool.filter((s) => !selectedLower.has(s.catalogNo.toLowerCase()));

    if (pickerSearch.trim()) {
      list = searchSupplies(list, pickerSearch);
    }
    if (pickerCategory !== 'ALL') {
      list = list.filter((s) => (s.category || '') === pickerCategory);
    }
    if (pickerFilterNeedsLoc) {
      list = list.filter((s) => {
        const key = s.catalogNo.trim().toUpperCase();
        return !activeLocCatalogSet.has(key) && !s.isTrunkStock && !s.hasNoLocation;
      });
    }
    if (pickerFilterResearch) {
      list = list.filter((s) => Boolean(s.isResearch));
    }

    const sorted = [...list];
    sorted.sort((a, b) => {
      for (const rule of pickerSortStack) {
        const mult = rule.dir === 'asc' ? 1 : -1;
        let cmp = 0;
        if (rule.field === 'catalogNo') {
          cmp = a.catalogNo.localeCompare(b.catalogNo, undefined, { numeric: true });
        } else if (rule.field === 'description') {
          cmp = a.description.localeCompare(b.description);
        } else if (rule.field === 'unitCost') {
          cmp = getUnitCostForSupply(a) - getUnitCostForSupply(b);
        } else if (rule.field === 'quantityOnHand') {
          cmp = (a.quantityOnHand || 0) - (b.quantityOnHand || 0);
        } else if (rule.field === 'totalUsage') {
          cmp =
            getTotalUsageForCatalog(a.catalogNo.trim().toUpperCase()) -
            getTotalUsageForCatalog(b.catalogNo.trim().toUpperCase());
        }
        if (cmp !== 0) return cmp * mult;
      }
      return 0;
    });

    return sorted.slice(0, 60);
  }, [
    searchablePool,
    selectedCatalogs,
    pickerSearch,
    pickerCategory,
    pickerFilterNeedsLoc,
    pickerFilterResearch,
    pickerSortStack,
    activeLocCatalogSet,
    unifiedMonthlyMap,
    analyticsState.usagePacing,
    analyticsState.lotSummaries,
  ]);

  const comparedItems: ComparedItemStats[] = useMemo(() => {
    return selectedCatalogs
      .map((cat) => {
        const supply = supplies.find(
          (s) => s.catalogNo.toLowerCase() === cat.toLowerCase()
        );
        if (!supply) return null;

        const catUpper = supply.catalogNo.trim().toUpperCase();
        const unitCost = getUnitCostForSupply(supply);

        let totalUsed = 0;
        let totalAttempted = 0;
        const monthly: Record<string, number> = {};
        const docAgg = new Map<
          string,
          { used: number; attempted: number; monthly: Record<string, number> }
        >();

        for (const mk of activeMonths) {
          const mRollup = unifiedMonthlyMap.get(mk);
          if (!mRollup) continue;

          const itemMetrics = mRollup.items[catUpper];
          const monthQty = (itemMetrics?.used || 0) + (itemMetrics?.attempted || 0);
          monthly[mk] = monthQty;
          totalUsed += itemMetrics?.used || 0;
          totalAttempted += itemMetrics?.attempted || 0;

          Object.entries(mRollup.physicians || {}).forEach(([docName, catMap]) => {
            const dm = catMap[catUpper];
            if (!dm) return;
            const dUsed = dm.used || 0;
            const dAtt = dm.attempted || 0;
            if (dUsed <= 0 && dAtt <= 0) return;

            let docRec = docAgg.get(docName);
            if (!docRec) {
              docRec = { used: 0, attempted: 0, monthly: {} };
              docAgg.set(docName, docRec);
            }
            docRec.used += dUsed;
            docRec.attempted += dAtt;
            docRec.monthly[mk] = (docRec.monthly[mk] || 0) + dUsed + dAtt;
          });
        }

        let totalQty = totalUsed + totalAttempted;
        let usingPacingFallback = false;

        if (totalQty === 0) {
          const pacingUsage = analyticsState.usagePacing?.[catUpper]?.totalUsage || 0;
          if (pacingUsage > 0) {
            totalQty = pacingUsage;
            totalUsed = pacingUsage;
            usingPacingFallback = true;
          }
        }

        const physicians: PhysicianBreakdownRow[] = Array.from(docAgg.entries())
          .map(([physician, info]) => {
            const pTotal = info.used + info.attempted;
            return {
              physician,
              totalUsed: info.used,
              totalAttempted: info.attempted,
              totalQty: pTotal,
              estSpend: Number((pTotal * unitCost).toFixed(2)),
              monthly: info.monthly,
            };
          })
          .sort((a, b) => b.totalQty - a.totalQty);

        return {
          supply,
          unitCost,
          totalUsed,
          totalAttempted,
          totalQty,
          totalSpend: Number((totalQty * unitCost).toFixed(2)),
          monthly,
          physicians,
          usingPacingFallback,
        };
      })
      .filter((x): x is ComparedItemStats => x !== null);
  }, [
    selectedCatalogs,
    supplies,
    analyticsState.lotSummaries,
    analyticsState.usagePacing,
    activeMonths,
    unifiedMonthlyMap,
  ]);

  const summaryStats = useMemo(() => {
    if (comparedItems.length === 0) return null;

    const pricedItems = comparedItems.filter((i) => i.unitCost > 0);
    const lowestCostItem =
      pricedItems.length > 0
        ? [...pricedItems].sort((a, b) => a.unitCost - b.unitCost)[0]
        : comparedItems[0];

    const highestSpendItem = [...comparedItems].sort((a, b) => b.totalSpend - a.totalSpend)[0];

    const combinedUsage = comparedItems.reduce((acc, i) => acc + i.totalQty, 0);
    const combinedSpend = comparedItems.reduce((acc, i) => acc + i.totalSpend, 0);

    const potentialSavings =
      pricedItems.length >= 2
        ? comparedItems.reduce((acc, item) => {
            if (item.unitCost <= lowestCostItem.unitCost) return acc;
            return acc + item.totalQty * (item.unitCost - lowestCostItem.unitCost);
          }, 0)
        : 0;

    return {
      lowestCostItem,
      highestSpendItem,
      combinedUsage,
      combinedSpend,
      potentialSavings,
    };
  }, [comparedItems]);

  const addCatalogBatch = (catalogNos: string[]) => {
    setSelectedCatalogs((prev) => {
      const existingLower = new Set(prev.map((c) => c.toLowerCase()));
      const additions: string[] = [];
      for (const raw of catalogNos) {
        const lower = raw.toLowerCase();
        if (!existingLower.has(lower)) {
          existingLower.add(lower);
          additions.push(raw);
        }
      }
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
  };

  const toggleStagedSearchItem = (catalogNo: string) => {
    setStagedSearchCatalogs((prev) =>
      prev.some((c) => c.toLowerCase() === catalogNo.toLowerCase())
        ? prev.filter((c) => c.toLowerCase() !== catalogNo.toLowerCase())
        : [...prev, catalogNo]
    );
  };

  const handleSelectAllSearchMatches = () => {
    const allCats = searchMatches.map((m) => m.catalogNo);
    const allChecked =
      allCats.length > 0 &&
      allCats.every((c) => stagedSearchCatalogs.some((s) => s.toLowerCase() === c.toLowerCase()));
    if (allChecked) {
      setStagedSearchCatalogs([]);
    } else {
      setStagedSearchCatalogs(allCats);
    }
  };

  const handleCommitStagedSearch = () => {
    if (stagedSearchCatalogs.length === 0) return;
    addCatalogBatch(stagedSearchCatalogs);
    setStagedSearchCatalogs([]);
    setSearchQuery('');
  };

  const handleRemoveItem = (catalogNo: string) => {
    setSelectedCatalogs((prev) =>
      prev.filter((c) => c.toLowerCase() !== catalogNo.toLowerCase())
    );
  };

  const handleTogglePickerSort = (field: PickerSortField) => {
    setPickerSortStack((prev) => {
      const idx = prev.findIndex((r) => r.field === field);
      if (idx !== -1) {
        const next = [...prev];
        next[idx] = { ...next[idx], dir: next[idx].dir === 'asc' ? 'desc' : 'asc' };
        return next;
      }
      return [...prev, { field, dir: field === 'totalUsage' || field === 'unitCost' ? 'desc' : 'asc' }];
    });
  };

  const handleRemovePickerSort = (field: PickerSortField) => {
    setPickerSortStack((prev) => {
      const filtered = prev.filter((r) => r.field !== field);
      return filtered.length > 0 ? filtered : [{ field: 'description', dir: 'asc' }];
    });
  };

  const togglePickerCheck = (catalogNo: string) => {
    setPickerChecked((prev) =>
      prev.some((c) => c.toLowerCase() === catalogNo.toLowerCase())
        ? prev.filter((c) => c.toLowerCase() !== catalogNo.toLowerCase())
        : [...prev, catalogNo]
    );
  };

  const handleAddFromPicker = () => {
    if (pickerChecked.length > 0) {
      addCatalogBatch(pickerChecked);
    }
    setPickerChecked([]);
    setPickerOpen(false);
  };

  const handleExportExcel = () => {
    if (comparedItems.length === 0) return;
    const wb = XLSX.utils.book_new();
    const minUnitCost = summaryStats?.lowestCostItem?.unitCost ?? 0;

    const summaryRows = comparedItems.map((item) => {
      const unitDelta = item.unitCost - minUnitCost;
      const estSavings = unitDelta > 0 ? item.totalQty * unitDelta : 0;
      return {
        'Catalog No.': item.supply.catalogNo,
        Description: item.supply.description,
        Manufacturer: item.supply.manufacturer || '',
        'Unit Cost ($)': Number(item.unitCost.toFixed(2)),
        'Total Usage (Ea)': item.totalQty,
        'Used (Ea)': item.totalUsed,
        'Attempted (Ea)': item.totalAttempted,
        'Total Spend ($)': Number(item.totalSpend.toFixed(2)),
        'Unit Delta vs Lowest ($)': Number(unitDelta.toFixed(2)),
        'Est. Shift Savings ($)': Number(estSavings.toFixed(2)),
        'Usage Source': item.usingPacingFallback ? 'Usage Pacing Total' : 'Monthly Transactions',
      };
    });
    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary Comparison');

    const monthlyRows = comparedItems.map((item) => {
      const row: Record<string, string | number> = {
        'Catalog No.': item.supply.catalogNo,
        Description: item.supply.description,
        'Unit Cost ($)': Number(item.unitCost.toFixed(2)),
        'Total Usage': item.totalQty,
        'Total Spend ($)': Number(item.totalSpend.toFixed(2)),
      };
      for (const mk of activeMonths) {
        const qty = item.monthly[mk] || 0;
        row[`${mk} Units`] = qty;
        row[`${mk} Spend ($)`] = Number((qty * item.unitCost).toFixed(2));
      }
      return row;
    });
    const wsMonthly = XLSX.utils.json_to_sheet(monthlyRows);
    XLSX.utils.book_append_sheet(wb, wsMonthly, 'Monthly Breakdown');

    if (showPhysicians) {
      const docRows: Record<string, string | number>[] = [];
      for (const item of comparedItems) {
        if (item.physicians.length === 0) {
          docRows.push({
            'Catalog No.': item.supply.catalogNo,
            Description: item.supply.description,
            Physician: 'No Physician Data',
            'Unit Cost ($)': Number(item.unitCost.toFixed(2)),
            'MD Total Usage': 0,
            'MD Est. Spend ($)': 0,
          });
          continue;
        }
        for (const doc of item.physicians) {
          const row: Record<string, string | number> = {
            'Catalog No.': item.supply.catalogNo,
            Description: item.supply.description,
            Physician: doc.physician,
            'Unit Cost ($)': Number(item.unitCost.toFixed(2)),
            'MD Total Usage': doc.totalQty,
            'MD Used': doc.totalUsed,
            'MD Attempted': doc.totalAttempted,
            'MD Est. Spend ($)': Number(doc.estSpend.toFixed(2)),
          };
          for (const mk of activeMonths) {
            row[`${mk} Units`] = doc.monthly[mk] || 0;
          }
          docRows.push(row);
        }
      }
      const wsDocs = XLSX.utils.json_to_sheet(docRows);
      XLSX.utils.book_append_sheet(wb, wsDocs, 'By Physician');
    }

    const fileName = `ep-cost-comparison-${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(wb, fileName);
  };

  return (
    <div className="space-y-4">
      {/* Picker & Controls Card */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-3.5">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <Scale className="w-4 h-4 text-[#0078D4]" />
              <span>Item-vs-Item Cost &amp; Usage Analysis</span>
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Search once to check multiple items at once, or pick from Master Inventory with filters &amp; multi-sort.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setPickerChecked([]);
                setPickerOpen(true);
              }}
              className="px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[#0078D4] text-xs font-bold flex items-center gap-1.5 transition"
            >
              <ListFilter className="w-3.5 h-3.5" />
              <span>Master Inventory Picker</span>
            </button>

            {comparedItems.length > 0 && (
              <button
                type="button"
                onClick={handleExportExcel}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Excel (.xlsx)</span>
              </button>
            )}
          </div>
        </div>

        {/* Multi-Select Fuzzy Search Picker */}
        <div className="space-y-1.5">
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setStagedSearchCatalogs([]);
              }}
              placeholder="Fuzzy search (e.g., ICE, catheter, sheath) — check 1 or more items..."
              className="w-full pl-9 pr-9 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStagedSearchCatalogs([]);
                }}
                aria-label="Clear search"
                className="p-1 text-gray-400 hover:text-gray-600 absolute right-2 top-2"
              >
                <X className="w-4 h-4" />
              </button>
            )}

            {searchMatches.length > 0 && (
              <div className="bg-white rounded-xl shadow-lg border border-gray-200 mt-1.5 overflow-hidden z-30">
                {/* Sticky Multi-Select Action Bar */}
                <div className="px-3 py-2 bg-slate-50 border-b border-gray-200 flex items-center justify-between gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={handleSelectAllSearchMatches}
                    className="font-bold text-[#0078D4] hover:underline flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {searchMatches.every((m) =>
                        stagedSearchCatalogs.some(
                          (s) => s.toLowerCase() === m.catalogNo.toLowerCase()
                        )
                      )
                        ? 'Uncheck All'
                        : `Select All (${searchMatches.length})`}
                    </span>
                  </button>

                  <div className="flex items-center gap-2">
                    <span className="text-gray-500 font-semibold">
                      {stagedSearchCatalogs.length} checked
                    </span>
                    <button
                      type="button"
                      disabled={stagedSearchCatalogs.length === 0}
                      onClick={handleCommitStagedSearch}
                      className="px-2.5 py-1 rounded-lg bg-[#0078D4] disabled:bg-gray-300 text-white font-bold flex items-center gap-1 transition"
                    >
                      <Plus className="w-3 h-3" />
                      <span>
                        Add Selected
                        {stagedSearchCatalogs.length > 0 ? ` (${stagedSearchCatalogs.length})` : ''}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="divide-y divide-gray-100 max-h-64 overflow-y-auto">
                  {searchMatches.map((item) => {
                    const isChecked = stagedSearchCatalogs.some(
                      (c) => c.toLowerCase() === item.catalogNo.toLowerCase()
                    );
                    return (
                      <div
                        key={item.catalogNo}
                        onClick={() => toggleStagedSearchItem(item.catalogNo)}
                        className={`w-full text-left px-3 py-2.5 cursor-pointer flex items-center justify-between gap-2.5 text-xs transition ${
                          isChecked ? 'bg-blue-50/90' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span
                            className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition ${
                              isChecked
                                ? 'bg-[#0078D4] border-[#0078D4] text-white'
                                : 'border-gray-300 bg-white'
                            }`}
                          >
                            {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-bold text-[#0078D4]">
                                {item.catalogNo}
                              </span>
                              {item.isArchived && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                                  Archived
                                </span>
                              )}
                              {item.isResearch && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-100 text-purple-800">
                                  Research
                                </span>
                              )}
                              {item.unitCost !== undefined && (
                                <span className="text-[11px] font-bold text-emerald-700">
                                  {formatCurrency(item.unitCost)}/ea
                                </span>
                              )}
                            </div>
                            <p className="font-semibold text-gray-900 truncate mt-0.5">
                              {item.description}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            addCatalogBatch([item.catalogNo]);
                          }}
                          className="px-2 py-1 rounded-lg bg-white border border-gray-200 hover:border-[#0078D4] text-[#0078D4] text-[11px] font-bold shrink-0"
                        >
                          + Add
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end px-1">
            <button
              type="button"
              role="radio"
              aria-checked={includeArchived}
              onClick={() => setIncludeArchived((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-gray-600 hover:text-[#0078D4] transition"
            >
              <span
                className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center transition ${
                  includeArchived ? 'border-[#0078D4]' : 'border-gray-400'
                }`}
              >
                {includeArchived && <span className="w-2 h-2 rounded-full bg-[#0078D4]" />}
              </span>
              <span>Include Archived Supplies</span>
            </button>
          </div>
        </div>

        {/* Selected Items Chips */}
        {selectedCatalogs.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {selectedCatalogs.map((cat) => (
              <span
                key={cat}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-[#0078D4] font-mono text-[11px] font-bold"
              >
                {cat}
                <button
                  type="button"
                  onClick={() => handleRemoveItem(cat)}
                  className="text-blue-400 hover:text-red-600"
                  aria-label={`Remove ${cat}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={() => setSelectedCatalogs([])}
              className="text-[11px] font-bold text-red-600 hover:underline ml-1"
            >
              Clear All
            </button>
          </div>
        )}

        {/* Controls Bar: Month Window, Physician Layer Toggle, Cards/Table Switch */}
        <div className="pt-2.5 border-t border-gray-100 flex items-center justify-between gap-2.5 flex-wrap text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Calendar className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2 pointer-events-none" />
              <select
                value={monthWindow}
                onChange={(e) => setMonthWindow(e.target.value as MonthWindow)}
                aria-label="Month range"
                className="pl-8 pr-3 py-1.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
              >
                <option value="3">Last 3 Months</option>
                <option value="6">Last 6 Months</option>
                <option value="12">Last 12 Months</option>
                <option value="all">All Available Months</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setShowPhysicians((prev) => !prev)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition ${
                showPhysicians
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                  : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-indigo-50'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>{showPhysicians ? 'Physician Layer: ON' : 'Add Physician Layer'}</span>
            </button>
          </div>

          <div className="hidden sm:inline-flex rounded-xl bg-gray-100 p-0.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`px-2.5 py-1 rounded-lg flex items-center gap-1 transition ${
                viewMode === 'cards' ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-500'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`px-2.5 py-1 rounded-lg flex items-center gap-1 transition ${
                viewMode === 'table' ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-500'
              }`}
            >
              <TableIcon className="w-3.5 h-3.5" />
              <span>Table</span>
            </button>
          </div>
        </div>
      </div>

      {/* Master Inventory Picker Modal */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[88vh] flex flex-col shadow-2xl border border-gray-200 overflow-hidden">
            <div className="px-4 py-3.5 border-b border-gray-200 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-gray-900">
                  Add from Master Inventory
                </h3>
                <p className="text-[11px] text-gray-500">
                  Filter and chain sorts to select multiple supplies for comparison.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 bg-slate-50 border-b border-gray-200 space-y-2.5 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={pickerSearch}
                    onChange={(e) => setPickerSearch(e.target.value)}
                    placeholder="Filter by keyword or catalog #..."
                    className="w-full pl-8 pr-3 py-1.5 bg-white border border-gray-200 rounded-xl text-xs"
                  />
                </div>

                <select
                  value={pickerCategory}
                  onChange={(e) => setPickerCategory(e.target.value)}
                  className="px-2.5 py-1.5 bg-white border border-gray-200 rounded-xl text-xs font-semibold text-gray-700"
                >
                  <option value="ALL">All Types</option>
                  {pickerCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setPickerFilterNeedsLoc((p) => !p)}
                  className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold ${
                    pickerFilterNeedsLoc
                      ? 'bg-amber-100 border-amber-300 text-amber-900'
                      : 'bg-white border-gray-200 text-gray-600'
                  }`}
                >
                  Needs Location
                </button>

                <button
                  type="button"
                  onClick={() => setPickerFilterResearch((p) => !p)}
                  className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold ${
                    pickerFilterResearch
                      ? 'bg-purple-100 border-purple-300 text-purple-900'
                      : 'bg-white border-gray-200 text-gray-600'
                  }`}
                >
                  Research
                </button>
              </div>

              {/* Chained Multi-Sort Controls */}
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] font-bold uppercase text-gray-400">
                    Add Sort Priority:
                  </span>
                  {(Object.keys(PICKER_SORT_LABELS) as PickerSortField[]).map((field) => {
                    const rule = pickerSortStack.find((r) => r.field === field);
                    return (
                      <button
                        key={field}
                        type="button"
                        onClick={() => handleTogglePickerSort(field)}
                        className={`px-2 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 ${
                          rule
                            ? 'bg-blue-50 border-blue-300 text-[#0078D4]'
                            : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-100'
                        }`}
                      >
                        <span>{PICKER_SORT_LABELS[field]}</span>
                        {rule &&
                          (rule.dir === 'asc' ? (
                            <ArrowUp className="w-3 h-3" />
                          ) : (
                            <ArrowDown className="w-3 h-3" />
                          ))}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] font-bold uppercase text-gray-400">
                    Active Chain:
                  </span>
                  {pickerSortStack.map((rule, idx) => (
                    <span
                      key={rule.field}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-900 text-[10px] font-bold"
                    >
                      <span>
                        {idx + 1}. {PICKER_SORT_LABELS[rule.field]}{' '}
                        {rule.dir === 'asc' ? '↑' : '↓'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleTogglePickerSort(rule.field)}
                        title="Flip direction"
                        className="hover:text-[#0078D4]"
                      >
                        ↻
                      </button>
                      {pickerSortStack.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemovePickerSort(rule.field)}
                          title="Remove sort"
                          className="hover:text-red-600"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
              {filteredPickerSupplies.length === 0 ? (
                <div className="p-8 text-center text-xs text-gray-500">
                  No matching supplies found.
                </div>
              ) : (
                filteredPickerSupplies.map((s) => {
                  const isChecked = pickerChecked.some(
                    (c) => c.toLowerCase() === s.catalogNo.toLowerCase()
                  );
                  const cost = getUnitCostForSupply(s);
                  const usage = getTotalUsageForCatalog(s.catalogNo.trim().toUpperCase());
                  return (
                    <div
                      key={s.catalogNo}
                      onClick={() => togglePickerCheck(s.catalogNo)}
                      className={`px-4 py-2.5 cursor-pointer flex items-center justify-between gap-3 text-xs ${
                        isChecked ? 'bg-blue-50/90' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                            isChecked
                              ? 'bg-[#0078D4] border-[#0078D4] text-white'
                              : 'border-gray-300 bg-white'
                          }`}
                        >
                          {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-[#0078D4]">
                              {s.catalogNo}
                            </span>
                            {s.isResearch && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-100 text-purple-800">
                                Research
                              </span>
                            )}
                            <span className="text-[11px] text-gray-500">
                              On-Hand: <strong>{s.quantityOnHand}</strong> • Usage:{' '}
                              <strong>{usage}</strong>
                            </span>
                          </div>
                          <p className="font-semibold text-gray-900 truncate mt-0.5">
                            {s.description}
                          </p>
                        </div>
                      </div>

                      <span className="font-bold text-emerald-700 shrink-0">
                        {formatCurrency(cost)}
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-4 py-3 border-t border-gray-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-gray-600">
                {pickerChecked.length} item(s) selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  className="px-3 py-1.5 rounded-xl border border-gray-200 bg-white font-bold text-gray-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={pickerChecked.length === 0}
                  onClick={handleAddFromPicker}
                  className="px-3.5 py-1.5 rounded-xl bg-[#0078D4] disabled:bg-gray-300 text-white font-bold"
                >
                  Add to Comparison ({pickerChecked.length})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Empty State */}
      {comparedItems.length === 0 ? (
        <div className="bg-white rounded-2xl p-8 border border-gray-200/80 text-center space-y-2">
          <Scale className="w-10 h-10 text-gray-300 mx-auto" />
          <p className="text-sm font-bold text-gray-700">No items selected yet</p>
          <p className="text-xs text-gray-500 max-w-sm mx-auto">
            Search and check one or more supplies above—or open Master Inventory Picker—to compare unit pricing, monthly usage, physician breakdowns, and shift savings.
          </p>
        </div>
      ) : (
        <>
          {summaryStats && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="bg-white rounded-2xl p-3.5 border border-gray-200/80 shadow-xs">
                <span className="text-[10px] font-bold uppercase text-gray-400 block">
                  Combined Spend
                </span>
                <div className="text-xl font-black text-gray-900 mt-0.5">
                  {formatCurrency(summaryStats.combinedSpend)}
                </div>
                <div className="text-[11px] text-gray-500">
                  {summaryStats.combinedUsage} total units
                </div>
              </div>

              <div className="bg-white rounded-2xl p-3.5 border border-emerald-200/80 shadow-xs">
                <span className="text-[10px] font-bold uppercase text-emerald-700 block">
                  Lowest Unit Cost
                </span>
                <div className="text-xl font-black text-emerald-700 mt-0.5">
                  {formatCurrency(summaryStats.lowestCostItem.unitCost)}
                </div>
                <div className="text-[11px] font-mono text-gray-600 truncate">
                  {summaryStats.lowestCostItem.supply.catalogNo}
                </div>
              </div>

              <div className="bg-white rounded-2xl p-3.5 border border-blue-200/80 shadow-xs">
                <span className="text-[10px] font-bold uppercase text-[#0078D4] block">
                  Highest Spend Item
                </span>
                <div className="text-xl font-black text-gray-900 mt-0.5">
                  {formatCurrency(summaryStats.highestSpendItem.totalSpend)}
                </div>
                <div className="text-[11px] font-mono text-gray-600 truncate">
                  {summaryStats.highestSpendItem.supply.catalogNo}
                </div>
              </div>

              <div className="bg-white rounded-2xl p-3.5 border border-amber-200/80 shadow-xs">
                <span className="text-[10px] font-bold uppercase text-amber-700 flex items-center gap-1">
                  <TrendingDown className="w-3 h-3" /> Est. Shift Savings
                </span>
                <div className="text-xl font-black text-amber-700 mt-0.5">
                  {formatCurrency(summaryStats.potentialSavings)}
                </div>
                <div className="text-[11px] text-gray-500">If shifted to lowest cost</div>
              </div>
            </div>
          )}

          {viewMode === 'cards' ? (
            <div className="space-y-3">
              {comparedItems.map((item) => {
                const minCost = summaryStats?.lowestCostItem?.unitCost ?? 0;
                const unitDelta = item.unitCost - minCost;
                const maxMonthQty = Math.max(
                  1,
                  ...activeMonths.map((mk) => item.monthly[mk] || 0)
                );

                return (
                  <div
                    key={item.supply.catalogNo}
                    className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => onOpenProduct(item.supply.catalogNo)}
                            className="font-mono text-xs font-bold text-[#0078D4] bg-blue-50 hover:bg-blue-100 px-2 py-0.5 rounded"
                          >
                            {item.supply.catalogNo}
                          </button>
                          {item.supply.isResearch && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-100 text-purple-800">
                              Research
                            </span>
                          )}
                          {item.supply.manufacturer && (
                            <span className="text-[11px] text-gray-500 font-medium">
                              {item.supply.manufacturer}
                            </span>
                          )}
                          {comparedItems.length >= 2 && minCost > 0 && (
                            <span
                              className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                                unitDelta <= 0
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {unitDelta <= 0
                                ? 'Lowest Cost'
                                : `+${formatCurrency(unitDelta)}/ea`}
                            </span>
                          )}
                        </div>
                        <h3 className="text-sm font-bold text-gray-900 mt-1">
                          {item.supply.description}
                        </h3>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveItem(item.supply.catalogNo)}
                        className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 shrink-0"
                        aria-label={`Remove ${item.supply.catalogNo}`}
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-gray-200/70">
                        <span className="block text-[10px] font-bold uppercase text-gray-400">
                          Unit Cost
                        </span>
                        <span className="font-extrabold text-emerald-700 text-sm">
                          {formatCurrency(item.unitCost)}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-gray-200/70">
                        <span className="block text-[10px] font-bold uppercase text-gray-400">
                          Total Usage
                        </span>
                        <span className="font-extrabold text-gray-900 text-sm">
                          {item.totalQty} ea
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-gray-200/70">
                        <span className="block text-[10px] font-bold uppercase text-gray-400">
                          Total Spend
                        </span>
                        <span className="font-extrabold text-[#0078D4] text-sm">
                          {formatCurrency(item.totalSpend)}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold uppercase tracking-wider text-gray-400">
                          Usage by Month
                        </span>
                        {item.usingPacingFallback && (
                          <span className="text-[10px] text-amber-700 font-semibold">
                            Showing Usage Pacing total (upload Tx Detail for monthly splits)
                          </span>
                        )}
                      </div>

                      {activeMonths.length === 0 ? (
                        <p className="text-[11px] text-gray-400 italic">
                          No monthly transaction history recorded yet.
                        </p>
                      ) : (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {activeMonths.map((mk) => {
                            const qty = item.monthly[mk] || 0;
                            const pct = Math.round((qty / maxMonthQty) * 100);
                            return (
                              <div
                                key={mk}
                                className={`px-2.5 py-1.5 rounded-xl border text-[11px] min-w-[78px] ${
                                  qty > 0
                                    ? 'bg-blue-50/70 border-blue-200 text-gray-900'
                                    : 'bg-gray-50 border-gray-200/70 text-gray-400'
                                }`}
                              >
                                <div className="font-bold text-[10px] text-gray-500">
                                  {formatMonthLabel(mk)}
                                </div>
                                <div className="font-extrabold">
                                  {qty} ea
                                  {qty > 0 && item.unitCost > 0
                                    ? ` • ${formatCurrency(qty * item.unitCost)}`
                                    : ''}
                                </div>
                                <div className="mt-1 h-1 w-full bg-gray-200 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[#0078D4] rounded-full"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {showPhysicians && (
                      <div className="pt-3 border-t border-gray-100 space-y-2">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-700 flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5" />
                          <span>Usage by Physician ({item.physicians.length})</span>
                        </div>

                        {item.physicians.length === 0 ? (
                          <p className="text-xs text-gray-400 italic">
                            No physician-level transactions recorded for this item in the selected window.
                          </p>
                        ) : (
                          <div className="space-y-2">
                            {item.physicians.map((doc) => (
                              <div
                                key={doc.physician}
                                className="p-2.5 rounded-xl bg-indigo-50/50 border border-indigo-100 space-y-1.5 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="font-bold text-gray-900">
                                    {doc.physician}
                                  </span>
                                  <span className="font-bold text-indigo-900">
                                    {doc.totalQty} ea • {formatCurrency(doc.estSpend)}
                                  </span>
                                </div>
                                {activeMonths.length > 0 && (
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {activeMonths.map((mk) => {
                                      const mq = doc.monthly[mk] || 0;
                                      if (mq === 0) return null;
                                      return (
                                        <span
                                          key={mk}
                                          className="px-2 py-0.5 rounded-md bg-white border border-indigo-200 text-[10px] font-semibold text-indigo-900"
                                        >
                                          {formatMonthLabel(mk)}: <strong>{mq}</strong>
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs overflow-x-auto space-y-4">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-gray-200 text-gray-500 text-[10px] uppercase">
                    <th className="text-left py-2 pr-3">Item</th>
                    <th className="text-right py-2 px-2">Unit Cost</th>
                    <th className="text-right py-2 px-2">Total Usage</th>
                    <th className="text-right py-2 px-2">Total Spend</th>
                    {activeMonths.map((mk) => (
                      <th key={mk} className="text-right py-2 px-2 whitespace-nowrap">
                        {formatMonthLabel(mk)}
                      </th>
                    ))}
                    <th className="py-2 pl-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {comparedItems.map((item) => (
                    <React.Fragment key={item.supply.catalogNo}>
                      <tr className="hover:bg-blue-50/40">
                        <td className="py-2.5 pr-3 max-w-[220px]">
                          <button
                            type="button"
                            onClick={() => onOpenProduct(item.supply.catalogNo)}
                            className="font-mono font-bold text-[#0078D4] hover:underline flex items-center gap-1"
                          >
                            <span>{item.supply.catalogNo}</span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                          <div className="text-[11px] text-gray-800 truncate">
                            {item.supply.description}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-bold text-emerald-700 whitespace-nowrap">
                          {formatCurrency(item.unitCost)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-extrabold text-gray-900">
                          {item.totalQty}
                        </td>
                        <td className="py-2.5 px-2 text-right font-extrabold text-[#0078D4] whitespace-nowrap">
                          {formatCurrency(item.totalSpend)}
                        </td>
                        {activeMonths.map((mk) => (
                          <td key={mk} className="py-2.5 px-2 text-right font-mono text-gray-700">
                            {item.monthly[mk] || 0}
                          </td>
                        ))}
                        <td className="py-2.5 pl-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(item.supply.catalogNo)}
                            className="p-1 text-gray-400 hover:text-red-600"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>

                      {showPhysicians &&
                        item.physicians.map((doc) => (
                          <tr
                            key={`${item.supply.catalogNo}-${doc.physician}`}
                            className="bg-indigo-50/35 text-[11px]"
                          >
                            <td className="py-1.5 pr-3 pl-5 text-indigo-900 font-semibold">
                              ↳ {doc.physician}
                            </td>
                            <td className="py-1.5 px-2 text-right text-gray-400">—</td>
                            <td className="py-1.5 px-2 text-right font-bold text-indigo-900">
                              {doc.totalQty}
                            </td>
                            <td className="py-1.5 px-2 text-right font-bold text-indigo-900 whitespace-nowrap">
                              {formatCurrency(doc.estSpend)}
                            </td>
                            {activeMonths.map((mk) => (
                              <td
                                key={mk}
                                className="py-1.5 px-2 text-right font-mono text-indigo-800"
                              >
                                {doc.monthly[mk] || 0}
                              </td>
                            ))}
                            <td />
                          </tr>
                        ))}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
};