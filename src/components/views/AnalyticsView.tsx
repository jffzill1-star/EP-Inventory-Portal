import React, { useState, useMemo, useEffect } from 'react';
import {
  BarChart3,
  Flame,
  ShieldAlert,
  Activity,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Boxes,
  Clock,
  TrendingUp,
  DollarSign,
  PackageX,
  Receipt,
  Wrench,
  ArrowRight,
  Calendar,
  Layers,
  Link2,
  X,
  Truck,
  Download,
  MapPin,
  CheckSquare,
  Square,
  Users,
  Info,
  Database,
  CheckCircle,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import {
  computeAnalyticsReports,
  BurnHorizon,
  EnrichedWasteEvent,
  RgAuditCategory,
  toShortSupplyName,
} from '../../utils/analyticsEngine';
import { formatClockTime } from '../../utils/physicianEncounterEngine';
import { PhysicianTransactionsModal } from '../common/PhysicianTransactionsModal';
import { CostComparisonReport } from './CostComparisonReport';

interface AnalyticsViewProps {
  onOpenProduct: (catalogNo: string) => void;
  onOpenAdmin: () => void;
}

type AnalyticsTab = 'huddle' | 'burn' | 'revenue' | 'health';
type GlobalFilter = 'all' | 'case_stoppers' | 'rg_critical';
type HuddleCardFilter = 'all' | 'critical' | 'watchlist' | 'expiring30d' | 'forecast';
type BurnSubTab = 'pull' | 'heatmap' | 'backorders' | 'par';
type RevenueSubTab = 'waste' | 'cost_compare' | 'rg' | 'instant_add' | 'ghost_lots' | 'loaners';
type HealthSubTab = 'valuation' | 'hygiene' | 'ep_hub';
type WasteCardFilter =
  | 'all'
  | 'discarded_damaged'
  | 'opened_attempted'
  | 'opened_not_used';
type HealthCardFilter = 'all' | 'barcode_gaps';

interface PersistedAnalyticsNav {
  activeTab: AnalyticsTab;
  huddleFilter: HuddleCardFilter;
  burnSubTab: BurnSubTab;
  revenueSubTab: RevenueSubTab;
  healthSubTab: HealthSubTab;
}

interface ReportGuideSpec {
  title: string;
  subtitle: string;
  howToUse: string[];
  howDerived: string[];
}

const ANALYTICS_NAV_STORAGE_KEY = 'ep_analytics_view_nav_v1';

function loadPersistedNav(): PersistedAnalyticsNav {
  try {
    const raw = sessionStorage.getItem(ANALYTICS_NAV_STORAGE_KEY);
    if (!raw) {
      return {
        activeTab: 'huddle',
        huddleFilter: 'all',
        burnSubTab: 'pull',
        revenueSubTab: 'waste',
        healthSubTab: 'valuation',
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedAnalyticsNav>;
    return {
      activeTab: parsed.activeTab || 'huddle',
      huddleFilter: parsed.huddleFilter || 'all',
      burnSubTab: parsed.burnSubTab || 'pull',
      revenueSubTab: parsed.revenueSubTab || 'waste',
      healthSubTab: parsed.healthSubTab || 'valuation',
    };
  } catch {
    return {
      activeTab: 'huddle',
      huddleFilter: 'all',
      burnSubTab: 'pull',
      revenueSubTab: 'waste',
      healthSubTab: 'valuation',
    };
  }
}

function formatCurrency(val: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(val);
}

function getHeatCellClass(pct: number, used: number, isAdj: boolean): string {
  if (isAdj) return 'bg-blue-50 text-blue-700 border-blue-200';
  if (used === 0) return 'bg-gray-50 text-gray-400 border-gray-100';
  if (pct >= 60) return 'bg-red-500 text-white border-red-600 font-extrabold';
  if (pct >= 30) return 'bg-orange-400 text-white border-orange-500 font-bold';
  return 'bg-amber-100 text-amber-900 border-amber-200 font-bold';
}

function getReportGuide(
  activeTab: AnalyticsTab,
  huddleFilter: HuddleCardFilter,
  burnSubTab: BurnSubTab,
  revenueSubTab: RevenueSubTab,
  healthSubTab: HealthSubTab
): ReportGuideSpec {
  if (activeTab === 'huddle') {
    if (huddleFilter === 'forecast') {
      return {
        title: 'MD Lab Forecast — Guide & Data Logic',
        subtitle: 'Predicts physician-specific supply demand by day of the week.',
        howToUse: [
          'Check Today’s forecasted physicians before first cases start and verify their staple supplies are physically stocked.',
          'Red supply chips indicate low stock on that physician’s frequently pulled items—tap any chip to inspect locations or substitutes.',
          'Use Upcoming Days Forecast to spot heavy physician days ahead of time.',
        ],
        howDerived: [
          'Groups historical QSight Transaction Detail patient procedure clusters by Lead Physician and day of week (Monday–Sunday).',
          'Ranks each physician’s top 6 most frequently used billable supplies across those historical sessions.',
          'Flags a chip red if a high-cost item ($100+) is low/critical vs. par, or if a standard item (<$100) is at 50% or less of Par Level (trunk stock excluded).',
        ],
      };
    }
    if (huddleFilter === 'expiring30d') {
      return {
        title: '30-Day Priority Pulls — Guide & Data Logic',
        subtitle: 'Immediate FIFO rotation and shelf-removal list for morning huddle.',
        howToUse: [
          'Announce listed lots at shift huddle so staff pull soonest-expiring units first (FEFO) or remove expired stock immediately.',
          'Tap any row to open the item card and verify secondary storage spots.',
        ],
        howDerived: [
          'Scans active lot records from uploaded QSight Lot/Expiration exports where quantity > 0.',
          'Filters to lots with expiration dates on or before Today + 30 days (including already expired lots) and sorts by fewest days remaining.',
        ],
      };
    }
    if (huddleFilter === 'critical') {
      return {
        title: 'Huddle Critical Items — Guide & Data Logic',
        subtitle: 'High-risk supplies facing low Days of Supply (DoS) or steep par deficits.',
        howToUse: [
          'Review these top-priority items first during huddle; if On Hand is tight, verify approved substitutes or alert the Coordinator.',
          'Use the Days of Supply (DoS) badge and paired-item list to see what else in a case could be impacted.',
        ],
        howDerived: [
          'Calculates Daily Burn = Total Effective Burn (Used + Attempted Waste) ÷ Active Transaction Days, and Days of Supply (DoS) = On Hand ÷ Daily Burn.',
          'High-cost items ($100+) qualify when high-burn, paired in cases, physician-linked, AND at <= 5 Days of Supply (DoS), <= 50% par, or <= 1 On Hand.',
          'Standard items (<$100) qualify when <= 50% of Par Level or <= 3 Days of Supply (DoS). Non-billable, rep-supplied trunk stock, and inactive Backup Subs are excluded.',
        ],
      };
    }
    if (huddleFilter === 'watchlist') {
      return {
        title: 'High-Low Watchlist — Guide & Data Logic',
        subtitle: 'Separates high-impact active movers from slow-moving expiration risk.',
        howToUse: [
          'High Usage tab: Watch for "Unprotected (0 On Order)" badges on fast-moving, high-spend, or low-DoS items so replenishment is triggered before hitting zero.',
          'Low Usage tab: Check slow-moving items sitting on shelves with upcoming expirations or 60+ days since last use.',
        ],
        howDerived: [
          'High Usage strictly requires verified active recent transaction burn (> 0) and ranks items by combined Burn Volume, Period Spend Impact (Units × Unit Cost), and low Days of Supply (DoS). Inactive Backup Subs and trunk stock are excluded.',
          'Low Usage filters slower movers with On Hand > 0 that either expire within the active pull horizon or have not been used in 60+ days.',
        ],
      };
    }
    return {
      title: 'Morning Huddle Report — Guide & Data Logic',
      subtitle: '2-minute shift briefing combining MD forecasts, 30d pulls, and low Days of Supply (DoS) alerts.',
      howToUse: [
        'Tap any of the 4 top KPI tiles to isolate a single huddle section, or scroll top-to-bottom for the full briefing.',
        'Tap any supply chip or row to jump straight to its storage location, lot dates, and substitutes.',
      ],
      howDerived: [
        'Synthesizes QSight Main Inventory (On Hand, Par, On Order), Lot/Expiration dates, and Transaction Detail procedure usage.',
        'Automatically excludes archived items, virtual non-billable SKUs, rep-supplied trunk stock, and dormant Backup Substitutes (until their primary item is marked Backorder).',
      ],
    };
  }

  if (activeTab === 'burn') {
    if (burnSubTab === 'heatmap') {
      return {
        title: 'Consumption Heat Map & Burn Trends — Guide & Data Logic',
        subtitle: 'Visualizes daily and rolling clinical usage separate from restocks.',
        howToUse: [
          'Use 3–5d mode to spot sudden procedure spikes; darker orange/red cells show days where usage consumed 30%–60%+ of Par.',
          'Switch to 30d / 60d / 90d modes to spot whether an item’s consumption pace is Accelerating, Steady, or Slowing.',
        ],
        howDerived: [
          'Effective Daily Burn counts patient procedure usage plus opened-attempted waste; restocks and inter-dept transfers are isolated as "+Adj".',
          'Trend direction compares the most recent 3 transaction days against the prior 3 days (flagging >25% shifts).',
        ],
      };
    }
    if (burnSubTab === 'backorders') {
      return {
        title: 'Stale Orders / Backorder Radar — Guide & Data Logic',
        subtitle: 'Detects open On-Order quantities that have not been received across multiple snapshots.',
        howToUse: [
          'Follow up with purchasing or vendor reps on stalled lines, and verify substitute availability if On Hand is low.',
        ],
        howDerived: [
          'Compares the last 3 uploaded QSight Main Inventory snapshots and flags active non-trunk items where Qty On Order remained > 0 across all 3 snapshots.',
        ],
      };
    }
    if (burnSubTab === 'par') {
      return {
        title: 'Par Drift & Recommended Par — Guide & Data Logic',
        subtitle: 'Identifies supplies whose Par Level no longer matches real clinical consumption.',
        howToUse: [
          'Under-Par (+delta): Consider raising Par Level to prevent recurring stockouts.',
          'Over-Par (-delta): Consider lowering Par Level to free shelf space and reduce expiration waste.',
        ],
        howDerived: [
          'Uses QSight Usage Pacing Recommended Par (or estimates a 14-day buffer: Daily Burn × 14) and flags items where the difference is >= 2 units and >= 35% of current Par.',
        ],
      };
    }
    return {
      title: '1-Click Expiration Pull / Sweep Sheet — Guide & Data Logic',
      subtitle: 'Room-by-room expiration sweep list with checklist tracking and CSV export.',
      howToUse: [
        'Choose 30d, 60d, or 90d horizon at the top right, walk each Zone › Cart/Cabinet group, and check off lots as you pull them.',
        'Click Export Pull CSV to download a printable or shareable sweep sheet with current Pulled/Pending status.',
      ],
      howDerived: [
        'Joins active QSight Lot/Expiration rows (qty > 0) with each item’s primary mapped storage Zone and Asset.',
        'Calculates Days Remaining from today’s date and multiplies lot quantity by Unit Cost for at-risk dollar valuation.',
      ],
    };
  }

  if (activeTab === 'revenue') {
    if (revenueSubTab === 'cost_compare') {
      return {
        title: 'Cost Compare Report — Guide & Data Logic',
        subtitle: 'Compares unit costs across comparable supplies and vendors.',
        howToUse: [
          'Review high-variance items to identify lower-cost clinical equivalents or contract discrepancies.',
        ],
        howDerived: [
          'Evaluates recorded Unit Cost from Main Inventory, Lot summaries, and Usage Pacing records across active catalog items.',
        ],
      };
    }
    if (revenueSubTab === 'rg') {
      return {
        title: 'Revenue Guardian (RG) Pre-Audit — Guide & Data Logic',
        subtitle: 'Flags billing and clinical pairing exceptions across reconstructed encounters over the last 45 days.',
        howToUse: [
          'Filter by audit rule (Watchman PPPR, Dual Ablation, Dual Anchors, Missing ICE, or Missing Patches) and tap Inspect Encounter to verify every scanned item and timestamp.',
        ],
        howDerived: [
          'Reconstructs physician encounters using 90-minute rolling gaps, clinical anchor rules, and tech/room boundaries across the last 45 days.',
          'Checks 5 rules: Watchman device vs. PPPR bundle mismatch, 2+ Used ablation catheters in one case, 2+ Used ICE/Generator/LAAO anchors in one case, transseptal needle/sheath without ICE, and ablation catheter without mapping/return patches.',
        ],
      };
    }
    if (revenueSubTab === 'instant_add') {
      return {
        title: 'Stocked Instant-Add Exceptions — Guide & Data Logic',
        subtitle: 'Flags stocked items added on the fly during cases with transaction type, scan clock time, and scanning tech.',
        howToUse: [
          'Review who performed the Instant-Add and when, or tap "Trunk Stock" on rep/consignment items to suppress future false alerts.',
        ],
        howDerived: [
          'Extracts Add - Instant Add transactions from QSight Transaction Detail (preserving combined Date/Time and scanning User/Tech) for non-virtual items not tagged as Trunk Stock.',
        ],
      };
    }
    if (revenueSubTab === 'ghost_lots') {
      return {
        title: 'Ghost Lots & Sync Hygiene — Guide & Data Logic',
        subtitle: 'Finds mismatches between Main Inventory On-Hand counts and Lot/Expiration files.',
        howToUse: [
          'Inspect flagged items to reconcile expired lots still sitting on file, missing lot dates, or On-Hand vs. lot count gaps of 3+ units.',
        ],
        howDerived: [
          'Cross-checks Main Inventory quantityOnHand against Lot Summary totalLotQty and expiredQty (automatically skipping virtual PERPROC SKUs).',
        ],
      };
    }
    if (revenueSubTab === 'loaners') {
      return {
        title: 'Unreturned Loaners & Transfers — Guide & Data Logic',
        subtitle: 'Tracks inter-department or rep loaner units that have not yet been returned.',
        howToUse: [
          'Verify whether loaned-out units have been returned to stock or billed to the receiving department.',
        ],
        howDerived: [
          'Nets Loaned Out minus Loaned Returned quantities across all uploaded Transaction Detail rollups per catalog number.',
        ],
      };
    }
    return {
      title: 'Clinical Waste Events — Guide & Data Logic',
      subtitle: 'Quantifies financial loss from damaged, attempted, and opened-not-used supplies.',
      howToUse: [
        'Tap any of the 3 top waste category cards to filter events, then tap an event row to see all other items used on that same case/day.',
      ],
      howDerived: [
        'Categorizes QSight waste transactions into Discarded - Damaged, Opened - Attempted to Use, and Opened - Not Used, multiplying quantity by Unit Cost.',
        'Correlates same-day physician procedure clusters to show accompanying case supplies.',
      ],
    };
  }

  if (healthSubTab === 'hygiene') {
    return {
      title: 'Data Hygiene & Barcode Readiness — Guide & Data Logic',
      subtitle: 'Identifies missing bin locations, missing GTIN/CDM codes, and overcrowded spots.',
      howToUse: [
        'Switch between Data Hygiene Queue and RG/Vital Barcode Gaps, then tap any item to assign its storage spot or scan/link its UDI GTIN.',
      ],
      howDerived: [
        'Checks active supplies for: (1) zero active locations (excluding Trunk Stock and virtual No-Location SKUs), (2) missing UDI/GTIN Product ID, or (3) 4+ SKUs sharing the exact same spot.',
        'Barcode Gaps specifically isolates Case-Stopper and RG-Critical items missing a GTIN or Epic CDM code.',
      ],
    };
  }
  if (healthSubTab === 'ep_hub') {
    return {
      title: 'EP Hub Preference Card Bridge — Guide & Data Logic',
      subtitle: 'Cross-references physical inventory against physician preference cards.',
      howToUse: [
        'Review orphaned stocked SKUs that are sitting on shelves without active physician preference card demand.',
      ],
      howDerived: [
        'Compares active supplies with On Hand > 0 against catalog numbers and approved substitutes referenced in synced EP Hub metadata.',
      ],
    };
  }
  return {
    title: 'Inventory Valuation — Guide & Data Logic',
    subtitle: 'Total on-hand capital value broken down by clinical storage zone.',
    howToUse: [
      'Use zone totals to see where high-dollar inventory is concentrated across Sterile Core, Cath Lab, and IR rooms.',
    ],
    howDerived: [
      'Sums (Quantity On Hand × Unit Cost) for all active non-archived supplies matching the top filter, grouped by each item’s primary mapped Area.',
    ],
  };
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  onOpenProduct,
  onOpenAdmin,
}) => {
  const { supplies, locations, analyticsState, substituteLinks, activeRole, updateSupply } =
    useInventory();
  const initialNav = useMemo(() => loadPersistedNav(), []);

  const [activeTab, setActiveTab] = useState<AnalyticsTab>(initialNav.activeTab);
  const [globalFilter, setGlobalFilter] = useState<GlobalFilter>('all');

  const [huddleFilter, setHuddleFilter] = useState<HuddleCardFilter>(initialNav.huddleFilter);
  const [watchlistTier, setWatchlistTier] = useState<'high' | 'low'>('high');
  const [burnSubTab, setBurnSubTab] = useState<BurnSubTab>(initialNav.burnSubTab);
  const [burnHorizon, setBurnHorizon] = useState<BurnHorizon>('5d');
  const [revenueSubTab, setRevenueSubTab] = useState<RevenueSubTab>(initialNav.revenueSubTab);
  const [healthSubTab, setHealthSubTab] = useState<HealthSubTab>(initialNav.healthSubTab);
  const [keyOpen, setKeyOpen] = useState(false);

  const [wasteFilter, setWasteFilter] = useState<WasteCardFilter>('all');
  const [selectedWasteEvent, setSelectedWasteEvent] = useState<EnrichedWasteEvent | null>(null);
  const [healthFilter, setHealthFilter] = useState<HealthCardFilter>('all');
  const [rgCategoryFilter, setRgCategoryFilter] = useState<'all' | RgAuditCategory>('all');
  const [rgInspectTarget, setRgInspectTarget] = useState<{
    physicianName: string;
    encounterId?: string;
  } | null>(null);

  const [pullHorizonDays, setPullHorizonDays] = useState<30 | 60 | 90>(60);
  const [pulledLotIds, setPulledLotIds] = useState<Record<string, boolean>>({});

  const canManage =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';
  const isAdmin = activeRole === 'Administrator';
  const isStaffView = !canManage;

  useEffect(() => {
    try {
      const payload: PersistedAnalyticsNav = {
        activeTab,
        huddleFilter,
        burnSubTab,
        revenueSubTab,
        healthSubTab,
      };
      sessionStorage.setItem(ANALYTICS_NAV_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [activeTab, huddleFilter, burnSubTab, revenueSubTab, healthSubTab]);

  useEffect(() => {
    if (isStaffView) {
      if (activeTab !== 'huddle' && activeTab !== 'burn') {
        setActiveTab('huddle');
      }
      if (burnSubTab !== 'pull') {
        setBurnSubTab('pull');
      }
      if (globalFilter !== 'all') {
        setGlobalFilter('all');
      }
    }
  }, [isStaffView, activeTab, burnSubTab, globalFilter]);

  const kpiMetrics = useMemo(() => {
    const activeSupplies = supplies.filter((s) => !s.isArchived);
    const totalSupplies = activeSupplies.length;
    const locatedCatalogSet = new Set(
      locations.filter((l) => l.active).map((l) => l.catalogNo.toLowerCase())
    );
    const locatedCount = activeSupplies.filter((s) =>
      locatedCatalogSet.has(s.catalogNo.toLowerCase())
    ).length;
    const unlocatedCount = activeSupplies.filter(
      (s) =>
        !s.isTrunkStock &&
        !s.hasNoLocation &&
        !locatedCatalogSet.has(s.catalogNo.toLowerCase())
    ).length;
    const locationPercentage =
      totalSupplies > 0 ? Math.round((locatedCount / totalSupplies) * 100) : 0;

    return {
      totalSupplies,
      locationPercentage,
      unlocatedCount,
    };
  }, [supplies, locations]);

  const report = useMemo(
    () =>
      computeAnalyticsReports(
        supplies,
        locations,
        analyticsState,
        isStaffView ? 'all' : globalFilter,
        pullHorizonDays,
        burnHorizon,
        substituteLinks
      ),
    [
      supplies,
      locations,
      analyticsState,
      isStaffView,
      globalFilter,
      pullHorizonDays,
      burnHorizon,
      substituteLinks,
    ]
  );

  const hasAnyUploads =
    analyticsState.snapshots.length > 0 ||
    analyticsState.transactionRollups.length > 0 ||
    Object.keys(analyticsState.lotSummaries).length > 0;

  const filteredWasteEvents = useMemo(() => {
    if (wasteFilter === 'all') return report.wasteEvents;
    return report.wasteEvents.filter((ev) => ev.bucket === wasteFilter);
  }, [wasteFilter, report.wasteEvents]);

  const rgCategoryCounts = useMemo(() => {
    const counts: Record<RgAuditCategory, number> = {
      pppr_mismatch: 0,
      dual_ablation: 0,
      dual_anchor: 0,
      transseptal_no_ice: 0,
      ablation_no_patches: 0,
    };
    for (const f of report.rgAuditFindings) {
      counts[f.category] = (counts[f.category] || 0) + 1;
    }
    return counts;
  }, [report.rgAuditFindings]);

  const filteredRgFindings = useMemo(() => {
    if (rgCategoryFilter === 'all') return report.rgAuditFindings;
    return report.rgAuditFindings.filter((f) => f.category === rgCategoryFilter);
  }, [rgCategoryFilter, report.rgAuditFindings]);

  const activeGuide = useMemo(
    () => getReportGuide(activeTab, huddleFilter, burnSubTab, revenueSubTab, healthSubTab),
    [activeTab, huddleFilter, burnSubTab, revenueSubTab, healthSubTab]
  );

  const handleMarkAsTrunkStock = (e: React.MouseEvent, catalogNo: string) => {
    e.stopPropagation();
    if (!canManage) return;
    updateSupply(catalogNo, { isTrunkStock: true });
  };

  const togglePulledLot = (e: React.MouseEvent, lotId: string) => {
    e.stopPropagation();
    setPulledLotIds((prev) => ({ ...prev, [lotId]: !prev[lotId] }));
  };

  const handleExportPullSheetCSV = () => {
    const headers = [
      'Zone (Area)',
      'Storage Unit (Asset)',
      'Full Location',
      'Catalog No.',
      'Description',
      'Lot No.',
      'Expiration Date',
      'Days Remaining',
      'Qty (Ea)',
      'Est. Value ($)',
      'Pulled Status',
    ];

    const escapeCell = (val: string | number) =>
      `"${String(val).replace(/"/g, '""')}"`;

    const rows: string[] = [];
    for (const grp of report.expiringPullGroups) {
      for (const item of grp.items) {
        rows.push(
          [
            escapeCell(item.area),
            escapeCell(item.asset),
            escapeCell(item.fullAddress),
            escapeCell(item.catalogNo),
            escapeCell(item.description),
            escapeCell(item.lotNo),
            escapeCell(item.expirationDate),
            escapeCell(item.daysUntilExp),
            escapeCell(item.qty),
            escapeCell(item.estValue.toFixed(2)),
            escapeCell(pulledLotIds[item.id] ? 'Pulled' : 'Pending'),
          ].join(',')
        );
      }
    }

    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ep-expiration-pull-sheet-${pullHorizonDays}d-${new Date()
      .toISOString()
      .slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const pulledCount = useMemo(() => {
    let count = 0;
    for (const g of report.expiringPullGroups) {
      for (const item of g.items) {
        if (pulledLotIds[item.id]) count++;
      }
    }
    return count;
  }, [report.expiringPullGroups, pulledLotIds]);

  const totalPullLotRows = useMemo(
    () => report.expiringPullGroups.reduce((acc, g) => acc + g.items.length, 0),
    [report.expiringPullGroups]
  );

  const visibleTabs = isStaffView
    ? [
        {
          id: 'huddle' as AnalyticsTab,
          label: '1. Huddle Report',
          icon: ShieldAlert,
          badge: report.morningHuddleCritical.length + report.huddleExpiring30dPulls.length,
          badgeTone:
            report.morningHuddleCritical.length > 0
              ? 'bg-red-100 text-red-700'
              : 'bg-emerald-100 text-emerald-700',
        },
        {
          id: 'burn' as AnalyticsTab,
          label: '2. Expiration Pull',
          icon: Calendar,
          badge: totalPullLotRows,
          badgeTone:
            totalPullLotRows > 0
              ? 'bg-amber-100 text-amber-800'
              : 'bg-blue-100 text-[#0078D4]',
        },
      ]
    : [
        {
          id: 'huddle' as AnalyticsTab,
          label: '1. Huddle',
          icon: ShieldAlert,
          badge: report.morningHuddleCritical.length + report.huddleExpiring30dPulls.length,
          badgeTone:
            report.morningHuddleCritical.length > 0
              ? 'bg-red-100 text-red-700'
              : 'bg-emerald-100 text-emerald-700',
        },
        {
          id: 'burn' as AnalyticsTab,
          label: '2. Burn & Exp',
          icon: Flame,
          badge: totalPullLotRows,
          badgeTone:
            totalPullLotRows > 0
              ? 'bg-amber-100 text-amber-800'
              : 'bg-blue-100 text-[#0078D4]',
        },
        {
          id: 'revenue' as AnalyticsTab,
          label: '3. Revenue & Waste',
          icon: Receipt,
          badge:
            report.stockedInstantAdds.length +
            report.rgAuditFindings.length +
            report.ghostLots.length,
          badgeTone:
            report.stockedInstantAdds.length + report.rgAuditFindings.length > 0
              ? 'bg-amber-100 text-amber-800'
              : 'bg-emerald-100 text-emerald-700',
        },
        {
          id: 'health' as AnalyticsTab,
          label: '4. Lab Health',
          icon: Activity,
          badge: report.hygieneQueue.length,
          badgeTone: 'bg-slate-100 text-slate-700',
        },
      ];

  return (
    <div className="max-w-4xl mx-auto px-4 py-5 space-y-5">
      {!isStaffView && (
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-white rounded-2xl p-3.5 border border-gray-200/80 shadow-xs flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#0078D4] flex items-center justify-center shrink-0">
              <Boxes className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-lg font-bold text-gray-900 leading-none">
                {kpiMetrics.totalSupplies}
              </div>
              <div className="text-[11px] font-medium text-gray-500 mt-0.5 truncate">
                Total SKUs
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl p-3.5 border border-gray-200/80 shadow-xs flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-lg font-bold text-gray-900 leading-none">
                {kpiMetrics.locationPercentage}%
              </div>
              <div className="text-[11px] font-medium text-gray-500 mt-0.5 truncate">
                Storage Mapped
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setActiveTab('health');
              setHealthSubTab('hygiene');
              setHealthFilter('all');
            }}
            className="bg-white rounded-2xl p-3.5 border border-amber-200/80 shadow-xs flex items-center gap-3 text-left hover:bg-amber-50/40 transition group"
          >
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0 group-hover:scale-105 transition">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-lg font-bold text-amber-700 leading-none">
                {kpiMetrics.unlocatedCount}
              </div>
              <div className="text-[11px] font-medium text-gray-500 mt-0.5 truncate">
                Needs Location
              </div>
            </div>
          </button>
        </div>
      )}

      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-3.5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[#0078D4]" />
              {isStaffView ? 'Huddle & Expiration Reports' : 'Clinical Inventory Analytics'}
            </h1>
            <p className="text-xs text-gray-500">
              {isStaffView
                ? 'Review daily shift huddle priorities and upcoming shelf expiration pulls'
                : 'Select a bucket and sub-report pill below to jump directly to the data you need'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setKeyOpen((prev) => !prev)}
              aria-expanded={keyOpen}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition ${
                keyOpen
                  ? 'bg-[#0078D4] text-white border-[#0078D4] shadow-2xs'
                  : 'bg-blue-50/70 hover:bg-blue-100/80 text-[#0078D4] border-blue-200'
              }`}
            >
              <Info className="w-3.5 h-3.5" />
              <span>Report Key &amp; Logic</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-bold transition"
              >
                + Upload QSight Files
              </button>
            )}
          </div>
        </div>

        {keyOpen && (
          <div className="p-4 rounded-2xl bg-slate-50 border border-blue-200/90 text-xs space-y-3 animate-in fade-in duration-150">
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-gray-200/80">
              <div>
                <span className="font-extrabold text-gray-900 flex items-center gap-1.5 text-sm">
                  <Info className="w-4 h-4 text-[#0078D4] shrink-0" />
                  <span>{activeGuide.title}</span>
                </span>
                <p className="text-gray-600 mt-0.5">{activeGuide.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setKeyOpen(false)}
                aria-label="Close report key"
                className="p-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-200/60 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-white border border-gray-200/80 space-y-1.5">
                <div className="font-extrabold text-[11px] uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                  <CheckCircle className="w-3.5 h-3.5" />
                  <span>How to Use This Report</span>
                </div>
                <ul className="space-y-1.5 text-gray-700 list-disc pl-4 leading-relaxed">
                  {activeGuide.howToUse.map((pt, idx) => (
                    <li key={idx}>{pt}</li>
                  ))}
                </ul>
              </div>

              <div className="p-3 rounded-xl bg-white border border-gray-200/80 space-y-1.5">
                <div className="font-extrabold text-[11px] uppercase tracking-wider text-[#0078D4] flex items-center gap-1.5">
                  <Database className="w-3.5 h-3.5" />
                  <span>How Data Is Derived</span>
                </div>
                <ul className="space-y-1.5 text-gray-700 list-disc pl-4 leading-relaxed">
                  {activeGuide.howDerived.map((pt, idx) => (
                    <li key={idx}>{pt}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

        {!isStaffView && (
          <div className="flex items-center gap-2 flex-wrap pt-1">
            {(
              [
                { id: 'all', label: 'All Items' },
                { id: 'case_stoppers', label: 'Case-Stoppers Only' },
                { id: 'rg_critical', label: 'RG-Critical Only' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setGlobalFilter(f.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                  globalFilter === f.id
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'bg-gray-100 hover:bg-gray-200 text-gray-700'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}

        <div className={`grid gap-2 pt-1 ${isStaffView ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'}`}>
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  if (isStaffView && tab.id === 'burn') {
                    setBurnSubTab('pull');
                  }
                }}
                className={`p-2.5 rounded-xl border text-left transition flex items-center justify-between gap-2 ${
                  active
                    ? 'bg-[#0078D4] text-white border-[#0078D4] shadow-sm'
                    : 'bg-gray-50 hover:bg-gray-100 text-gray-800 border-gray-200'
                }`}
              >
                <span className="flex items-center gap-1.5 text-xs font-bold truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{tab.label}</span>
                </span>
                <span
                  className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-full shrink-0 ${
                    active ? 'bg-white/25 text-white' : tab.badgeTone
                  }`}
                >
                  {tab.badge}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {!hasAnyUploads && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <p className="font-extrabold">
              {isStaffView
                ? 'No Recent QSight Snapshot Uploaded Yet'
                : 'Upload QSight Exports to Unlock Predictive Burn & Audits'}
            </p>
            <p className="text-amber-800 mt-0.5">
              {isStaffView
                ? 'Huddle and expiration pull lists will populate automatically after a Coordinator or Admin uploads the latest QSight files.'
                : 'Drop your Main Inventory, Lot/Expiration, Transaction Detail, or Usage Pacing CSVs into the Smart Dropzone in Administration.'}
            </p>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl shrink-0"
            >
              Open Smart Dropzone
            </button>
          )}
        </div>
      )}

      {activeTab === 'huddle' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() =>
                setHuddleFilter((prev) => (prev === 'critical' ? 'all' : 'critical'))
              }
              className={`bg-white rounded-2xl p-3.5 border text-left transition ${
                huddleFilter === 'critical'
                  ? 'border-red-500 ring-2 ring-red-500/30 shadow-sm bg-red-50/30'
                  : 'border-red-200/80 shadow-xs hover:border-red-400'
              }`}
            >
              <span className="text-[10px] font-bold uppercase text-red-600 block">
                Huddle Critical
              </span>
              <div className="text-2xl font-black text-red-700 mt-0.5">
                {report.morningHuddleCritical.length}
              </div>
              <div className="text-[11px] text-gray-500">Low Days of Supply (DoS) / low par</div>
            </button>

            <button
              type="button"
              onClick={() =>
                setHuddleFilter((prev) => (prev === 'expiring30d' ? 'all' : 'expiring30d'))
              }
              className={`bg-white rounded-2xl p-3.5 border text-left transition ${
                huddleFilter === 'expiring30d'
                  ? 'border-orange-500 ring-2 ring-orange-500/30 shadow-sm bg-orange-50/40'
                  : 'border-orange-200/80 shadow-xs hover:border-orange-400'
              }`}
            >
              <span className="text-[10px] font-bold uppercase text-orange-700 block">
                30d Priority Pulls
              </span>
              <div className="text-2xl font-black text-orange-700 mt-0.5">
                {report.huddleExpiring30dPulls.length}
              </div>
              <div className="text-[11px] text-gray-500">Use first or pull</div>
            </button>

            <button
              type="button"
              onClick={() =>
                setHuddleFilter((prev) => (prev === 'watchlist' ? 'all' : 'watchlist'))
              }
              className={`bg-white rounded-2xl p-3.5 border text-left transition ${
                huddleFilter === 'watchlist'
                  ? 'border-amber-500 ring-2 ring-amber-500/30 shadow-sm bg-amber-50/40'
                  : 'border-amber-200/80 shadow-xs hover:border-amber-400'
              }`}
            >
              <span className="text-[10px] font-bold uppercase text-amber-700 block">
                High-Low Watchlist
              </span>
              <div className="text-2xl font-black text-amber-800 mt-0.5">
                {report.highLowWatchlist.length}
              </div>
              <div className="text-[11px] text-gray-500">
                {report.highUsageWatch.length} high • {report.lowUsageWatch.length} low
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                setHuddleFilter((prev) => (prev === 'forecast' ? 'all' : 'forecast'))
              }
              className={`bg-white rounded-2xl p-3.5 border text-left transition ${
                huddleFilter === 'forecast'
                  ? 'border-[#0078D4] ring-2 ring-[#0078D4]/30 shadow-sm bg-blue-50/40'
                  : 'border-blue-200/80 shadow-xs hover:border-blue-400'
              }`}
            >
              <span className="text-[10px] font-bold uppercase text-[#0078D4] block">
                MD Lab Forecast
              </span>
              <div className="text-2xl font-black text-gray-900 mt-0.5">
                {(report.todayPhysicianForecast?.physicians.length || 0) +
                  report.upcomingPhysicianForecasts.reduce((s, d) => s + d.physicians.length, 0)}
              </div>
              <div className="text-[11px] text-gray-500">Today + upcoming days</div>
            </button>
          </div>

          {(huddleFilter === 'all' || huddleFilter === 'forecast') && (
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-blue-200/90 shadow-xs space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#0078D4]" />
                  <span>Physician Lab Day Huddle &amp; Weekly Forecast</span>
                </h2>
                <span className="text-[11px] font-semibold text-gray-500">
                  Tap any supply chip to open details
                </span>
              </div>

              {report.todayPhysicianForecast ? (
                <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 space-y-2.5 text-xs">
                  <div className="font-extrabold text-[#0078D4] uppercase text-[11px] tracking-wider">
                    Today ({report.todayPhysicianForecast.dayName}) — Expected Lab Physicians
                  </div>
                  {report.todayPhysicianForecast.physicians.map((doc) => (
                    <div
                      key={doc.name}
                      className="p-3 rounded-xl bg-white border border-blue-100 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-gray-900">{doc.name}</span>
                        <span className="text-[10px] text-gray-500 font-semibold">
                          Seen on {doc.historicalDaysCount} {report.todayPhysicianForecast?.dayName}(s)
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {doc.topSupplies.map((item) => (
                          <button
                            key={item.catalogNo}
                            type="button"
                            onClick={() => onOpenProduct(item.catalogNo)}
                            title={`${item.description} (${item.catalogNo})`}
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition flex items-center gap-1 ${
                              item.isLow
                                ? 'bg-red-50 border-red-200 text-red-800 hover:bg-red-100'
                                : 'bg-gray-50 border-gray-200 text-gray-800 hover:bg-blue-50'
                            }`}
                          >
                            <span className="font-bold">{item.shortName}</span>
                            <span className="opacity-75">• OH: {item.onHand}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-gray-500 italic">
                  No historical physician lab sessions recorded for today&apos;s day of the week yet.
                </p>
              )}

              {report.upcomingPhysicianForecasts.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-gray-500">
                    Upcoming Days Forecast
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {report.upcomingPhysicianForecasts.map((dayFc) => (
                      <div
                        key={dayFc.dayName}
                        className="p-3 rounded-xl bg-slate-50 border border-gray-200/80 space-y-2 text-xs"
                      >
                        <div className="font-extrabold text-gray-900">{dayFc.dayName}</div>
                        {dayFc.physicians.slice(0, 3).map((doc) => (
                          <div key={doc.name} className="space-y-1">
                            <div className="text-[11px] font-bold text-gray-800">{doc.name}</div>
                            <div className="flex items-center gap-1 flex-wrap">
                              {doc.topSupplies.slice(0, 3).map((s) => (
                                <button
                                  key={s.catalogNo}
                                  type="button"
                                  onClick={() => onOpenProduct(s.catalogNo)}
                                  title={`${s.description} (${s.catalogNo})`}
                                  className={`px-2 py-0.5 rounded border text-[10px] font-semibold transition ${
                                    s.isLow
                                      ? 'bg-red-50 border-red-200 text-red-800 hover:bg-red-100'
                                      : 'bg-white border-gray-200 text-gray-700 hover:bg-blue-50'
                                  }`}
                                >
                                  {s.shortName} (OH:{s.onHand})
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {(huddleFilter === 'all' || huddleFilter === 'expiring30d') && (
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-orange-200/90 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-orange-600" />
                  <span>
                    High-Priority 30-Day Expiration Pulls ({report.huddleExpiring30dPulls.length})
                  </span>
                </h2>
                <span className="text-[11px] text-orange-800 font-semibold">
                  Use first or pull from shelf
                </span>
              </div>

              {report.huddleExpiring30dPulls.length === 0 ? (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>All Clear — No items expiring within 30 days.</span>
                </div>
              ) : (
                <div className="divide-y divide-gray-100 max-h-64 overflow-y-auto text-xs">
                  {report.huddleExpiring30dPulls.slice(0, 20).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onOpenProduct(item.catalogNo)}
                      className="w-full py-2.5 text-left hover:bg-orange-50/40 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-gray-900">
                            {toShortSupplyName(item.description, item.catalogNo)}
                          </span>
                          <span className="font-mono text-[10px] font-bold text-[#0078D4]">
                            {item.catalogNo}
                          </span>
                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-700">
                            Lot: {item.lotNo}
                          </span>
                          <span className="text-[11px] text-gray-500">{item.fullAddress}</span>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-extrabold ${
                          item.isExpired
                            ? 'bg-red-100 text-red-800'
                            : 'bg-orange-100 text-orange-800'
                        }`}
                      >
                        {item.isExpired ? 'EXPIRED' : `${item.daysUntilExp}d`} • {item.qty} ea
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {(huddleFilter === 'all' || huddleFilter === 'critical') && (
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-red-200/80 shadow-xs space-y-3">
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-red-600" />
                <span>
                  Huddle Critical Items — Low Days of Supply (DoS) &amp; Low Par (
                  {report.morningHuddleCritical.length})
                </span>
              </h2>
              {report.morningHuddleCritical.length === 0 ? (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>No active items currently meet Huddle Critical shortage thresholds.</span>
                </div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {report.morningHuddleCritical.slice(0, 20).map((item) => (
                    <div
                      key={item.supply.catalogNo}
                      onClick={() => onOpenProduct(item.supply.catalogNo)}
                      className="py-3 hover:bg-red-50/30 transition flex items-center justify-between gap-3 cursor-pointer text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-extrabold text-gray-900">
                            {toShortSupplyName(item.supply.description, item.supply.catalogNo)}
                          </span>
                          <span className="font-mono text-[11px] font-bold text-[#0078D4]">
                            {item.supply.catalogNo}
                          </span>
                          {item.daysOfSupply !== undefined && (
                            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-red-100 text-red-800 tabular-nums">
                              {item.daysOfSupply}d DoS
                            </span>
                          )}
                          {item.linkedPhysicians.map((doc) => (
                            <span
                              key={doc}
                              className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-[#0078D4]"
                            >
                              {doc}
                            </span>
                          ))}
                        </div>
                        <p className="text-[11px] text-gray-500 mt-0.5">
                          On Hand: <strong>{item.supply.quantityOnHand}</strong> • Par:{' '}
                          <strong>{item.supply.parLevel ?? '—'}</strong> • Burn:{' '}
                          <strong>{item.avgDailyBurn}/d</strong>
                          {item.coUsedWith.length > 0 && (
                            <>
                              {' '}
                              • Paired with:{' '}
                              <span className="font-mono">{item.coUsedWith.join(', ')}</span>
                            </>
                          )}
                        </p>
                      </div>
                      <ArrowRight className="w-4 h-4 text-gray-300 shrink-0" />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {(huddleFilter === 'all' || huddleFilter === 'watchlist') && (
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-amber-200/80 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-amber-600" />
                  <span>High-Low Usage &amp; Exposure Watchlist</span>
                </h2>
                <div className="inline-flex rounded-xl bg-gray-100 p-0.5 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setWatchlistTier('high')}
                    className={`px-3 py-1 rounded-lg transition ${
                      watchlistTier === 'high'
                        ? 'bg-amber-600 text-white'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    High Usage ({report.highUsageWatch.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setWatchlistTier('low')}
                    className={`px-3 py-1 rounded-lg transition ${
                      watchlistTier === 'low'
                        ? 'bg-slate-800 text-white'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    Low Usage ({report.lowUsageWatch.length})
                  </button>
                </div>
              </div>

              {(watchlistTier === 'high' ? report.highUsageWatch : report.lowUsageWatch)
                .length === 0 ? (
                <p className="text-xs text-gray-500 italic">
                  No items currently flagged in this watchlist tier.
                </p>
              ) : (
                <div className="divide-y divide-gray-100 max-h-72 overflow-y-auto text-xs">
                  {(watchlistTier === 'high' ? report.highUsageWatch : report.lowUsageWatch)
                    .slice(0, 25)
                    .map((w) => (
                      <div
                        key={w.supply.catalogNo}
                        onClick={() => onOpenProduct(w.supply.catalogNo)}
                        className="py-2.5 hover:bg-amber-50/40 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-gray-900">
                              {toShortSupplyName(w.supply.description, w.supply.catalogNo)}
                            </span>
                            <span className="font-mono text-[11px] font-bold text-[#0078D4]">
                              {w.supply.catalogNo}
                            </span>
                            {w.isUnprotected && (
                              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-red-100 text-red-700">
                                Unprotected (0 On Order)
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            {w.reason} • OH: <strong>{w.supply.quantityOnHand}</strong>
                          </p>
                        </div>
                        <ArrowRight className="w-4 h-4 text-gray-300 shrink-0" />
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === 'burn' && (
        <div className="space-y-4">
          {!isStaffView && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {(
                [
                  { id: 'pull', label: `Expiration Pull (${totalPullLotRows})` },
                  { id: 'heatmap', label: `Burn Heat Map (${report.heatMapRows.length})` },
                  { id: 'backorders', label: `Stale Orders (${report.staleBackorders.length})` },
                  { id: 'par', label: `Par Drift (${report.parDriftItems.length})` },
                ] as { id: BurnSubTab; label: string }[]
              ).map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setBurnSubTab(sub.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 ${
                    burnSubTab === sub.id
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-100'
                  }`}
                >
                  {sub.label}
                </button>
              ))}
            </div>
          )}

          {(isStaffView || burnSubTab === 'pull') && (
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-amber-300/90 shadow-xs space-y-3.5">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-amber-600" />
                    <span>1-Click Expiration Pull / Sweep Sheet</span>
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Grouped by room &amp; cart •{' '}
                    <strong>{report.expiringPullTotalUnits} units</strong> (
                    {formatCurrency(report.expiringPullTotalValue)}) expiring within{' '}
                    {pullHorizonDays} days
                    {pulledCount > 0 ? ` • ${pulledCount}/${totalPullLotRows} pulled` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex rounded-xl bg-gray-100 p-0.5 text-xs font-bold">
                    {([30, 60, 90] as const).map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => setPullHorizonDays(days)}
                        className={`px-2.5 py-1 rounded-lg transition ${
                          pullHorizonDays === days
                            ? 'bg-amber-600 text-white shadow-2xs'
                            : 'text-gray-600 hover:text-gray-900'
                        }`}
                      >
                        {days}d
                      </button>
                    ))}
                  </div>

                  {totalPullLotRows > 0 && (
                    <button
                      type="button"
                      onClick={handleExportPullSheetCSV}
                      className="px-3 py-1.5 rounded-xl bg-[#0078D4] hover:bg-[#106EBE] text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export Pull CSV</span>
                    </button>
                  )}
                </div>
              </div>

              {report.expiringPullGroups.length === 0 ? (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>
                    All Clear — No lots expiring within the next {pullHorizonDays} days.
                  </span>
                </div>
              ) : (
                <div className="space-y-3">
                  {report.expiringPullGroups.map((group) => (
                    <div
                      key={group.groupKey}
                      className="rounded-xl border border-gray-200/90 overflow-hidden"
                    >
                      <div className="px-3.5 py-2 bg-slate-50 border-b border-gray-200/80 flex items-center justify-between gap-2 text-xs">
                        <span className="font-extrabold text-gray-900 flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-[#0078D4]" />
                          <span>
                            {group.area} › {group.asset}
                          </span>
                        </span>
                        <span className="text-[11px] font-bold text-amber-900">
                          {group.totalUnits} units ({formatCurrency(group.totalValue)})
                        </span>
                      </div>

                      <div className="divide-y divide-gray-100">
                        {group.items.map((item) => {
                          const isPulled = Boolean(pulledLotIds[item.id]);
                          return (
                            <div
                              key={item.id}
                              onClick={() => onOpenProduct(item.catalogNo)}
                              className={`px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs cursor-pointer transition ${
                                isPulled
                                  ? 'bg-emerald-50/50 opacity-65'
                                  : 'hover:bg-amber-50/40'
                              }`}
                            >
                              <div className="flex items-start gap-2.5 min-w-0">
                                <button
                                  type="button"
                                  onClick={(e) => togglePulledLot(e, item.id)}
                                  className="mt-0.5 text-[#0078D4] hover:text-[#106EBE] shrink-0"
                                >
                                  {isPulled ? (
                                    <CheckSquare className="w-4 h-4 text-emerald-600" />
                                  ) : (
                                    <Square className="w-4 h-4 text-gray-400" />
                                  )}
                                </button>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span
                                      className={`font-mono font-bold text-[#0078D4] ${
                                        isPulled ? 'line-through' : ''
                                      }`}
                                    >
                                      {item.catalogNo}
                                    </span>
                                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-800 font-semibold">
                                      Lot: {item.lotNo}
                                    </span>
                                    <span className="text-[11px] text-gray-500">
                                      {item.fullAddress}
                                    </span>
                                  </div>
                                  <p
                                    className={`font-semibold text-gray-900 truncate mt-0.5 ${
                                      isPulled ? 'line-through' : ''
                                    }`}
                                  >
                                    {item.description}
                                  </p>
                                </div>
                              </div>

                              <div className="text-right shrink-0">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-extrabold ${
                                    item.isExpired
                                      ? 'bg-red-100 text-red-800'
                                      : item.daysUntilExp <= 30
                                      ? 'bg-orange-100 text-orange-800'
                                      : 'bg-amber-100 text-amber-900'
                                  }`}
                                >
                                  {item.isExpired
                                    ? 'EXPIRED'
                                    : `${item.daysUntilExp}d (${item.expirationDate})`}
                                </span>
                                <div className="text-[11px] font-bold text-gray-700 mt-0.5">
                                  {item.qty} ea • {formatCurrency(item.estValue)}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {!isStaffView && burnSubTab === 'heatmap' && (
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                    <Flame className="w-4 h-4 text-orange-500" />
                    <span>Consumption Heat Map &amp; Burn Trends</span>
                  </h2>
                  <p className="text-xs text-gray-500">
                    Switch between 3–5 day daily burn and 30 / 60 / 90 day rolling trends.
                  </p>
                </div>

                <div className="inline-flex rounded-xl bg-gray-100 p-0.5 text-xs font-bold">
                  {(
                    [
                      { id: '5d', label: '3–5d' },
                      { id: '30d', label: '30d' },
                      { id: '60d', label: '60d' },
                      { id: '90d', label: '90d' },
                    ] as { id: BurnHorizon; label: string }[]
                  ).map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => setBurnHorizon(h.id)}
                      className={`px-2.5 py-1 rounded-lg transition ${
                        burnHorizon === h.id
                          ? 'bg-orange-500 text-white shadow-2xs'
                          : 'text-gray-600 hover:text-gray-900'
                      }`}
                    >
                      {h.label}
                    </button>
                  ))}
                </div>
              </div>

              {report.heatMapRows.length === 0 ? (
                <p className="text-xs text-gray-500 italic">
                  Upload a Transaction Detail or Usage Pacing CSV to populate burn trends.
                </p>
              ) : burnHorizon === '5d' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-gray-200 text-gray-500 text-[10px] uppercase">
                        <th className="text-left py-2 pr-2">Item</th>
                        {report.heatMapDates.map((d) => (
                          <th key={d} className="text-center py-2 px-1.5 whitespace-nowrap">
                            {d.slice(5)}
                          </th>
                        ))}
                        <th className="text-right py-2 pl-2">Total</th>
                        <th className="text-right py-2 pl-2">OH / Par</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {report.heatMapRows.slice(0, 25).map((row) => (
                        <tr
                          key={row.catalogNo}
                          onClick={() => onOpenProduct(row.catalogNo)}
                          className="hover:bg-blue-50/50 cursor-pointer"
                        >
                          <td className="py-2 pr-2 max-w-[200px]">
                            <div className="font-mono font-bold text-[#0078D4]">{row.catalogNo}</div>
                            <div className="text-[11px] text-gray-700 truncate">
                              {row.description}
                            </div>
                          </td>
                          {row.days.map((cell) => (
                            <td key={cell.date} className="py-2 px-1 text-center">
                              <div
                                className={`mx-auto w-9 py-1 rounded-lg border text-[11px] ${getHeatCellClass(
                                  cell.pctOfPar,
                                  cell.used,
                                  cell.isAdjustment
                                )}`}
                              >
                                {cell.isAdjustment ? '+Adj' : cell.used}
                              </div>
                            </td>
                          ))}
                          <td className="py-2 pl-2 text-right font-extrabold text-gray-900">
                            {row.totalBurn}
                          </td>
                          <td className="py-2 pl-2 text-right whitespace-nowrap text-[11px] text-gray-600">
                            <strong>{row.onHand}</strong> / {row.parLevel || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-gray-200 text-gray-500 text-[10px] uppercase">
                        <th className="text-left py-2 pr-2">Item</th>
                        <th className="text-right py-2 px-2">Est. {burnHorizon} Burn</th>
                        <th className="text-right py-2 px-2">Daily Pace</th>
                        <th className="text-center py-2 px-2">Trend</th>
                        <th className="text-right py-2 pl-2">OH / Par</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {report.heatMapRows.slice(0, 30).map((row) => (
                        <tr
                          key={row.catalogNo}
                          onClick={() => onOpenProduct(row.catalogNo)}
                          className="hover:bg-blue-50/50 cursor-pointer"
                        >
                          <td className="py-2 pr-2 max-w-[220px]">
                            <div className="font-mono font-bold text-[#0078D4]">{row.catalogNo}</div>
                            <div className="text-[11px] text-gray-700 truncate">
                              {row.description}
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right font-extrabold text-gray-900">
                            {row.periodBurnEst} ea
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-gray-700">
                            {row.avgDailyBurn}/d
                          </td>
                          <td className="py-2 px-2 text-center">
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                row.trendDirection === 'up'
                                  ? 'bg-red-100 text-red-700'
                                  : row.trendDirection === 'down'
                                  ? 'bg-blue-100 text-blue-700'
                                  : 'bg-gray-100 text-gray-600'
                              }`}
                            >
                              {row.trendDirection === 'up'
                                ? 'Accelerating'
                                : row.trendDirection === 'down'
                                ? 'Slowing'
                                : 'Steady'}
                            </span>
                          </td>
                          <td className="py-2 pl-2 text-right whitespace-nowrap text-[11px] text-gray-600">
                            <strong>{row.onHand}</strong> / {row.parLevel || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {!isStaffView &&
            burnSubTab === 'backorders' &&
            (report.staleBackorders.length === 0 ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Backorder Radar: All Clear (no open orders stalled 3+ snapshots).</span>
              </div>
            ) : (
              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-amber-200 shadow-xs space-y-2.5">
                <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-600" />
                  <span>
                    Stale &ldquo;On Order&rdquo; / Backorder Radar ({report.staleBackorders.length})
                  </span>
                </h2>
                <div className="divide-y divide-gray-100">
                  {report.staleBackorders.map((b) => (
                    <button
                      key={b.supply.catalogNo}
                      type="button"
                      onClick={() => onOpenProduct(b.supply.catalogNo)}
                      className="w-full py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-amber-50/40"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-bold text-[#0078D4] mr-2">
                          {b.supply.catalogNo}
                        </span>
                        <span className="font-semibold text-gray-800">{b.supply.description}</span>
                      </div>
                      <span className="shrink-0 font-bold text-amber-800">
                        {b.supply.quantityOnOrder} on order ({b.staleOrderDays}d)
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}

          {!isStaffView &&
            burnSubTab === 'par' &&
            (report.parDriftItems.length === 0 ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Par Levels: All Clear (no significant under-par or over-par drift detected).</span>
              </div>
            ) : (
              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-3">
                <h2 className="text-sm font-bold text-gray-900">
                  Par Drift &amp; Recommended Par ({report.parDriftItems.length})
                </h2>
                <div className="divide-y divide-gray-100">
                  {report.parDriftItems.slice(0, 25).map((p) => (
                    <button
                      key={p.supply.catalogNo}
                      type="button"
                      onClick={() => onOpenProduct(p.supply.catalogNo)}
                      className="w-full py-3 text-left text-xs flex items-center justify-between gap-3 hover:bg-gray-50"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold text-[#0078D4]">
                            {p.supply.catalogNo}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              p.status === 'under_par'
                                ? 'bg-red-100 text-red-700'
                                : 'bg-blue-100 text-blue-700'
                            }`}
                          >
                            {p.status === 'under_par' ? 'Under-Par' : 'Over-Par'}
                          </span>
                        </div>
                        <p className="font-semibold text-gray-900 truncate mt-0.5">
                          {p.supply.description}
                        </p>
                        <p className="text-[11px] text-gray-500">{p.reason}</p>
                      </div>

                      <div className="shrink-0 flex items-center gap-2">
                        <div className="text-right">
                          <div className="text-[10px] uppercase font-bold text-gray-400">
                            Current → Rec. Par
                          </div>
                          <div className="font-mono font-extrabold text-sm text-gray-900">
                            {p.currentPar} <span className="text-gray-400">→</span>{' '}
                            <span className="text-[#0078D4]">{p.recommendedPar}</span>
                          </div>
                        </div>
                        <span
                          className={`px-2 py-1 rounded-lg font-mono font-extrabold text-xs ${
                            p.delta > 0
                              ? 'bg-red-100 text-red-700'
                              : 'bg-blue-100 text-blue-700'
                          }`}
                        >
                          {p.delta > 0 ? `+${p.delta}` : p.delta}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ))}
        </div>
      )}

      {!isStaffView && activeTab === 'revenue' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {(
              [
                { id: 'waste', label: `Waste (${formatCurrency(report.wasteTotals.grandTotalCost)})` },
                { id: 'cost_compare', label: 'Cost Compare' },
                { id: 'rg', label: `RG Pre-Audit (${report.rgAuditFindings.length})` },
                { id: 'instant_add', label: `Instant-Adds (${report.stockedInstantAdds.length})` },
                { id: 'ghost_lots', label: `Ghost Lots (${report.ghostLots.length})` },
                { id: 'loaners', label: `Loaners (${report.unreturnedLoaners.length})` },
              ] as { id: RevenueSubTab; label: string }[]
            ).map((sub) => (
              <button
                key={sub.id}
                type="button"
                onClick={() => setRevenueSubTab(sub.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 ${
                  revenueSubTab === sub.id
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-100'
                }`}
              >
                {sub.label}
              </button>
            ))}
          </div>

          {revenueSubTab === 'cost_compare' && (
            <CostComparisonReport onOpenProduct={onOpenProduct} />
          )}

          {revenueSubTab === 'waste' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setWasteFilter((prev) =>
                      prev === 'discarded_damaged' ? 'all' : 'discarded_damaged'
                    )
                  }
                  className={`bg-white rounded-2xl p-3.5 border text-left transition ${
                    wasteFilter === 'discarded_damaged'
                      ? 'border-red-500 ring-2 ring-red-500/30 bg-red-50/30 shadow-sm'
                      : 'border-red-200/80 shadow-xs hover:border-red-400'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase text-red-600">
                    Discarded - Damaged
                  </span>
                  <div className="text-xl font-black text-red-700 mt-0.5">
                    {formatCurrency(report.wasteTotals.damagedCost)}
                  </div>
                  <div className="text-[11px] text-gray-500">
                    {report.wasteTotals.damagedQty} units
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setWasteFilter((prev) =>
                      prev === 'opened_attempted' ? 'all' : 'opened_attempted'
                    )
                  }
                  className={`bg-white rounded-2xl p-3.5 border text-left transition ${
                    wasteFilter === 'opened_attempted'
                      ? 'border-amber-500 ring-2 ring-amber-500/30 bg-amber-50/40 shadow-sm'
                      : 'border-amber-200/80 shadow-xs hover:border-amber-400'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase text-amber-700">
                    Attempted to Use
                  </span>
                  <div className="text-xl font-black text-amber-800 mt-0.5">
                    {formatCurrency(report.wasteTotals.attemptedCost)}
                  </div>
                  <div className="text-[11px] text-gray-500">
                    {report.wasteTotals.attemptedQty} units
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setWasteFilter((prev) =>
                      prev === 'opened_not_used' ? 'all' : 'opened_not_used'
                    )
                  }
                  className={`bg-white rounded-2xl p-3.5 border text-left transition ${
                    wasteFilter === 'opened_not_used'
                      ? 'border-[#0078D4] ring-2 ring-[#0078D4]/30 bg-blue-50/40 shadow-sm'
                      : 'border-blue-200/80 shadow-xs hover:border-blue-400'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase text-[#0078D4]">
                    Opened - Not Used
                  </span>
                  <div className="text-xl font-black text-gray-900 mt-0.5">
                    {formatCurrency(report.wasteTotals.openedNotUsedCost)}
                  </div>
                  <div className="text-[11px] text-gray-500">
                    {report.wasteTotals.openedNotUsedQty} units
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setWasteFilter('all')}
                  className={`bg-white rounded-2xl p-3.5 border text-left transition ${
                    wasteFilter === 'all'
                      ? 'border-slate-700 ring-2 ring-slate-700/20 bg-slate-50 shadow-sm'
                      : 'border-gray-200/80 shadow-xs hover:border-gray-400'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase text-gray-500">
                    Total Waste
                  </span>
                  <div className="text-xl font-black text-gray-900 mt-0.5">
                    {formatCurrency(report.wasteTotals.grandTotalCost)}
                  </div>
                  <div className="text-[11px] text-gray-500">All buckets</div>
                </button>
              </div>

              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-gray-900">
                    Waste Events ({filteredWasteEvents.length})
                  </h2>
                  <span className="text-[11px] text-gray-400">Tap any event for case details</span>
                </div>
                {filteredWasteEvents.length === 0 ? (
                  <p className="text-xs text-gray-500 italic">No waste events recorded.</p>
                ) : (
                  <div className="divide-y divide-gray-100 max-h-72 overflow-y-auto text-xs">
                    {filteredWasteEvents.map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => setSelectedWasteEvent(ev)}
                        className="w-full py-2.5 text-left hover:bg-gray-50 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-[#0078D4] mr-2">
                            {ev.catalogNo}
                          </span>
                          <span className="font-semibold text-gray-900">{ev.description}</span>
                          <div className="text-[11px] text-gray-500">
                            {ev.date} • Qty: {ev.qty}
                            {ev.leadPhysician ? ` • ${ev.leadPhysician}` : ''}
                            {ev.correlatedSupplies.length > 0
                              ? ` • ${ev.correlatedSupplies.length} case item(s)`
                              : ''}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono font-extrabold text-red-700">
                          {formatCurrency(ev.estCost)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {revenueSubTab === 'rg' &&
            (report.rgAuditFindings.length === 0 ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  RG Pre-Audit (Last 45 Days): All Clear across Watchman PPPR, Dual Ablation, Dual Anchors, Transseptal without ICE, and Ablation without Patches.
                </span>
              </div>
            ) : (
              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-xs space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                    <Receipt className="w-4 h-4 text-red-600" />
                    <span className="tabular-nums">
                      Revenue Guardian Pre-Audit ({report.rgAuditFindings.length})
                    </span>
                  </h2>
                  <span className="text-[11px] font-semibold text-gray-500">
                    Last 45 days · Newest first
                  </span>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap pb-1 border-b border-gray-100">
                  {(
                    [
                      { id: 'all', label: 'All Findings', count: report.rgAuditFindings.length },
                      { id: 'pppr_mismatch', label: 'Watchman PPPR', count: rgCategoryCounts.pppr_mismatch },
                      { id: 'dual_ablation', label: 'Dual Ablation', count: rgCategoryCounts.dual_ablation },
                      { id: 'dual_anchor', label: 'Dual Anchors', count: rgCategoryCounts.dual_anchor },
                      { id: 'transseptal_no_ice', label: 'Missing ICE', count: rgCategoryCounts.transseptal_no_ice },
                      { id: 'ablation_no_patches', label: 'Missing Patches', count: rgCategoryCounts.ablation_no_patches },
                    ] as { id: 'all' | RgAuditCategory; label: string; count: number }[]
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setRgCategoryFilter(cat.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition tabular-nums ${
                        rgCategoryFilter === cat.id
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {cat.label} ({cat.count})
                    </button>
                  ))}
                </div>

                {filteredRgFindings.length === 0 ? (
                  <p className="text-xs text-gray-500 py-3">
                    No findings in this rule category over the last 45 days.
                  </p>
                ) : (
                  <div className="divide-y divide-gray-100 text-xs max-h-[420px] overflow-y-auto">
                    {filteredRgFindings.map((f) => {
                      const timeWindow = f.startTime
                        ? f.endTime && f.endTime !== f.startTime
                          ? `${formatClockTime(f.startTime)}–${formatClockTime(f.endTime)}`
                          : formatClockTime(f.startTime)
                        : null;
                      return (
                        <div
                          key={f.id}
                          className="py-3 flex items-start justify-between gap-3 flex-wrap"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`text-[10px] font-extrabold uppercase tracking-wider ${
                                  f.severity === 'high' ? 'text-red-700' : 'text-amber-700'
                                }`}
                              >
                                {f.severity === 'high' ? 'High Priority' : 'Review'}
                              </span>
                              <span className="text-gray-300">·</span>
                              <span className="font-bold text-gray-900">{f.leadPhysician}</span>
                              <span className="text-gray-300">·</span>
                              <span className="font-mono text-gray-600 tabular-nums">
                                {f.date}
                                {timeWindow ? ` · ${timeWindow}` : ''}
                              </span>
                              <span className="text-gray-300">·</span>
                              <span className="font-semibold text-slate-700">{f.badgeText}</span>
                            </div>
                            <p className="font-semibold text-gray-900">{f.title}</p>
                            <p className="text-[11px] text-gray-600 leading-relaxed">{f.detail}</p>
                            {f.involvedCatalogs.length > 0 && (
                              <div className="flex items-center gap-1.5 flex-wrap pt-0.5 text-[11px] font-mono text-[#0078D4]">
                                {f.involvedCatalogs.slice(0, 6).map((cat) => (
                                  <button
                                    key={cat}
                                    type="button"
                                    onClick={() => onOpenProduct(cat)}
                                    className="hover:underline font-bold"
                                  >
                                    {cat}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setRgInspectTarget({
                                physicianName: f.leadPhysician,
                                encounterId: f.encounterId,
                              })
                            }
                            className="shrink-0 px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-blue-50 text-[#0078D4] border border-gray-200 hover:border-blue-200 text-[11px] font-bold flex items-center gap-1 transition"
                          >
                            <span>Inspect Encounter</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}

          {revenueSubTab === 'instant_add' &&
            (report.stockedInstantAdds.length === 0 ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  Stocked Instant-Adds: All Clear (tagged trunk/rep stock automatically filtered out).
                </span>
              </div>
            ) : (
              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-xs space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    <span className="tabular-nums">
                      Stocked-Item Instant-Add Exceptions ({report.stockedInstantAdds.length})
                    </span>
                  </h2>
                  <span className="text-[11px] font-semibold text-gray-500">
                    Newest first · Tap item for details
                  </span>
                </div>
                <div className="divide-y divide-gray-100 max-h-96 overflow-y-auto">
                  {report.stockedInstantAdds.slice(0, 50).map((ev, idx) => (
                    <div
                      key={`${ev.catalogNo}-${ev.date}-${ev.time || idx}-${idx}`}
                      onClick={() => onOpenProduct(ev.catalogNo)}
                      className="py-2.5 text-left text-xs flex items-center justify-between gap-3 hover:bg-amber-50/40 cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-bold text-[#0078D4]">
                            {ev.catalogNo}
                          </span>
                          <span className="font-semibold text-gray-900">{ev.description}</span>
                        </div>
                        <div className="text-[11px] text-gray-500 mt-0.5 flex items-center gap-1.5 flex-wrap tabular-nums">
                          <span className="font-mono font-semibold text-gray-700">
                            {ev.date}
                            {ev.time ? ` · ${formatClockTime(ev.time)}` : ''}
                          </span>
                          <span className="text-gray-300">·</span>
                          <span className="font-semibold text-amber-800">
                            {ev.txType || 'Add - Instant Add'}
                          </span>
                          {ev.techName && (
                            <>
                              <span className="text-gray-300">·</span>
                              <span className="text-gray-700 font-medium">
                                Tech: {ev.techName}
                              </span>
                            </>
                          )}
                          <span className="text-gray-300">·</span>
                          <span>Par: {ev.parLevel}</span>
                          {ev.lotNo && (
                            <>
                              <span className="text-gray-300">·</span>
                              <span className="font-mono">Lot: {ev.lotNo}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-extrabold text-amber-800 tabular-nums">
                          +{ev.qty}
                        </span>
                        {canManage && (
                          <button
                            type="button"
                            onClick={(e) => handleMarkAsTrunkStock(e, ev.catalogNo)}
                            className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-800 text-slate-700 hover:text-white border border-slate-200 text-[10px] font-bold flex items-center gap-1 transition"
                          >
                            <Truck className="w-3 h-3" />
                            <span>Trunk Stock</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}

          {revenueSubTab === 'ghost_lots' &&
            (report.ghostLots.length === 0 ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Lot Sync Hygiene: All Clear (PERPROC virtual charge SKUs auto-excluded).</span>
              </div>
            ) : (
              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-2.5">
                <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                  <PackageX className="w-4 h-4 text-red-500" />
                  <span>Ghost Lots &amp; Expired-Only Lots ({report.ghostLots.length})</span>
                </h2>
                <div className="divide-y divide-gray-100 max-h-72 overflow-y-auto">
                  {report.ghostLots.slice(0, 25).map((g) => (
                    <button
                      key={g.supply.catalogNo}
                      type="button"
                      onClick={() => onOpenProduct(g.supply.catalogNo)}
                      className="w-full py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-gray-50"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-bold text-[#0078D4] mr-2">
                          {g.supply.catalogNo}
                        </span>
                        <span className="font-semibold text-gray-900">{g.supply.description}</span>
                        <p className="text-[11px] text-red-700 mt-0.5">{g.detail}</p>
                      </div>
                      <ArrowRight className="w-4 h-4 text-gray-300 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            ))}

          {revenueSubTab === 'loaners' &&
            (report.unreturnedLoaners.length === 0 ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Loaners: All Clear (no unreturned inter-dept or rep loaners).</span>
              </div>
            ) : (
              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-2.5">
                <h2 className="text-sm font-bold text-gray-900">
                  Unreturned Loaners / Inter-Dept Transfers ({report.unreturnedLoaners.length})
                </h2>
                <div className="divide-y divide-gray-100 text-xs">
                  {report.unreturnedLoaners.map((l) => (
                    <button
                      key={l.catalogNo}
                      type="button"
                      onClick={() => onOpenProduct(l.catalogNo)}
                      className="w-full py-2 text-left flex items-center justify-between gap-2 hover:bg-gray-50"
                    >
                      <div>
                        <span className="font-mono font-bold text-[#0078D4] mr-2">
                          {l.catalogNo}
                        </span>
                        <span className="font-semibold text-gray-900">{l.description}</span>
                      </div>
                      <span className="font-extrabold text-amber-800">
                        {l.netOut} out (since {l.lastDate})
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
        </div>
      )}

      {!isStaffView && activeTab === 'health' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {(
              [
                { id: 'valuation', label: `Valuation (${formatCurrency(report.totalInventoryValue)})` },
                { id: 'hygiene', label: `Hygiene & Barcodes (${report.hygieneQueue.length})` },
                { id: 'ep_hub', label: 'EP Hub Bridge' },
              ] as { id: HealthSubTab; label: string }[]
            ).map((sub) => (
              <button
                key={sub.id}
                type="button"
                onClick={() => setHealthSubTab(sub.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 ${
                  healthSubTab === sub.id
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-100'
                }`}
              >
                {sub.label}
              </button>
            ))}
          </div>

          {healthSubTab === 'valuation' && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl p-4 border border-emerald-200/80 shadow-xs">
                <span className="text-[10px] font-bold uppercase text-emerald-700 flex items-center gap-1">
                  <DollarSign className="w-3.5 h-3.5" /> Total On-Hand Valuation
                </span>
                <div className="text-2xl font-black text-gray-900 mt-1">
                  {formatCurrency(report.totalInventoryValue)}
                </div>
              </div>

              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-3">
                <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[#0078D4]" />
                  <span>Inventory Valuation by Clinical Zone</span>
                </h2>
                <div className="divide-y divide-gray-100 text-xs">
                  {report.valuationByArea.slice(0, 12).map((g) => (
                    <div key={g.name} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-gray-900">{g.name}</span>
                        <span className="text-gray-400 ml-2">
                          ({g.skuCount} SKUs • {g.totalUnits} units)
                        </span>
                      </div>
                      <span className="font-mono font-extrabold text-emerald-700">
                        {formatCurrency(g.totalValue)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {healthSubTab === 'hygiene' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setHealthFilter('all')}
                  className={`bg-white rounded-2xl p-3.5 border text-left transition ${
                    healthFilter === 'all'
                      ? 'border-[#0078D4] ring-2 ring-[#0078D4]/25 shadow-sm'
                      : 'border-gray-200/80 shadow-xs'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase text-gray-500">
                    Data Hygiene Queue
                  </span>
                  <div className="text-2xl font-black text-gray-900 mt-1">
                    {report.hygieneQueue.length}
                  </div>
                  <div className="text-[11px] text-gray-500">Missing bin, GTIN, or crowded</div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setHealthFilter((prev) =>
                      prev === 'barcode_gaps' ? 'all' : 'barcode_gaps'
                    )
                  }
                  className={`bg-white rounded-2xl p-3.5 border text-left transition ${
                    healthFilter === 'barcode_gaps'
                      ? 'border-amber-500 ring-2 ring-amber-500/30 bg-amber-50/30 shadow-sm'
                      : 'border-amber-200/80 shadow-xs'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase text-amber-700">
                    RG/Vital Barcode Gaps
                  </span>
                  <div className="text-2xl font-black text-amber-700 mt-1">
                    {report.barcodeReadinessGaps.length}
                  </div>
                  <div className="text-[11px] text-gray-500">
                    {report.failedScanCount} failed scans logged
                  </div>
                </button>
              </div>

              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-3">
                <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-slate-600" />
                  <span>
                    {healthFilter === 'barcode_gaps'
                      ? `RG / Case-Stopper Barcode Gaps (${report.barcodeReadinessGaps.length})`
                      : `Location & Data Hygiene Queue (${report.hygieneQueue.length})`}
                  </span>
                </h2>

                {healthFilter === 'barcode_gaps' ? (
                  report.barcodeReadinessGaps.length === 0 ? (
                    <p className="text-xs text-emerald-700 font-semibold">
                      All tagged Case-Stopper and RG-Critical items have GTIN and CDM codes linked.
                    </p>
                  ) : (
                    <div className="divide-y divide-gray-100 max-h-72 overflow-y-auto">
                      {report.barcodeReadinessGaps.map((s) => (
                        <button
                          key={s.catalogNo}
                          type="button"
                          onClick={() => onOpenProduct(s.catalogNo)}
                          className="w-full py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-gray-50"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-[#0078D4] mr-2">
                              {s.catalogNo}
                            </span>
                            <span className="font-semibold text-gray-900 truncate">
                              {s.description}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {!s.productId && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                                Missing GTIN
                              </span>
                            )}
                            {!s.epicCdm && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                                Missing CDM
                              </span>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  )
                ) : (
                  <div className="divide-y divide-gray-100 max-h-72 overflow-y-auto">
                    {report.hygieneQueue.slice(0, 25).map((h) => (
                      <button
                        key={h.supply.catalogNo}
                        type="button"
                        onClick={() => onOpenProduct(h.supply.catalogNo)}
                        className="w-full py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-gray-50"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-[#0078D4] mr-2">
                            {h.supply.catalogNo}
                          </span>
                          <span className="font-semibold text-gray-900 truncate">
                            {h.supply.description}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {h.missingLocation && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                              No Bin
                            </span>
                          )}
                          {h.missingGtin && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                              No GTIN
                            </span>
                          )}
                          {h.overcrowdedSpot && (
                            <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 text-[10px] font-bold">
                              4+ Spot
                            </span>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {healthSubTab === 'ep_hub' && (
            <div className="bg-blue-50/70 rounded-2xl p-4 border border-blue-200 text-xs flex items-start gap-3">
              <Link2 className="w-4 h-4 text-[#0078D4] shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="font-bold text-blue-950">
                  EP Hub Preference Card Bridge:{' '}
                  {report.epHubConnected ? 'Connected' : 'Ready for Phase 3 API'}
                </p>
                <p className="text-blue-900/80 mt-0.5">
                  {report.epHubConnected
                    ? `${report.orphanedSupplies.length} stocked SKUs have zero active physician preference card references.`
                    : 'Once your partner connects the Supabase API key, Orphaned Inventory, Ergonomic Layout, and Case-Impact Alerts will populate here automatically.'}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {!isStaffView && selectedWasteEvent && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs sm:p-4">
          <div className="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-gray-200 overflow-hidden max-h-[85vh] flex flex-col">
            <div className="bg-red-600 text-white px-5 py-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-red-100">
                  Waste Event Case Investigation
                </span>
                <h3 className="text-sm font-bold truncate mt-0.5">
                  {selectedWasteEvent.description}
                </h3>
                <p className="text-xs text-red-100 font-mono">
                  {selectedWasteEvent.catalogNo} • {selectedWasteEvent.date}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedWasteEvent(null)}
                className="p-1.5 rounded-full text-white/80 hover:text-white hover:bg-white/20"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-3 rounded-xl bg-slate-50 border border-gray-200">
                  <span className="block text-[10px] font-bold uppercase text-gray-400">
                    Case Date
                  </span>
                  <span className="font-mono font-bold text-gray-900">
                    {selectedWasteEvent.date}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-gray-200">
                  <span className="block text-[10px] font-bold uppercase text-gray-400">
                    Lead Physician
                  </span>
                  <span className="font-bold text-gray-900">
                    {selectedWasteEvent.leadPhysician || 'Unspecified'}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-red-50 border border-red-200">
                  <span className="block text-[10px] font-bold uppercase text-red-600">
                    Transaction Type
                  </span>
                  <span className="font-bold text-red-900">
                    {selectedWasteEvent.bucket === 'opened_not_used'
                      ? 'Opened - Not Used'
                      : selectedWasteEvent.bucket === 'opened_attempted'
                      ? 'Opened - Attempted to Use'
                      : 'Discarded - Damaged'}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-gray-200">
                  <span className="block text-[10px] font-bold uppercase text-gray-400">
                    Qty &amp; Est. Cost
                  </span>
                  <span className="font-extrabold text-red-700">
                    {selectedWasteEvent.qty} ea • {formatCurrency(selectedWasteEvent.estCost)}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-extrabold text-gray-800 uppercase text-[11px] tracking-wider">
                  Other Equipment Logged on Same Case / Day (
                  {selectedWasteEvent.correlatedSupplies.length})
                </div>
                {selectedWasteEvent.correlatedSupplies.length === 0 ? (
                  <p className="text-gray-500 italic">
                    No other equipment transactions found for this physician/date.
                  </p>
                ) : (
                  <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden max-h-56 overflow-y-auto">
                    {selectedWasteEvent.correlatedSupplies.map((item, i) => (
                      <div
                        key={`${item.catalogNo}-${i}`}
                        onClick={() => {
                          setSelectedWasteEvent(null);
                          onOpenProduct(item.catalogNo);
                        }}
                        className="p-2.5 hover:bg-blue-50/60 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-[#0078D4] mr-1.5">
                            {item.catalogNo}
                          </span>
                          <span className="font-semibold text-gray-900">{item.description}</span>
                        </div>
                        <span
                          className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            item.isWaste
                              ? 'bg-red-100 text-red-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {item.transactionType} ({item.qty})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => {
                    const cat = selectedWasteEvent.catalogNo;
                    setSelectedWasteEvent(null);
                    onOpenProduct(cat);
                  }}
                  className="px-4 py-2 rounded-xl bg-[#0078D4] hover:bg-[#106EBE] text-white font-bold"
                >
                  Open Product Card
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {!isStaffView && rgInspectTarget && (
        <PhysicianTransactionsModal
          physicianName={rgInspectTarget.physicianName}
          initialEncounterId={rgInspectTarget.encounterId}
          isOpen={Boolean(rgInspectTarget)}
          onClose={() => setRgInspectTarget(null)}
          onOpenProduct={(cat) => {
            setRgInspectTarget(null);
            onOpenProduct(cat);
          }}
        />
      )}
    </div>
  );
};