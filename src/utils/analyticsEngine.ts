import {
  Supply,
  SupplyLocation,
  AnalyticsState,
  TransactionWasteEvent,
  SubstituteLink,
} from '../types/inventory';
import { getStockStatus } from './inventoryLogic';
import { formatDynamicAddress } from './locationFormatter';
import { getSuppressedBackupCatalogSet } from './substituteHelpers';
import { isVirtualBundleCatalog } from './qsightAnalyticsParsers';
import {
  buildAllPhysicianEncounters,
  classifySingleUseAnchor,
  formatClockTime,
  getAnchorClassLabel,
  isMappingOrReturnPatch,
  isTransseptalItem,
  isUsedPatientProcedure,
} from './physicianEncounterEngine';

export type BurnHorizon = '5d' | '30d' | '60d' | '90d';

export interface HeatMapDayCell {
  date: string;
  used: number;
  pctOfPar: number;
  isAdjustment: boolean;
}

export interface HeatMapItemRow {
  catalogNo: string;
  description: string;
  department?: string;
  onHand: number;
  parLevel: number;
  avgDailyBurn: number;
  totalBurn: number;
  periodBurnEst: number;
  trendDirection: 'up' | 'down' | 'flat';
  days: HeatMapDayCell[];
}

export interface WatchlistItem {
  supply: Supply;
  totalUsage: number;
  avgDailyBurn: number;
  daysOfSupply?: number;
  periodSpend?: number;
  impactScore?: number;
  isUnprotected: boolean;
  reason: string;
}

export interface HuddleCriticalItem {
  supply: Supply;
  unitCost: number;
  totalUsage: number;
  avgDailyBurn: number;
  daysOfSupply?: number;
  coUsedWith: string[];
  linkedPhysicians: string[];
  belowParRatio?: number;
}

export interface PhysicianForecastSupply {
  catalogNo: string;
  description: string;
  shortName: string;
  onHand: number;
  parLevel: number;
  unitCost: number;
  avgQtyPerSession: number;
  isLow: boolean;
}

export interface PhysicianForecastEntry {
  name: string;
  historicalDaysCount: number;
  topSupplies: PhysicianForecastSupply[];
}

export interface DayPhysicianForecast {
  dayName: string;
  physicians: PhysicianForecastEntry[];
}

export interface ParDriftItem {
  supply: Supply;
  currentPar: number;
  recommendedPar: number;
  delta: number;
  status: 'under_par' | 'over_par';
  reason: string;
}

export interface StaleBackorderItem {
  supply: Supply;
  staleOrderDays: number;
  lastSnapshotDate: string;
}

export interface EnrichedWasteEvent extends TransactionWasteEvent {
  id: string;
  correlatedSupplies: {
    catalogNo: string;
    description: string;
    transactionType: string;
    qty: number;
    isWaste: boolean;
  }[];
}

export interface RgBundleMismatch {
  date: string;
  leadPhysician: string;
  deviceCount: number;
  bundleCount: number;
  note: string;
}

export type RgAuditCategory =
  | 'pppr_mismatch'
  | 'dual_ablation'
  | 'dual_anchor'
  | 'transseptal_no_ice'
  | 'ablation_no_patches';

export interface RgAuditFinding {
  id: string;
  category: RgAuditCategory;
  severity: 'high' | 'warning';
  date: string;
  startTime?: string;
  endTime?: string;
  startMs?: number;
  leadPhysician: string;
  encounterId?: string;
  title: string;
  detail: string;
  badgeText: string;
  involvedCatalogs: string[];
  isDayFallback?: boolean;
}

export interface GhostLotItem {
  supply: Supply;
  kind: 'expired_only' | 'missing_lot_data' | 'qty_mismatch';
  detail: string;
}

export interface LoanerSummaryItem {
  catalogNo: string;
  description: string;
  netOut: number;
  lastDate: string;
}

export interface HygieneQueueItem {
  supply: Supply;
  missingLocation: boolean;
  missingGtin: boolean;
  overcrowdedSpot: boolean;
}

export interface ExpiringPullItem {
  id: string;
  catalogNo: string;
  description: string;
  lotNo: string;
  expirationDate: string;
  daysUntilExp: number;
  isExpired: boolean;
  qty: number;
  unitCost: number;
  estValue: number;
  area: string;
  asset: string;
  fullAddress: string;
}

export interface ExpiringPullGroup {
  groupKey: string;
  area: string;
  asset: string;
  totalUnits: number;
  totalValue: number;
  items: ExpiringPullItem[];
}

export interface ValuationGroup {
  name: string;
  skuCount: number;
  totalUnits: number;
  totalValue: number;
}

export interface AnalyticsReportBundle {
  totalInventoryValue: number;
  lowStockCount: number;
  caseStopperLowCount: number;
  rgCriticalLowCount: number;
  unlocatedActiveCount: number;
  expiring60dUnits: number;
  expiring60dValue: number;
  wasteTotals: {
    damagedCost: number;
    damagedQty: number;
    attemptedCost: number;
    attemptedQty: number;
    openedNotUsedCost: number;
    openedNotUsedQty: number;
    grandTotalCost: number;
  };
  heatMapDates: string[];
  heatMapRows: HeatMapItemRow[];
  highUsageWatch: WatchlistItem[];
  lowUsageWatch: WatchlistItem[];
  highLowWatchlist: WatchlistItem[];
  morningHuddleCritical: HuddleCriticalItem[];
  huddleExpiring30dPulls: ExpiringPullItem[];
  todayPhysicianForecast: DayPhysicianForecast | null;
  upcomingPhysicianForecasts: DayPhysicianForecast[];
  expiringPullGroups: ExpiringPullGroup[];
  expiringPullTotalUnits: number;
  expiringPullTotalValue: number;
  parDriftItems: ParDriftItem[];
  staleBackorders: StaleBackorderItem[];
  wasteEvents: EnrichedWasteEvent[];
  rgBundleMismatches: RgBundleMismatch[];
  rgAuditFindings: RgAuditFinding[];
  stockedInstantAdds: AnalyticsState['transactionRollups'][number]['stockedInstantAdds'];
  ghostLots: GhostLotItem[];
  unreturnedLoaners: LoanerSummaryItem[];
  hygieneQueue: HygieneQueueItem[];
  barcodeReadinessGaps: Supply[];
  failedScanCount: number;
  valuationByArea: ValuationGroup[];
  valuationByDept: ValuationGroup[];
  epHubConnected: boolean;
  orphanedSupplies: Supply[];
}

function getSupplyUnitCost(
  s: Supply,
  analytics: AnalyticsState
): number {
  const key = s.catalogNo.trim().toUpperCase();
  return (
    s.unitCost ??
    analytics.lotSummaries[key]?.unitPrice ??
    analytics.usagePacing?.[key]?.unitPrice ??
    0
  );
}

