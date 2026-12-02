import React, { useState, useMemo } from 'react';
import {
  BarChart3,
  Flame,
  ShieldAlert,
  Activity,
  CheckCircle2,
  AlertTriangle,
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
  HelpCircle,
  X,
  Truck,
  Download,
  MapPin,
  CheckSquare,
  Square,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { computeAnalyticsReports } from '../../utils/analyticsEngine';

interface AnalyticsViewProps {
  onOpenProduct: (catalogNo: string) => void;
  onOpenAdmin: () => void;
}

type AnalyticsTab = 'huddle' | 'burn' | 'revenue' | 'health';
type GlobalFilter = 'all' | 'case_stoppers' | 'rg_critical';
type HuddleCardFilter = 'all' | 'critical' | 'unprotected' | 'spikes' | 'friday';
type BurnSubTab = 'pull' | 'heatmap' | 'backorders' | 'par';
type RevenueSubTab = 'waste' | 'rg' | 'instant_add' | 'ghost_lots' | 'loaners';
type HealthSubTab = 'valuation' | 'hygiene' | 'ep_hub';
type WasteCardFilter =
  | 'none'
  | 'discarded_damaged'
  | 'opened_attempted'
  | 'opened_not_used'
  | 'all';
type HealthCardFilter = 'all' | 'barcode_gaps';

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

interface InfoTipProps {
  id: string;
  openId: string | null;
  onToggle: (id: string) => void;
  title: string;
  text: string;
  align?: 'left' | 'right';
}

const InfoTip: React.FC<InfoTipProps> = ({
  id,
  openId,
  onToggle,
  title,
  text,
  align = 'left',
}) => {
  const isOpen = openId === id;

  return (
    <span
      className="relative inline-flex items-center"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggle(id);
        }}
        aria-label={`About ${title}`}
        title={title}
        className={`p-0.5 rounded-full transition ${
          isOpen
            ? 'text-[#0078D4] bg-blue-100'
            : 'text-gray-400 hover:text-[#0078D4] hover:bg-blue-50'
        }`}
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>

      {isOpen && (
        <div
          className={`absolute top-full mt-2 z-50 w-64 sm:w-72 p-3 rounded-xl bg-slate-900 text-white shadow-xl border border-slate-700 text-left text-[11px] leading-relaxed font-normal normal-case tracking-normal ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-start justify-between gap-2 mb-1">
            <span className="font-bold text-white text-xs">{title}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggle(id);
              }}
              className="text-slate-400 hover:text-white p-0.5"
              aria-label="Close help"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-slate-200">{text}</p>
        </div>
      )}
    </span>
  );
};

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  onOpenProduct,
  onOpenAdmin,
}) => {
  const { supplies, locations, analyticsState, activeRole, updateSupply } = useInventory();
  const [activeTab, setActiveTab] = useState<AnalyticsTab>('huddle');
  const [globalFilter, setGlobalFilter] = useState<GlobalFilter>('all');

  // Sub-tab states for all 4 report buckets (#13)
  const [huddleFilter, setHuddleFilter] = useState<HuddleCardFilter>('all');
  const [burnSubTab, setBurnSubTab] = useState<BurnSubTab>('pull');
  const [revenueSubTab, setRevenueSubTab] = useState<RevenueSubTab>('waste');
  const [healthSubTab, setHealthSubTab] = useState<HealthSubTab>('valuation');

  const [wasteFilter, setWasteFilter] = useState<WasteCardFilter>('all');
  const [healthFilter, setHealthFilter] = useState<HealthCardFilter>('all');
  const [openTipId, setOpenTipId] = useState<string | null>(null);

  const [pullHorizonDays, setPullHorizonDays] = useState<30 | 60 | 90>(60);
  const [pulledLotIds, setPulledLotIds] = useState<Record<string, boolean>>({});

  const toggleTip = (id: string) => {
    setOpenTipId((prev) => (prev === id ? null : id));
  };

  const canManage =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';
  const isAdmin = activeRole === 'Administrator';

  const report = useMemo(
    () =>
      computeAnalyticsReports(
        supplies,
        locations,
        analyticsState,
        globalFilter,
        pullHorizonDays
      ),
    [supplies, locations, analyticsState, globalFilter, pullHorizonDays]
  );

  const hasAnyUploads =
    analyticsState.snapshots.length > 0 ||
    analyticsState.transactionRollups.length > 0 ||
    Object.keys(analyticsState.lotSummaries).length > 0;

  const unprotectedItems = useMemo(
    () => report.dosDangerZone.filter((d) => d.bucket === 'unprotected'),
    [report.dosDangerZone]
  );

  const displayedHuddleDosList = useMemo(() => {
    if (huddleFilter === 'critical') return report.morningHuddleCritical;
    if (huddleFilter === 'unprotected') return unprotectedItems;
    return report.dosDangerZone;
  }, [huddleFilter, report.morningHuddleCritical, unprotectedItems, report.dosDangerZone]);

  const filteredWasteEvents = useMemo(() => {
    if (wasteFilter === 'none') return [];
    if (wasteFilter === 'all') return report.wasteEvents;
    return report.wasteEvents.filter((ev) => ev.bucket === wasteFilter);
  }, [wasteFilter, report.wasteEvents]);

  const handleTabChange = (nextTab: AnalyticsTab) => {
    setActiveTab(nextTab);
    setOpenTipId(null);
  };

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

  return (
    <div
      className="max-w-4xl mx-auto px-4 py-5 space-y-5"
      onClick={() => {
        if (openTipId) setOpenTipId(null);
      }}
    >
      {/* Header + Global Quick Filter */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-3.5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[#0078D4]" />
              Clinical Inventory Analytics
            </h1>
            <p className="text-xs text-gray-500">
              Select a bucket and sub-report pill below to jump directly to the data you need
            </p>
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#0078D4] border border-blue-200 text-xs font-bold transition"
            >
              + Upload QSight Files
            </button>
          )}
        </div>

        {/* Global Filter Pills */}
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

        {/* 4 Clinical Cadence Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
          {[
            {
              id: 'huddle' as AnalyticsTab,
              label: '1. Huddle',
              icon: ShieldAlert,
              badge: report.morningHuddleCritical.length,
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
                report.rgBundleMismatches.length +
                report.ghostLots.length,
              badgeTone:
                report.stockedInstantAdds.length + report.rgBundleMismatches.length > 0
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
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabChange(tab.id)}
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
            <p className="font-extrabold">Upload QSight Exports to Unlock Predictive Burn &amp; Audits</p>
            <p className="text-amber-800 mt-0.5">
              Drop your Main Inventory, Lot/Expiration, Transaction Detail, or Usage Pacing CSVs into the Smart Dropzone in Administration.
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

      {/* =====================================================================
          TAB 1: MORNING HUDDLE
      ===================================================================== */}
      {activeTab === 'huddle' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div
              role="button"
              tabIndex={0}
              onClick={() =>
                setHuddleFilter((prev) => (prev === 'critical' ? 'all' : 'critical'))
              }
              className={`bg-white rounded-2xl p-3.5 border text-left cursor-pointer transition select-none ${
                huddleFilter === 'critical'
                  ? 'border-red-500 ring-2 ring-red-500/30 shadow-sm bg-red-50/30'
                  : 'border-red-200/80 shadow-xs hover:border-red-400'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-bold uppercase text-red-600">
                  Huddle Critical
                </span>
                <InfoTip
                  id="tip-huddle-critical"
                  openId={openTipId}
                  onToggle={toggleTip}
                  title="Huddle Critical"
                  text="Highest-priority red alerts: Case-Stoppers, <=2d runway, or 0 on hand (excludes Trunk Stock)."
                />
              </div>
              <div className="text-2xl font-black text-red-700 mt-0.5">
                {report.morningHuddleCritical.length}
              </div>
              <div className="text-[11px] text-gray-500">Case-stoppers / &le;2d</div>
            </div>

            <div
              role="button"
              tabIndex={0}
              onClick={() =>
                setHuddleFilter((prev) => (prev === 'unprotected' ? 'all' : 'unprotected'))
              }
              className={`bg-white rounded-2xl p-3.5 border text-left cursor-pointer transition select-none ${
                huddleFilter === 'unprotected'
                  ? 'border-amber-500 ring-2 ring-amber-500/30 shadow-sm bg-amber-50/40'
                  : 'border-amber-200/80 shadow-xs hover:border-amber-400'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-bold uppercase text-amber-700">
                  Unprotected
                </span>
                <InfoTip
                  id="tip-unprotected"
                  openId={openTipId}
                  onToggle={toggleTip}
                  title="Unprotected Stockouts"
                  text="Low-runway items with Qty on Order = 0 (excludes Trunk Stock)."
                />
              </div>
              <div className="text-2xl font-black text-amber-800 mt-0.5">
                {unprotectedItems.length}
              </div>
              <div className="text-[11px] text-gray-500">Low DOS &amp; On Order = 0</div>
            </div>

            <div
              role="button"
              tabIndex={0}
              onClick={() =>
                setHuddleFilter((prev) => (prev === 'spikes' ? 'all' : 'spikes'))
              }
              className={`bg-white rounded-2xl p-3.5 border text-left cursor-pointer transition select-none ${
                huddleFilter === 'spikes'
                  ? 'border-purple-500 ring-2 ring-purple-500/30 shadow-sm bg-purple-50/40'
                  : 'border-purple-200/80 shadow-xs hover:border-purple-400'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-bold uppercase text-purple-700">
                  Velocity Spikes
                </span>
                <InfoTip
                  id="tip-spikes"
                  openId={openTipId}
                  onToggle={toggleTip}
                  title="Velocity Spikes"
                  align="right"
                  text="Catches sudden case surges (1.75x+ normal burn) before the shelf looks low."
                />
              </div>
              <div className="text-2xl font-black text-purple-800 mt-0.5">
                {report.velocitySpikes.length}
              </div>
              <div className="text-[11px] text-gray-500">&ge;1.75x normal burn</div>
            </div>

            <div
              role="button"
              tabIndex={0}
              onClick={() =>
                setHuddleFilter((prev) => (prev === 'friday' ? 'all' : 'friday'))
              }
              className={`bg-white rounded-2xl p-3.5 border text-left cursor-pointer transition select-none ${
                huddleFilter === 'friday'
                  ? 'border-[#0078D4] ring-2 ring-[#0078D4]/30 shadow-sm bg-blue-50/40'
                  : 'border-blue-200/80 shadow-xs hover:border-blue-400'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-bold uppercase text-[#0078D4]">
                  Friday Cliff
                </span>
                <InfoTip
                  id="tip-friday"
                  openId={openTipId}
                  onToggle={toggleTip}
                  title="Friday Cliff"
                  align="right"
                  text="High-moving items whose On Hand cannot survive 2x their average daily burn."
                />
              </div>
              <div className="text-2xl font-black text-gray-900 mt-0.5">
                {report.fridayCliffItems.length}
              </div>
              <div className="text-[11px] text-gray-500">Under 2x daily burn</div>
            </div>
          </div>

          {huddleFilter !== 'all' && (
            <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs">
              <span>
                Filtered by:{' '}
                <strong className="uppercase">
                  {huddleFilter === 'critical'
                    ? 'Huddle Critical'
                    : huddleFilter === 'unprotected'
                    ? 'Unprotected (0 On Order)'
                    : huddleFilter === 'spikes'
                    ? 'Velocity Spikes'
                    : 'Friday Cliff'}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => setHuddleFilter('all')}
                className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 font-bold text-[11px]"
              >
                Show All
              </button>
            </div>
          )}

          {(huddleFilter === 'all' ||
            huddleFilter === 'critical' ||
            huddleFilter === 'unprotected') && (
            <>
              {displayedHuddleDosList.length === 0 ? (
                <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>All Clear — No items match this risk filter right now.</span>
                </div>
              ) : (
                <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-3">
                  <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-red-600" />
                    <span>
                      {huddleFilter === 'critical'
                        ? 'Huddle Critical Items'
                        : huddleFilter === 'unprotected'
                        ? 'Unprotected Stockouts (0 On Order)'
                        : 'Days-of-Supply (DOS) Danger Zone'}{' '}
                      ({displayedHuddleDosList.length})
                    </span>
                  </h2>
                  <div className="divide-y divide-gray-100">
                    {displayedHuddleDosList.slice(0, 25).map((item) => (
                      <div
                        key={item.supply.catalogNo}
                        onClick={() => onOpenProduct(item.supply.catalogNo)}
                        className="py-3 text-left hover:bg-blue-50/50 transition flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-xs font-bold text-[#0078D4]">
                              {item.supply.catalogNo}
                            </span>
                            {item.isCaseStopper && (
                              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-red-100 text-red-800">
                                CASE-STOPPER
                              </span>
                            )}
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                item.bucket === 'unprotected'
                                  ? 'bg-red-50 text-red-700 border border-red-200'
                                  : item.bucket === 'waiting_vendor'
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                  : 'bg-blue-50 text-[#0078D4]'
                              }`}
                            >
                              {item.bucket === 'unprotected'
                                ? 'Unprotected (0 On Order)'
                                : item.bucket === 'waiting_vendor'
                                ? `Waiting on Vendor (${item.staleOrderDays}d)`
                                : `On Order: ${item.supply.quantityOnOrder}`}
                            </span>
                          </div>
                          <p className="text-xs font-bold text-gray-900 truncate mt-1">
                            {item.supply.description}
                          </p>
                          <p className="text-[11px] text-gray-500 mt-0.5">
                            On Hand: <strong>{item.supply.quantityOnHand}</strong> • Burn:{' '}
                            <strong>{item.avgDailyBurn}/day</strong>
                          </p>
                        </div>
                        <div className="text-right shrink-0 flex items-center gap-2">
                          {canManage && (
                            <button
                              type="button"
                              onClick={(e) => handleMarkAsTrunkStock(e, item.supply.catalogNo)}
                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-800 text-slate-700 hover:text-white border border-slate-200 text-[10px] font-bold flex items-center gap-1 transition"
                            >
                              <Truck className="w-3 h-3" />
                              <span className="hidden sm:inline">Trunk Stock</span>
                            </button>
                          )}
                          <div>
                            <div className="text-sm font-black text-red-700">
                              {item.effectiveDos < 99 ? `${item.effectiveDos}d` : 'Low'}
                            </div>
                            <div className="text-[10px] text-gray-400">Runway</div>
                          </div>
                          <ArrowRight className="w-4 h-4 text-gray-300" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {(huddleFilter === 'all' || huddleFilter === 'spikes') &&
            (report.velocitySpikes.length > 0 ? (
              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-purple-200/80 shadow-xs space-y-3">
                <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-purple-600" />
                  <span>
                    Velocity Spikes — Silent Drain Detector ({report.velocitySpikes.length})
                  </span>
                </h2>
                <div className="divide-y divide-gray-100">
                  {report.velocitySpikes.slice(0, 15).map((sp) => (
                    <button
                      key={sp.supply.catalogNo}
                      type="button"
                      onClick={() => onOpenProduct(sp.supply.catalogNo)}
                      className="w-full py-2.5 text-left hover:bg-purple-50/40 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-bold text-[#0078D4] mr-2">
                          {sp.supply.catalogNo}
                        </span>
                        <span className="font-semibold text-gray-900">
                          {sp.supply.description}
                        </span>
                      </div>
                      <span className="shrink-0 px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 font-extrabold text-[11px]">
                        {sp.spikeRatio}x ({sp.recentDailyBurn}/d vs {sp.baselineDailyBurn}/d)
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : huddleFilter === 'spikes' ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>All Clear — No sudden burn velocity spikes detected.</span>
              </div>
            ) : null)}

          {(huddleFilter === 'all' || huddleFilter === 'friday') &&
            (report.fridayCliffItems.length > 0 ? (
              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-2.5">
                <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#0078D4]" />
                  <span>
                    Friday Cliff — Weekend / Monday Readiness ({report.fridayCliffItems.length})
                  </span>
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {report.fridayCliffItems.slice(0, 12).map((item) => (
                    <button
                      key={item.supply.catalogNo}
                      type="button"
                      onClick={() => onOpenProduct(item.supply.catalogNo)}
                      className="p-2.5 rounded-xl bg-gray-50 hover:bg-blue-50 border border-gray-200/80 text-left text-xs flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-[#0078D4]">
                          {item.supply.catalogNo}
                        </div>
                        <div className="text-gray-800 truncate">
                          {item.supply.description}
                        </div>
                      </div>
                      <span className="shrink-0 font-extrabold text-amber-800">
                        {item.supply.quantityOnHand} ea
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : huddleFilter === 'friday' ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>All Clear — All high-moving items have 2+ days of stock on hand.</span>
              </div>
            ) : null)}
        </div>
      )}

      {/* =====================================================================
          TAB 2: BURN & EXPIRATION (Separated via Sub-Tabs #13)
      ===================================================================== */}
      {activeTab === 'burn' && (
        <div className="space-y-4">
          {/* Sub-Tab Pill Switcher */}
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

          {burnSubTab === 'pull' && (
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

          {burnSubTab === 'heatmap' && (
            <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                    <Flame className="w-4 h-4 text-orange-500" />
                    <span>3–5 Day Consumption Heat Map</span>
                  </h2>
                  <p className="text-xs text-gray-500">
                    Color intensity scales by <strong>% of Par burned</strong> per day.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 text-[10px] font-bold">
                  <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-500">0</span>
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900">1–29%</span>
                  <span className="px-2 py-0.5 rounded bg-orange-400 text-white">30–59%</span>
                  <span className="px-2 py-0.5 rounded bg-red-500 text-white">60%+ Par</span>
                </div>
              </div>

              {report.heatMapRows.length === 0 ? (
                <p className="text-xs text-gray-500 italic">
                  Upload a Transaction Detail CSV or 2+ daily Main Inventory snapshots to populate the heat map.
                </p>
              ) : (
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
              )}
            </div>
          )}

          {burnSubTab === 'backorders' && (
            report.staleBackorders.length === 0 ? (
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
            )
          )}

          {burnSubTab === 'par' && (
            report.parDriftItems.length === 0 ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Par Levels: All Clear (no significant under-par or over-par drift detected).</span>
              </div>
            ) : (
              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-3">
                <h2 className="text-sm font-bold text-gray-900">
                  Par Level Drift &amp; Auto-Par Recommender ({report.parDriftItems.length})
                </h2>
                <div className="divide-y divide-gray-100">
                  {report.parDriftItems.slice(0, 20).map((p) => (
                    <button
                      key={p.supply.catalogNo}
                      type="button"
                      onClick={() => onOpenProduct(p.supply.catalogNo)}
                      className="w-full py-2.5 text-left text-xs flex items-center justify-between gap-3 hover:bg-gray-50"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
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
                            {p.status === 'under_par' ? 'Under-Parred' : 'Over-Parred'}
                          </span>
                        </div>
                        <p className="font-semibold text-gray-900 truncate mt-0.5">
                          {p.supply.description}
                        </p>
                        <p className="text-[11px] text-gray-500">{p.reason}</p>
                      </div>
                      <div className="shrink-0 text-right font-mono font-bold">
                        {p.currentPar} &rarr;{' '}
                        <span className="text-[#0078D4]">{p.recommendedPar}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 3: REVENUE & WASTE (Separated via Sub-Tabs #13)
      ===================================================================== */}
      {activeTab === 'revenue' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {(
              [
                { id: 'waste', label: `Waste (${formatCurrency(report.wasteTotals.grandTotalCost)})` },
                { id: 'rg', label: `RG Pre-Audit (${report.rgBundleMismatches.length})` },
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

          {revenueSubTab === 'waste' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    setWasteFilter((prev) =>
                      prev === 'discarded_damaged' ? 'all' : 'discarded_damaged'
                    )
                  }
                  className={`bg-white rounded-2xl p-3.5 border text-left cursor-pointer transition select-none ${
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
                </div>

                <div
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    setWasteFilter((prev) =>
                      prev === 'opened_attempted' ? 'all' : 'opened_attempted'
                    )
                  }
                  className={`bg-white rounded-2xl p-3.5 border text-left cursor-pointer transition select-none ${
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
                </div>

                <div
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    setWasteFilter((prev) =>
                      prev === 'opened_not_used' ? 'all' : 'opened_not_used'
                    )
                  }
                  className={`bg-white rounded-2xl p-3.5 border text-left cursor-pointer transition select-none ${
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
                </div>

                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setWasteFilter('all')}
                  className={`bg-white rounded-2xl p-3.5 border text-left cursor-pointer transition select-none ${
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
                </div>
              </div>

              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-2.5">
                <h2 className="text-sm font-bold text-gray-900">
                  Waste Events ({filteredWasteEvents.length})
                </h2>
                {filteredWasteEvents.length === 0 ? (
                  <p className="text-xs text-gray-500 italic">No waste events recorded.</p>
                ) : (
                  <div className="divide-y divide-gray-100 max-h-72 overflow-y-auto text-xs">
                    {filteredWasteEvents.map((ev, idx) => (
                      <button
                        key={`${ev.catalogNo}-${ev.date}-${idx}`}
                        type="button"
                        onClick={() => onOpenProduct(ev.catalogNo)}
                        className="w-full py-2 text-left hover:bg-gray-50 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-[#0078D4] mr-2">
                            {ev.catalogNo}
                          </span>
                          <span className="font-semibold text-gray-900">{ev.description}</span>
                          <div className="text-[11px] text-gray-500">
                            {ev.date} • Qty: {ev.qty}
                            {ev.leadPhysician ? ` • ${ev.leadPhysician}` : ''}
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

          {revenueSubTab === 'rg' && (
            report.rgBundleMismatches.length === 0 ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>
                  RG Pre-Audit: All Watchman device scans match PPPR per-procedure bundle charges.
                </span>
              </div>
            ) : (
              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-red-200 shadow-xs space-y-2.5">
                <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-red-600" />
                  <span>
                    Revenue Guardian Pre-Audit — Bundle Mismatches ({report.rgBundleMismatches.length})
                  </span>
                </h2>
                <div className="divide-y divide-gray-100 text-xs">
                  {report.rgBundleMismatches.map((m, idx) => (
                    <div
                      key={idx}
                      className="py-2.5 flex items-center justify-between gap-2 flex-wrap"
                    >
                      <div>
                        <span className="font-bold text-gray-900">{m.leadPhysician}</span>
                        <span className="text-gray-400 mx-1.5">•</span>
                        <span className="font-mono text-gray-600">{m.date}</span>
                        <p className="text-red-700 font-semibold mt-0.5">{m.note}</p>
                      </div>
                      <span className="px-2.5 py-1 rounded-full bg-red-50 text-red-700 font-bold text-[11px]">
                        Device: {m.deviceCount} | PPPR: {m.bundleCount}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )
          )}

          {revenueSubTab === 'instant_add' && (
            report.stockedInstantAdds.length === 0 ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>
                  Stocked Instant-Adds: All Clear (tagged trunk/rep stock automatically filtered out).
                </span>
              </div>
            ) : (
              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-amber-200 shadow-xs space-y-2.5">
                <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <span>
                    Stocked-Item Instant-Add Exceptions ({report.stockedInstantAdds.length})
                  </span>
                </h2>
                <div className="divide-y divide-gray-100 max-h-72 overflow-y-auto">
                  {report.stockedInstantAdds.slice(0, 25).map((ev, idx) => (
                    <div
                      key={`${ev.catalogNo}-${ev.date}-${idx}`}
                      onClick={() => onOpenProduct(ev.catalogNo)}
                      className="py-2.5 text-left text-xs flex items-center justify-between gap-2 hover:bg-amber-50/40 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-bold text-[#0078D4] mr-2">
                          {ev.catalogNo}
                        </span>
                        <span className="font-semibold text-gray-900">{ev.description}</span>
                        <div className="text-[11px] text-gray-500">
                          {ev.date} • Par: {ev.parLevel}
                          {ev.lotNo ? ` • Lot: ${ev.lotNo}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-extrabold text-amber-800">+{ev.qty}</span>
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
            )
          )}

          {revenueSubTab === 'ghost_lots' && (
            report.ghostLots.length === 0 ? (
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
            )
          )}

          {revenueSubTab === 'loaners' && (
            report.unreturnedLoaners.length === 0 ? (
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
            )
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 4: LAB HEALTH (Separated via Sub-Tabs #13)
      ===================================================================== */}
      {activeTab === 'health' && (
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
    </div>
  );
};