function isUnder50PctPar(s: Supply): boolean {
  if (s.nonBillable || s.isTrunkStock || s.hasNoLocation) return false;
  const par = s.parLevel ?? 0;
  if (par <= 0) return false;
  return (s.quantityOnHand || 0) <= par * 0.5;
}

/**
 * Excludes virtual per-procedure SKUs, No-Location items (Cath Lab / IR borrowed,
 * research, trial, virtual billing), trunk stock, and non-billable items from
 * physical EP restock alert queues (Watchlist, Morning Huddle, Par Drift).
 */
function isExcludedFromPhysicalRestockAlerts(s: Supply): boolean {
  return Boolean(
    s.nonBillable ||
      s.isTrunkStock ||
      s.hasNoLocation ||
      isVirtualBundleCatalog(s.catalogNo, s.description)
  );
}

export function toShortSupplyName(description: string, fallbackCatalogNo: string): string {
  const clean = (description || '').replace(/\s+/g, ' ').trim();
  if (!clean) return fallbackCatalogNo;
  const primaryClause = clean.split(/\s*[-–—|]\s*|\s*\(formerly/i)[0].trim() || clean;
  if (primaryClause.length <= 32) return primaryClause;
  const cut = primaryClause.slice(0, 31);
  const lastSpace = cut.lastIndexOf(' ');
  return `${lastSpace > 14 ? cut.slice(0, lastSpace) : cut}…`;
}

export function computeAnalyticsReports(
  supplies: Supply[],
  locations: SupplyLocation[],
  analytics: AnalyticsState,
  globalFilter: 'all' | 'case_stoppers' | 'rg_critical' = 'all',
  pullHorizonDays: 30 | 60 | 90 = 60,
  burnHorizon: BurnHorizon = '5d',
  substituteLinks: SubstituteLink[] = []
): AnalyticsReportBundle {
  const suppressedBackups = getSuppressedBackupCatalogSet(supplies, substituteLinks);
  const activeSupplies = supplies.filter((s) => !s.isArchived);
  const supplyByCat = new Map<string, Supply>();
  activeSupplies.forEach((s) => supplyByCat.set(s.catalogNo.trim().toUpperCase(), s));

  const locsByCat = new Map<string, SupplyLocation[]>();
  const spotCounts = new Map<string, number>();
  locations.forEach((loc) => {
    if (!loc.active) return;
    const key = loc.catalogNo.trim().toUpperCase();
    const list = locsByCat.get(key) || [];
    list.push(loc);
    locsByCat.set(key, list);

    const spotKey = `${loc.area.toLowerCase()}|${loc.asset.toLowerCase()}|${(
      loc.section || ''
    ).toLowerCase()}|${(loc.storageType || '').toLowerCase()}|${(
      loc.storageNumber || ''
    ).toLowerCase()}|${(loc.position || '').toLowerCase()}`;
    spotCounts.set(spotKey, (spotCounts.get(spotKey) || 0) + 1);
  });

  const matchesGlobal = (s: Supply): boolean => {
    if (globalFilter === 'case_stoppers') return s.criticalityTier === 'vital';
    if (globalFilter === 'rg_critical') return Boolean(s.rgCritical);
    return true;
  };

  const filteredSupplies = activeSupplies.filter(matchesGlobal);

  let totalInventoryValue = 0;
  let lowStockCount = 0;
  let caseStopperLowCount = 0;
  let rgCriticalLowCount = 0;
  let unlocatedActiveCount = 0;

  for (const s of filteredSupplies) {
    const unitPrice = getSupplyUnitCost(s, analytics);
    totalInventoryValue += (s.quantityOnHand || 0) * unitPrice;

    if (!s.isTrunkStock) {
      const st = getStockStatus(s.quantityOnHand, s.parLevel);
      const isLow = st.status === 'low' || st.status === 'critical';
      if (isLow) {
        lowStockCount++;
        if (s.criticalityTier === 'vital') caseStopperLowCount++;
        if (s.rgCritical) rgCriticalLowCount++;
      }
    }

    const hasLoc = (locsByCat.get(s.catalogNo.trim().toUpperCase()) || []).length > 0;
    if (!hasLoc && !s.isTrunkStock && !s.hasNoLocation) {
      unlocatedActiveCount++;
    }
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const in30Days = new Date(today);
  in30Days.setDate(in30Days.getDate() + 30);
  const inHorizonDays = new Date(today);
  inHorizonDays.setDate(inHorizonDays.getDate() + pullHorizonDays);

  let expiring60dUnits = 0;
  let expiring60dValue = 0;
  const ghostLots: GhostLotItem[] = [];
  const huddleExpiring30dPulls: ExpiringPullItem[] = [];
  const pullItemsAll: ExpiringPullItem[] = [];

  Object.entries(analytics.lotSummaries || {}).forEach(([catKey, lot]) => {
    const supply = supplyByCat.get(catKey);
    if (!supply || !matchesGlobal(supply)) return;

    const unitPrice = supply.unitCost ?? lot.unitPrice ?? 0;
    expiring60dUnits += lot.expiringWithin60DaysQty || 0;
    expiring60dValue += (lot.expiringWithin60DaysQty || 0) * unitPrice;

    const itemLocs = locsByCat.get(catKey) || [];
    const primaryLoc = itemLocs[0];
    const area = primaryLoc?.area || 'Unassigned Zone';
    const asset = primaryLoc?.asset || 'Unassigned Cart/Cabinet';
    const fullAddress = primaryLoc
      ? formatDynamicAddress(primaryLoc)
      : supply.isTrunkStock
      ? 'Trunk Stock'
      : 'Unmapped Location';

    for (let idx = 0; idx < (lot.lots || []).length; idx++) {
      const l = lot.lots[idx];
      if (!l.expirationDate || l.qty <= 0) continue;
      const expDate = new Date(`${l.expirationDate}T00:00:00`);
      const diffMs = expDate.getTime() - today.getTime();
      const daysUntilExp = Math.round(diffMs / (1000 * 60 * 60 * 24));
      const isExpired = expDate < today;

      const pullEntry: ExpiringPullItem = {
        id: `${catKey}-${l.lotNo}-${l.expirationDate}-${idx}`,
        catalogNo: supply.catalogNo,
        description: supply.description,
        lotNo: l.lotNo,
        expirationDate: l.expirationDate,
        daysUntilExp,
        isExpired,
        qty: l.qty,
        unitCost: unitPrice,
        estValue: Number((l.qty * unitPrice).toFixed(2)),
        area,
        asset,
        fullAddress,
      };

      if (expDate <= in30Days) {
        huddleExpiring30dPulls.push(pullEntry);
      }
      if (expDate <= inHorizonDays) {
        pullItemsAll.push(pullEntry);
      }
    }

    if (!lot.isVirtualBundleSku) {
      if (lot.expiredQty > 0 && lot.totalLotQty === lot.expiredQty) {
        ghostLots.push({
          supply,
          kind: 'expired_only',
          detail: `${lot.expiredQty} unit(s) on file are already expired.`,
        });
      } else if (lot.missingLotRows > 0) {
        ghostLots.push({
          supply,
          kind: 'missing_lot_data',
          detail: `${lot.missingLotRows} row(s) missing lot number or expiration date.`,
        });
      } else if (
        supply.quantityOnHand > 0 &&
        Math.abs(supply.quantityOnHand - lot.totalLotQty) >= 3
      ) {
        ghostLots.push({
          supply,
          kind: 'qty_mismatch',
          detail: `Main On-Hand (${supply.quantityOnHand}) vs Lot total (${lot.totalLotQty}).`,
        });
      }
    }
  });

  huddleExpiring30dPulls.sort((a, b) => a.daysUntilExp - b.daysUntilExp);
  pullItemsAll.sort((a, b) => {
    const areaCmp = a.area.localeCompare(b.area);
    if (areaCmp !== 0) return areaCmp;
    const assetCmp = a.asset.localeCompare(b.asset);
    if (assetCmp !== 0) return assetCmp;
    return a.daysUntilExp - b.daysUntilExp;
  });

  const pullGroupMap = new Map<string, ExpiringPullGroup>();
  let expiringPullTotalUnits = 0;
  let expiringPullTotalValue = 0;

  for (const item of pullItemsAll) {
    expiringPullTotalUnits += item.qty;
    expiringPullTotalValue += item.estValue;

    const gKey = `${item.area}||${item.asset}`;
    let grp = pullGroupMap.get(gKey);
    if (!grp) {
      grp = {
        groupKey: gKey,
        area: item.area,
        asset: item.asset,
        totalUnits: 0,
        totalValue: 0,
        items: [],
      };
      pullGroupMap.set(gKey, grp);
    }
    grp.totalUnits += item.qty;
    grp.totalValue = Number((grp.totalValue + item.estValue).toFixed(2));
    grp.items.push(item);
  }

  const expiringPullGroups = Array.from(pullGroupMap.values());

  const sortedRollups = [...(analytics.transactionRollups || [])].sort((a, b) =>
    a.date.localeCompare(b.date)
  );
  const heatMapDates = sortedRollups.slice(-5).map((r) => r.date);
  const activeDaySpan = Math.max(1, sortedRollups.length);

  // 45-day cutoff for Revenue Guardian Pre-Audit
  const rgCutoffDate = new Date(today);
  rgCutoffDate.setDate(rgCutoffDate.getDate() - 45);
  const rgCutoffIso = `${rgCutoffDate.getFullYear()}-${String(rgCutoffDate.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(rgCutoffDate.getDate()).padStart(2, '0')}`;

  // Verified active burn strictly from Transaction Detail rollups (never inflated by multi-year pacing totals)
  const recentBurnByCat = new Map<string, number>();
  // Burn map used for heatmap (includes pacing fallback ONLY with explicit 90d divisor in heatmap)
  const burnByCat = new Map<string, number>();
  const dayBurnMap = new Map<string, Map<string, { used: number; isAdj: boolean }>>();
  const coUsageCounts = new Map<string, Map<string, number>>();
  const docItemCounts = new Map<string, Map<string, number>>();
  const docDaySessions = new Map<
    string,
    { dayName: string; date: string; catalogCounts: Record<string, number> }[]
  >();
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  const stockedInstantAdds: AnalyticsReportBundle['stockedInstantAdds'] = [];
  const wasteEvents: EnrichedWasteEvent[] = [];
  const rgBundleMismatches: RgBundleMismatch[] = [];
  const loanerNetMap = new Map<string, { description: string; netOut: number; lastDate: string }>();

  let damagedCost = 0;
  let damagedQty = 0;
  let attemptedCost = 0;
  let attemptedQty = 0;
  let openedNotUsedCost = 0;
  let openedNotUsedQty = 0;

  for (const day of sortedRollups) {
    const parsedDay = new Date(`${day.date}T12:00:00`);
    const dayName = !Number.isNaN(parsedDay.getTime())
      ? dayNames[parsedDay.getDay()]
      : 'Unknown';

    Object.entries(day.items || {}).forEach(([catKey, m]) => {
      const supply = supplyByCat.get(catKey);
      if (supply && !matchesGlobal(supply)) return;

      const isAdjustmentOnly =
        m.used === 0 &&
        (m.added > 0 || m.instantAddStocked > 0 || m.instantAddTrunk > 0 || m.interDeptAdded > 0);
      const effectiveBurn = m.used + (m.wasteAttempted || 0);

      if (effectiveBurn > 0) {
        recentBurnByCat.set(catKey, (recentBurnByCat.get(catKey) || 0) + effectiveBurn);
        burnByCat.set(catKey, (burnByCat.get(catKey) || 0) + effectiveBurn);
      }

      if (!dayBurnMap.has(catKey)) dayBurnMap.set(catKey, new Map());
      dayBurnMap.get(catKey)!.set(day.date, {
        used: effectiveBurn,
        isAdj: isAdjustmentOnly,
      });

      if (m.loanedOut > 0 || m.loanedReturned > 0) {
        const cur = loanerNetMap.get(catKey) || {
          description: supply?.description || catKey,
          netOut: 0,
          lastDate: day.date,
        };
        cur.netOut += (m.loanedOut || 0) - (m.loanedReturned || 0);
        if (day.date > cur.lastDate) cur.lastDate = day.date;
        loanerNetMap.set(catKey, cur);
      }
    });

    for (const sAdd of day.stockedInstantAdds || []) {
      const catKey = sAdd.catalogNo.trim().toUpperCase();
      const sup = supplyByCat.get(catKey);
      if (sup?.isTrunkStock) continue;
      if (sup && !matchesGlobal(sup)) continue;
      stockedInstantAdds.push(sAdd);
    }

    for (const ev of day.wasteEvents || []) {
      const catKey = ev.catalogNo.trim().toUpperCase();
      const sup = supplyByCat.get(catKey);
      if (sup && !matchesGlobal(sup)) continue;

      const unitPrice = sup ? getSupplyUnitCost(sup, analytics) : 0;
      const computedCost =
        ev.estCost > 0 ? ev.estCost : Number(((ev.qty || 1) * unitPrice).toFixed(2));

      if (ev.bucket === 'discarded_damaged') {
        damagedCost += computedCost;
        damagedQty += ev.qty;
      } else if (ev.bucket === 'opened_attempted') {
        attemptedCost += computedCost;
        attemptedQty += ev.qty;
      } else {
        openedNotUsedCost += computedCost;
        openedNotUsedQty += ev.qty;
      }

      const correlated: EnrichedWasteEvent['correlatedSupplies'] = [];
      if (ev.leadPhysician) {
        const matchCluster = (day.physicianClusters || []).find(
          (c) => c.leadPhysician.toLowerCase() === ev.leadPhysician!.toLowerCase()
        );
        if (matchCluster) {
          Object.entries(matchCluster.catalogCounts).forEach(([cCat, cQty]) => {
            if (cCat === catKey) return;
            const cSup = supplyByCat.get(cCat);
            correlated.push({
              catalogNo: cCat,
              description: cSup?.description || cCat,
              transactionType: 'Used - Patient Procedure',
              qty: cQty,
              isWaste: false,
            });
          });
        }
      }

      wasteEvents.push({
        ...ev,
        estCost: computedCost,
        id: `${day.date}-${catKey}-${ev.bucket}-${wasteEvents.length}`,
        correlatedSupplies: correlated,
      });
    }

    for (const cluster of day.physicianClusters || []) {
      const doc = cluster.leadPhysician.trim();
      if (!doc) continue;

      const catsInCase = Object.keys(cluster.catalogCounts).filter((c) => {
        const sup = supplyByCat.get(c);
        return !sup || matchesGlobal(sup);
      });

      if (!docDaySessions.has(doc)) docDaySessions.set(doc, []);
      const filteredCounts: Record<string, number> = {};
      for (const c of catsInCase) {
        filteredCounts[c] = cluster.catalogCounts[c];
      }
      docDaySessions.get(doc)!.push({
        dayName,
        date: day.date,
        catalogCounts: filteredCounts,
      });

      for (const c of catsInCase) {
        const sup = supplyByCat.get(c);
        if (sup?.nonBillable) continue;

        const count = cluster.catalogCounts[c] || 1;
        if (!docItemCounts.has(c)) docItemCounts.set(c, new Map());
        docItemCounts.get(c)!.set(doc, (docItemCounts.get(c)!.get(doc) || 0) + count);

        if (!coUsageCounts.has(c)) coUsageCounts.set(c, new Map());
        for (const other of catsInCase) {
          if (other === c) continue;
          const otherSup = supplyByCat.get(other);
          if (otherSup?.nonBillable) continue;
          coUsageCounts.get(c)!.set(other, (coUsageCounts.get(c)!.get(other) || 0) + 1);
        }
      }

      // Legacy Watchman PPPR mismatch summary (retained for compatibility)
      if (day.date >= rgCutoffIso) {
        let watchmanDevices = 0;
        let ppprBundles = 0;
        Object.entries(cluster.catalogCounts).forEach(([c, qty]) => {
          const upper = c.toUpperCase();
          const desc = (supplyByCat.get(upper)?.description || '').toUpperCase();
          if (upper.includes('WATCHMAN') || desc.includes('WATCHMAN')) {
            if (
              upper.includes('PERPROC') ||
              upper.includes('PPPR') ||
              desc.includes('PER PROCEDURE') ||
              desc.includes('TRU PROC')
            ) {
              ppprBundles += qty;
            } else {
              watchmanDevices += qty;
            }
          }
        });

        if (watchmanDevices > 0 && watchmanDevices !== ppprBundles) {
          rgBundleMismatches.push({
            date: day.date,
            leadPhysician: doc,
            deviceCount: watchmanDevices,
            bundleCount: ppprBundles,
            note: `${watchmanDevices} Watchman device(s) scanned vs ${ppprBundles} PPPR bundle charge(s).`,
          });
        }
      }
    }
  }

  // Sort legacy RG bundle mismatches & stocked Instant-Adds newest first
  rgBundleMismatches.sort((a, b) => b.date.localeCompare(a.date));
  stockedInstantAdds.sort((a, b) => {
    const dCmp = b.date.localeCompare(a.date);
    if (dCmp !== 0) return dCmp;
    return (b.timestampMs ?? 0) - (a.timestampMs ?? 0);
  });

  // Encounter-based Revenue Guardian Pre-Audit (strictly last 45 days, newest first)
  const rgAuditFindings: RgAuditFinding[] = [];
  const recent45dRollups = sortedRollups.filter((r) => r.date >= rgCutoffIso);
  const allRecentEncounters = buildAllPhysicianEncounters(recent45dRollups, activeSupplies);

  for (const enc of allRecentEncounters) {
    const usedEvents = enc.events.filter((e) => isUsedPatientProcedure(e.txType));
    if (usedEvents.length === 0) continue;

    // 1. Watchman Device vs. PPPR / Per-Procedure Bundle Charge
    let watchmanDevices = 0;
    let ppprBundles = 0;
    const watchmanCats = new Set<string>();
    for (const ev of usedEvents) {
      const upper = ev.catalogNo.trim().toUpperCase();
      const desc = (ev.description || supplyByCat.get(upper)?.description || '').toUpperCase();
      const qty = ev.qty || 1;
      if (upper.includes('WATCHMAN') || desc.includes('WATCHMAN')) {
        watchmanCats.add(ev.catalogNo);
        if (
          upper.includes('PERPROC') ||
          upper.includes('PPPR') ||
          desc.includes('PER PROCEDURE') ||
          desc.includes('TRU PROC')
        ) {
          ppprBundles += qty;
        } else if (!desc.includes('ACCESS') && !desc.includes('DELIVERY')) {
          watchmanDevices += qty;
        }
      }
    }
    if (watchmanDevices > 0 && watchmanDevices !== ppprBundles) {
      rgAuditFindings.push({
        id: `rg-pppr-${enc.id}`,
        category: 'pppr_mismatch',
        severity: 'high',
        date: enc.date,
        startTime: enc.startTime,
        endTime: enc.endTime,
        startMs: enc.startMs,
        leadPhysician: enc.leadPhysician,
        encounterId: enc.id,
        title: 'Watchman / PPPR Bundle Mismatch',
        detail: `${watchmanDevices} Watchman implant(s) used vs. ${ppprBundles} PPPR per-procedure bundle charge(s).`,
        badgeText: `Device: ${watchmanDevices} | PPPR: ${ppprBundles}`,
        involvedCatalogs: Array.from(watchmanCats),
        isDayFallback: enc.isDayFallback,
      });
    }

    // Group Used single-use anchors in this encounter by class
    const anchorsByClass = new Map<
      'ablation_catheter' | 'ice_catheter' | 'generator' | 'laao_device',
      typeof usedEvents
    >();
    let anyIceInEncounter = false;
    const transseptalUsed: typeof usedEvents = [];
    let anyPatchInEncounter = false;

    for (const ev of enc.events) {
      const upper = ev.catalogNo.trim().toUpperCase();
      const sup = supplyByCat.get(upper);
      const desc = ev.description || sup?.description;
      const cls = classifySingleUseAnchor(ev.catalogNo, desc, sup?.category);

      if (cls === 'ice_catheter') {
        anyIceInEncounter = true;
      }
      if (isMappingOrReturnPatch(ev.catalogNo, desc, sup?.category)) {
        anyPatchInEncounter = true;
      }

      if (isUsedPatientProcedure(ev.txType)) {
        if (cls) {
          const list = anchorsByClass.get(cls) || [];
          list.push(ev);
          anchorsByClass.set(cls, list);
        }
        if (isTransseptalItem(ev.catalogNo, desc, sup?.category)) {
          transseptalUsed.push(ev);
        }
      }
    }

    // 2. Dual Ablation Catheters (2+ Used - Patient Procedure in same encounter)
    const ablationUsed = anchorsByClass.get('ablation_catheter') || [];
    const totalAblationQty = ablationUsed.reduce((sum, e) => sum + (e.qty || 1), 0);
    if (totalAblationQty >= 2) {
      const cats = Array.from(new Set(ablationUsed.map((e) => e.catalogNo)));
      rgAuditFindings.push({
        id: `rg-dual-abl-${enc.id}`,
        category: 'dual_ablation',
        severity: 'high',
        date: enc.date,
        startTime: enc.startTime,
        endTime: enc.endTime,
        startMs: enc.startMs,
        leadPhysician: enc.leadPhysician,
        encounterId: enc.id,
        title: 'Multiple Ablation Catheters Marked Used',
        detail: `${totalAblationQty} ablation catheters marked Used in the same encounter (${cats.join(', ')}) — verify if second catheter should be Discarded/Attempted or split into a separate case.`,
        badgeText: `${totalAblationQty} Ablation Used`,
        involvedCatalogs: cats,
        isDayFallback: enc.isDayFallback,
      });
    }

    // 3. Dual Single-Use Anchors (2+ ICE, Generator, or LAAO marked Used in same encounter)
    for (const cls of ['ice_catheter', 'generator', 'laao_device'] as const) {
      const list = anchorsByClass.get(cls) || [];
      const totalQty = list.reduce((sum, e) => sum + (e.qty || 1), 0);
      if (totalQty >= 2) {
        const cats = Array.from(new Set(list.map((e) => e.catalogNo)));
        const label = getAnchorClassLabel(cls);
        rgAuditFindings.push({
          id: `rg-dual-${cls}-${enc.id}`,
          category: 'dual_anchor',
          severity: 'high',
          date: enc.date,
          startTime: enc.startTime,
          endTime: enc.endTime,
          startMs: enc.startMs,
          leadPhysician: enc.leadPhysician,
          encounterId: enc.id,
          title: `Multiple ${label}s Marked Used`,
          detail: `${totalQty} ${label} units marked Used in one encounter (${cats.join(', ')}) — verify double-scan vs. wasted/attempted unit status.`,
          badgeText: `${totalQty} ${label}`,
          involvedCatalogs: cats,
          isDayFallback: enc.isDayFallback,
        });
      }
    }

    // 4. Transseptal Needle or Sheath without ICE Catheter
    if (transseptalUsed.length > 0 && !anyIceInEncounter) {
      const cats = Array.from(new Set(transseptalUsed.map((e) => e.catalogNo)));
      rgAuditFindings.push({
        id: `rg-tsp-no-ice-${enc.id}`,
        category: 'transseptal_no_ice',
        severity: 'warning',
        date: enc.date,
        startTime: enc.startTime,
        endTime: enc.endTime,
        startMs: enc.startMs,
        leadPhysician: enc.leadPhysician,
        encounterId: enc.id,
        title: 'Transseptal Access Without ICE Catheter',
        detail: `Transseptal needle/sheath (${cats.slice(0, 3).join(', ')}) scanned with no ICE catheter captured in this encounter — verify missed ICE charge.`,
        badgeText: 'Missing ICE',
        involvedCatalogs: cats,
        isDayFallback: enc.isDayFallback,
      });
    }

    // 5. Ablation Catheter without Mapping or Return Patches
    if (totalAblationQty > 0 && !anyPatchInEncounter) {
      const cats = Array.from(new Set(ablationUsed.map((e) => e.catalogNo)));
      const timeLabel = enc.startTime ? ` (${formatClockTime(enc.startTime)})` : '';
      rgAuditFindings.push({
        id: `rg-abl-no-patch-${enc.id}`,
        category: 'ablation_no_patches',
        severity: 'warning',
        date: enc.date,
        startTime: enc.startTime,
        endTime: enc.endTime,
        startMs: enc.startMs,
        leadPhysician: enc.leadPhysician,
        encounterId: enc.id,
        title: 'Ablation Catheter Without Mapping / Return Patches',
        detail: `Ablation catheter (${cats.join(', ')}) used${timeLabel} with no mapping reference or grounding/return patches scanned in this encounter.`,
        badgeText: 'Missing Patches',
        involvedCatalogs: cats,
        isDayFallback: enc.isDayFallback,
      });
    }
  }

  rgAuditFindings.sort((a, b) => {
    const dCmp = b.date.localeCompare(a.date);
    if (dCmp !== 0) return dCmp;
    return (b.startMs ?? 0) - (a.startMs ?? 0);
  });

  const horizonMultiplier =
    burnHorizon === '30d' ? 30 : burnHorizon === '60d' ? 60 : burnHorizon === '90d' ? 90 : 5;

  const heatMapRows: HeatMapItemRow[] = [];
  recentBurnByCat.forEach((totalBurn, catKey) => {
    if (suppressedBackups.has(catKey)) return;
    const supply = supplyByCat.get(catKey);
    if (!supply) return;

    const par = supply.parLevel || 0;
    const pacingRec = analytics.usagePacing?.[catKey];
    const hasDailyTx = dayBurnMap.has(catKey);
    const avgDailyBurn = hasDailyTx
      ? Number((totalBurn / activeDaySpan).toFixed(2))
      : pacingRec && pacingRec.totalUsage > 0
      ? Number((pacingRec.totalUsage / 90).toFixed(2))
      : 0;

    const periodBurnEst =
      burnHorizon === '5d'
        ? totalBurn
        : Math.max(totalBurn, Math.round(avgDailyBurn * horizonMultiplier));

    const recentSlice = sortedRollups.slice(-3);
    const priorSlice = sortedRollups.slice(-6, -3);
    const recentSum = recentSlice.reduce(
      (acc, d) => acc + (d.items[catKey]?.used || 0) + (d.items[catKey]?.wasteAttempted || 0),
      0
    );
    const priorSum = priorSlice.reduce(
      (acc, d) => acc + (d.items[catKey]?.used || 0) + (d.items[catKey]?.wasteAttempted || 0),
      0
    );
    const trendDirection: 'up' | 'down' | 'flat' =
      recentSum > priorSum * 1.25 && recentSum > 0
        ? 'up'
        : priorSum > recentSum * 1.25 && priorSum > 0
        ? 'down'
        : 'flat';

    const perDay = dayBurnMap.get(catKey);
    const days: HeatMapDayCell[] = heatMapDates.map((d) => {
      const entry = perDay?.get(d);
      const used = entry?.used || 0;
      const isAdjustment = Boolean(entry?.isAdj);
      const pctOfPar = par > 0 ? Math.round((used / par) * 100) : used > 0 ? 100 : 0;
      return { date: d, used, pctOfPar, isAdjustment };
    });

    heatMapRows.push({
      catalogNo: supply.catalogNo,
      description: supply.description,
      department: supply.department,
      onHand: supply.quantityOnHand,
      parLevel: par,
      avgDailyBurn,
      totalBurn,
      periodBurnEst,
      trendDirection,
      days,
    });
  });

  heatMapRows.sort((a, b) => b.periodBurnEst - a.periodBurnEst || b.totalBurn - a.totalBurn);

  // High-Low Usage & Exposure Watchlist (strictly backed by verified recent Transaction Detail burn)
  const highUsageCandidates: {
    supply: Supply;
    totalUsage: number;
    avgDailyBurn: number;
    daysOfSupply?: number;
    periodSpend: number;
    isUnprotected: boolean;
    onOrder: number;
  }[] = [];
  const lowUsageWatch: WatchlistItem[] = [];
  const staleCutoff = new Date(today);
  staleCutoff.setDate(staleCutoff.getDate() - 60);

  for (const s of filteredSupplies) {
    // Exclude virtual SKUs, No-Location (Cath Lab/IR borrowed, trial, research), trunk stock, and non-billable items
    if (isExcludedFromPhysicalRestockAlerts(s)) continue;
    const key = s.catalogNo.trim().toUpperCase();
    // Exclude dormant Type 2 Backup Subs unless linked primary is on backorder
    if (suppressedBackups.has(key)) continue;

    const recentUsage = recentBurnByCat.get(key) || 0;
    const unitCost = getSupplyUnitCost(s, analytics);
    const avgDailyBurn = recentUsage > 0 ? Number((recentUsage / activeDaySpan).toFixed(2)) : 0;
    const daysOfSupply =
      avgDailyBurn > 0
        ? Number(((s.quantityOnHand || 0) / avgDailyBurn).toFixed(1))
        : undefined;
    const onOrder = s.quantityOnOrder || 0;
    const par = s.parLevel || 0;
    const periodSpend = Number((recentUsage * unitCost).toFixed(2));
    const isUnprotected =
      !s.isTrunkStock &&
      onOrder === 0 &&
      ((par > 0 && s.quantityOnHand <= par) ||
        (daysOfSupply !== undefined && daysOfSupply <= 7));

    // High Usage strictly requires verified active recent burn (> 0)
    if (
      recentUsage > 0 &&
      !s.isTrunkStock &&
      (recentUsage >= 3 || avgDailyBurn >= 0.25 || periodSpend >= 1500)
    ) {
      const atExposureOrHighImpact =
        isUnprotected ||
        (daysOfSupply !== undefined && daysOfSupply <= 14) ||
        (par > 0 && s.quantityOnHand <= par) ||
        recentUsage >= 5 ||
        periodSpend >= 2000;

      if (atExposureOrHighImpact) {
        highUsageCandidates.push({
          supply: s,
          totalUsage: recentUsage,
          avgDailyBurn,
          daysOfSupply,
          periodSpend,
          isUnprotected,
          onOrder,
        });
      }
    } else if ((s.quantityOnHand || 0) > 0 && !s.isTrunkStock) {
      const lotRec = analytics.lotSummaries?.[key];
      const pacingRec = analytics.usagePacing?.[key];
      let expiringSoon = false;
      if (lotRec?.soonestExpiration) {
        const expD = new Date(`${lotRec.soonestExpiration}T00:00:00`);
        if (!Number.isNaN(expD.getTime()) && expD <= inHorizonDays) {
          expiringSoon = true;
        }
      }

      const lastUsedStr = pacingRec?.lastDateUsed || s.lastUsedDate;
      let staleUsage = false;
      if (lastUsedStr) {
        const usedD = new Date(`${lastUsedStr.slice(0, 10)}T00:00:00`);
        if (!Number.isNaN(usedD.getTime()) && usedD <= staleCutoff) {
          staleUsage = true;
        }
      }

      if (expiringSoon || staleUsage) {
        const burnLabel = recentUsage > 0 ? `${avgDailyBurn}/d` : '0 recent burn';
        lowUsageWatch.push({
          supply: s,
          totalUsage: recentUsage,
          avgDailyBurn,
          daysOfSupply,
          periodSpend,
          isUnprotected: false,
          reason: expiringSoon
            ? `Slow burn (${burnLabel}) • Exp ${lotRec?.soonestExpiration}`
            : `Slow burn (${burnLabel}) • Last used ${lastUsedStr?.slice(0, 10)}`,
        });
      }
    }
  }

  // Combined Volume + Spend Impact + Low Days of Supply (DoS) ranking score
  const maxRecentVol = Math.max(1, ...highUsageCandidates.map((c) => c.totalUsage));
  const maxRecentSpend = Math.max(1, ...highUsageCandidates.map((c) => c.periodSpend));

  const highUsageWatch: WatchlistItem[] = highUsageCandidates.map((c) => {
    const volNorm = c.totalUsage / maxRecentVol;
    const spendNorm = c.periodSpend / maxRecentSpend;
    const dos = c.daysOfSupply ?? 999;
    const dosUrgency =
      dos <= 3 ? 1.0 : dos <= 7 ? 0.8 : dos <= 14 ? 0.55 : dos <= 30 ? 0.25 : 0.1;
    const unprotectedBonus = c.isUnprotected ? 0.15 : 0;
    const impactScore = Number(
      ((volNorm * 0.35 + spendNorm * 0.35 + dosUrgency * 0.3 + unprotectedBonus) * 100).toFixed(1)
    );

    const dosLabel =
      c.daysOfSupply !== undefined ? `${c.daysOfSupply}d DoS` : `OH: ${c.supply.quantityOnHand}`;
    const spendLabel =
      c.periodSpend >= 100
        ? ` • $${Math.round(c.periodSpend).toLocaleString()} spend`
        : '';
    const orderLabel = c.isUnprotected ? '0 on order' : `${c.onOrder} on order`;

    return {
      supply: c.supply,
      totalUsage: c.totalUsage,
      avgDailyBurn: c.avgDailyBurn,
      daysOfSupply: c.daysOfSupply,
      periodSpend: c.periodSpend,
      impactScore,
      isUnprotected: c.isUnprotected,
      reason: `${dosLabel} • ${c.totalUsage} ea (${c.avgDailyBurn}/d)${spendLabel} • ${orderLabel}`,
    };
  });

  highUsageWatch.sort((a, b) => {
    const scoreDiff = (b.impactScore ?? 0) - (a.impactScore ?? 0);
    if (Math.abs(scoreDiff) > 0.05) return scoreDiff;
    return (a.daysOfSupply ?? 999) - (b.daysOfSupply ?? 999);
  });
  lowUsageWatch.sort((a, b) => (a.daysOfSupply ?? 999) - (b.daysOfSupply ?? 999));

  const trimmedHighWatch = highUsageWatch.slice(0, 12);
  const trimmedLowWatch = lowUsageWatch.slice(0, 12);
  const highLowWatchlist = [...trimmedHighWatch, ...trimmedLowWatch];

  const morningHuddleCritical: HuddleCriticalItem[] = [];
  for (const s of filteredSupplies) {
    if (isExcludedFromPhysicalRestockAlerts(s)) continue;

    const key = s.catalogNo.trim().toUpperCase();
    // Exclude dormant Type 2 Backup Subs unless linked primary is on backorder
    if (suppressedBackups.has(key)) continue;

    const unitCost = getSupplyUnitCost(s, analytics);
    const totalUsage = recentBurnByCat.get(key) || 0;
    const avgDailyBurn = Number((totalUsage / activeDaySpan).toFixed(2));
    const daysOfSupply =
      avgDailyBurn > 0
        ? Number(((s.quantityOnHand || 0) / avgDailyBurn).toFixed(1))
        : undefined;

    const coMap = coUsageCounts.get(key);
    const coUsedWith = coMap
      ? Array.from(coMap.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([c]) => c)
      : [];

    const docMap = docItemCounts.get(key);
    const linkedPhysicians = docMap
      ? Array.from(docMap.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 2)
          .map(([d]) => d)
      : [];

    const isHighCost = unitCost >= 100;
    const isHighUse = totalUsage >= 5 || avgDailyBurn >= 0.35;
    const under50Par = isUnder50PctPar(s);
    const lowDosHighCost =
      (daysOfSupply !== undefined && daysOfSupply <= 5) ||
      under50Par ||
      (s.quantityOnHand || 0) <= 1;
    const lowDosStandard =
      under50Par ||
      (avgDailyBurn >= 0.35 && daysOfSupply !== undefined && daysOfSupply <= 3);

    const qualifies = isHighCost
      ? isHighUse && coUsedWith.length > 0 && linkedPhysicians.length > 0 && lowDosHighCost
      : lowDosStandard;

    if (qualifies) {
      const par = s.parLevel || 0;
      morningHuddleCritical.push({
        supply: s,
        unitCost,
        totalUsage,
        avgDailyBurn,
        daysOfSupply,
        coUsedWith,
        linkedPhysicians,
        belowParRatio: par > 0 ? Number((s.quantityOnHand / par).toFixed(2)) : undefined,
      });
    }
  }

  morningHuddleCritical.sort((a, b) => {
    const aDos = a.daysOfSupply ?? 999;
    const bDos = b.daysOfSupply ?? 999;
    if (aDos !== bDos) return aDos - bDos;
    if (a.unitCost >= 100 && b.unitCost < 100) return -1;
    if (a.unitCost < 100 && b.unitCost >= 100) return 1;
    return b.totalUsage - a.totalUsage;
  });

  const cappedHuddleCritical = morningHuddleCritical.slice(0, 12);

  const buildForecastForDay = (targetDayName: string): DayPhysicianForecast | null => {
    const entries: PhysicianForecastEntry[] = [];

    docDaySessions.forEach((sessions, docName) => {
      const matchingSessions = sessions.filter((sess) => sess.dayName === targetDayName);
      if (matchingSessions.length === 0) return;

      const itemTotals = new Map<string, number>();
      for (const sess of matchingSessions) {
        Object.entries(sess.catalogCounts).forEach(([c, qty]) => {
          if (suppressedBackups.has(c.trim().toUpperCase())) return;
          const sup = supplyByCat.get(c);
          if (!sup || sup.nonBillable) return;
          itemTotals.set(c, (itemTotals.get(c) || 0) + qty);
        });
      }

      const topSupplies: PhysicianForecastSupply[] = Array.from(itemTotals.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([cat, sumQty]) => {
          const sup = supplyByCat.get(cat)!;
          const unitCost = getSupplyUnitCost(sup, analytics);
          const par = sup.parLevel || 0;
          const stockStatus = getStockStatus(sup.quantityOnHand, sup.parLevel).status;
          const isLow = sup.isTrunkStock
            ? false
            : unitCost >= 100
            ? stockStatus === 'low' || stockStatus === 'critical'
            : isUnder50PctPar(sup);
          return {
            catalogNo: sup.catalogNo,
            description: sup.description,
            shortName: toShortSupplyName(sup.description, sup.catalogNo),
            onHand: sup.quantityOnHand,
            parLevel: par,
            unitCost,
            avgQtyPerSession: Number((sumQty / matchingSessions.length).toFixed(1)),
            isLow,
          };
        });

      if (topSupplies.length > 0) {
        entries.push({
          name: docName,
          historicalDaysCount: matchingSessions.length,
          topSupplies,
        });
      }
    });

    entries.sort((a, b) => b.historicalDaysCount - a.historicalDaysCount);
    if (entries.length === 0) return null;
    return { dayName: targetDayName, physicians: entries };
  };

  const todayIdx = today.getDay();
  const todayDayName = dayNames[todayIdx];
  const todayPhysicianForecast = buildForecastForDay(todayDayName);

  const upcomingPhysicianForecasts: DayPhysicianForecast[] = [];
  for (let offset = 1; offset <= 4; offset++) {
    const dName = dayNames[(todayIdx + offset) % 7];
    const fc = buildForecastForDay(dName);
    if (fc) upcomingPhysicianForecasts.push(fc);
  }

  const parDriftItems: ParDriftItem[] = [];
  const staleBackorders: StaleBackorderItem[] = [];
  const latestSnapDate =
    analytics.snapshots.length > 0
      ? analytics.snapshots[analytics.snapshots.length - 1].date
      : '';

  for (const s of filteredSupplies) {
    if (isExcludedFromPhysicalRestockAlerts(s)) continue;
    const key = s.catalogNo.trim().toUpperCase();
    if (suppressedBackups.has(key)) continue;
    const pacingRec = analytics.usagePacing?.[key];
    const currentPar = s.parLevel ?? pacingRec?.parLevel ?? 0;
    const totalUsage = recentBurnByCat.get(key) || 0;
    const avgDailyBurn = totalUsage > 0 ? totalUsage / activeDaySpan : 0;

    let recPar = pacingRec?.recommendedPar;
    if (recPar === undefined && totalUsage > 0) {
      recPar = Math.max(1, Math.round(avgDailyBurn * 14));
    }

    if (recPar !== undefined && currentPar > 0) {
      const diff = recPar - currentPar;
      if (Math.abs(diff) >= 2 && Math.abs(diff) / currentPar >= 0.35) {
        parDriftItems.push({
          supply: s,
          currentPar,
          recommendedPar: recPar,
          delta: diff,
          status: diff > 0 ? 'under_par' : 'over_par',
          reason:
            diff > 0
              ? `Burn (${avgDailyBurn.toFixed(1)}/d) outpaces current Par ${currentPar}`
              : `Low burn (${avgDailyBurn.toFixed(1)}/d) vs Par ${currentPar}`,
        });
      }
    }

    if ((s.quantityOnOrder || 0) > 0 && analytics.snapshots.length >= 3) {
      const lastThree = analytics.snapshots.slice(-3);
      const stalledAllThree = lastThree.every(
        (snap) => (snap.items[key]?.qtyOnOrder || 0) > 0
      );
      if (stalledAllThree) {
        staleBackorders.push({
          supply: s,
          staleOrderDays: Math.max(3, lastThree.length * 2),
          lastSnapshotDate: latestSnapDate,
        });
      }
    }
  }

  parDriftItems.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  const unreturnedLoaners: LoanerSummaryItem[] = [];
  loanerNetMap.forEach((val, catKey) => {
    if (val.netOut > 0) {
      unreturnedLoaners.push({
        catalogNo: catKey,
        description: val.description,
        netOut: val.netOut,
        lastDate: val.lastDate,
      });
    }
  });

  const hygieneQueue: HygieneQueueItem[] = [];
  const barcodeReadinessGaps: Supply[] = [];

  for (const s of filteredSupplies) {
    const key = s.catalogNo.trim().toUpperCase();
    const itemLocs = locsByCat.get(key) || [];
    const missingLocation = itemLocs.length === 0 && !s.isTrunkStock && !s.hasNoLocation;
    const missingGtin = !s.productId || !s.productId.trim();
    const overcrowdedSpot = itemLocs.some((loc) => {
      const spotKey = `${loc.area.toLowerCase()}|${loc.asset.toLowerCase()}|${(
        loc.section || ''
      ).toLowerCase()}|${(loc.storageType || '').toLowerCase()}|${(
        loc.storageNumber || ''
      ).toLowerCase()}|${(loc.position || '').toLowerCase()}`;
      return (spotCounts.get(spotKey) || 0) >= 4;
    });

    if (missingLocation || missingGtin || overcrowdedSpot) {
      hygieneQueue.push({
        supply: s,
        missingLocation,
        missingGtin,
        overcrowdedSpot,
      });
    }

    if ((s.criticalityTier === 'vital' || s.rgCritical) && (missingGtin || !s.epicCdm)) {
      barcodeReadinessGaps.push(s);
    }
  }

  const areaMap = new Map<string, ValuationGroup>();
  const deptMap = new Map<string, ValuationGroup>();

  for (const s of filteredSupplies) {
    const unitPrice = getSupplyUnitCost(s, analytics);
    const val = (s.quantityOnHand || 0) * unitPrice;
    const primaryLoc = (locsByCat.get(s.catalogNo.trim().toUpperCase()) || [])[0];
    const areaName = primaryLoc?.area || (s.isTrunkStock ? 'Trunk Stock' : 'Unassigned Zone');
    const deptName = s.department || 'General';

    const aGrp = areaMap.get(areaName) || {
      name: areaName,
      skuCount: 0,
      totalUnits: 0,
      totalValue: 0,
    };
    aGrp.skuCount++;
    aGrp.totalUnits += s.quantityOnHand || 0;
    aGrp.totalValue += val;
    areaMap.set(areaName, aGrp);

    const dGrp = deptMap.get(deptName) || {
      name: deptName,
      skuCount: 0,
      totalUnits: 0,
      totalValue: 0,
    };
    dGrp.skuCount++;
    dGrp.totalUnits += s.quantityOnHand || 0;
    dGrp.totalValue += val;
    deptMap.set(deptName, dGrp);
  }

  const valuationByArea = Array.from(areaMap.values()).sort(
    (a, b) => b.totalValue - a.totalValue
  );
  const valuationByDept = Array.from(deptMap.values()).sort(
    (a, b) => b.totalValue - a.totalValue
  );

  const epHubKeys = Object.keys(analytics.epHubMetadata || {});
  const epHubConnected = epHubKeys.length > 0;
  const referencedSet = new Set<string>();
  if (epHubConnected) {
    epHubKeys.forEach((k) => {
      referencedSet.add(k.toUpperCase());
      (analytics.epHubMetadata[k]?.approvedSubstitutes || []).forEach((sub) =>
        referencedSet.add(sub.toUpperCase())
      );
    });
  }
  const orphanedSupplies = epHubConnected
    ? filteredSupplies.filter(
        (s) => (s.quantityOnHand || 0) > 0 && !referencedSet.has(s.catalogNo.trim().toUpperCase())
      )
    : [];

  return {
    totalInventoryValue,
    lowStockCount,
    caseStopperLowCount,
    rgCriticalLowCount,
    unlocatedActiveCount,
    expiring60dUnits,
    expiring60dValue,
    wasteTotals: {
      damagedCost,
      damagedQty,
      attemptedCost,
      attemptedQty,
      openedNotUsedCost,
      openedNotUsedQty,
      grandTotalCost: damagedCost + attemptedCost + openedNotUsedCost,
    },
    heatMapDates,
    heatMapRows,
    highUsageWatch: trimmedHighWatch,
    lowUsageWatch: trimmedLowWatch,
    highLowWatchlist,
    morningHuddleCritical: cappedHuddleCritical,
    huddleExpiring30dPulls,
    todayPhysicianForecast,
    upcomingPhysicianForecasts,
    expiringPullGroups,
    expiringPullTotalUnits,
    expiringPullTotalValue,
    parDriftItems,
    staleBackorders,
    wasteEvents,
    rgBundleMismatches,
    rgAuditFindings,
    stockedInstantAdds,
    ghostLots,
    unreturnedLoaners,
    hygieneQueue,
    barcodeReadinessGaps,
    failedScanCount: (analytics.failedScans || []).length,
    valuationByArea,
    valuationByDept,
    epHubConnected,
    orphanedSupplies,
  };
}