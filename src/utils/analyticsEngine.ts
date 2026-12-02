import {
  Supply,
  SupplyLocation,
  AnalyticsState,
  LotSummary,
  StockedInstantAddEvent,
  TransactionWasteEvent,
} from '../types/inventory';
import { formatDynamicAddress } from './locationFormatter';

export interface HeatMapDayCell {
  date: string;
  used: number;
  received: number;
  source: 'exact' | 'inferred';
  pctOfPar: number;
  isAdjustment: boolean;
}

export interface HeatMapRow {
  catalogNo: string;
  description: string;
  parLevel: number;
  onHand: number;
  onOrder: number;
  totalBurn: number;
  avgDailyBurn: number;
  days: HeatMapDayCell[];
}

export interface DosRiskItem {
  supply: Supply;
  avgDailyBurn: number;
  daysOfSupply: number;
  effectiveOnHand: number;
  effectiveDos: number;
  bucket: 'unprotected' | 'waiting_vendor' | 'watch';
  staleOrderDays: number;
  isCaseStopper: boolean;
  isRgCritical: boolean;
  expiring30dQty: number;
}

export interface VelocitySpikeItem {
  supply: Supply;
  recentDailyBurn: number;
  baselineDailyBurn: number;
  spikeRatio: number;
}

export interface ParDriftItem {
  supply: Supply;
  currentPar: number;
  peak5DayBurn: number;
  recommendedPar: number;
  status: 'under_par' | 'over_par';
  reason: string;
}

export interface RgBundleMismatch {
  date: string;
  leadPhysician: string;
  deviceCount: number;
  bundleCount: number;
  note: string;
}

export interface GhostLotItem {
  supply: Supply;
  issue: 'missing_lot' | 'expired_only' | 'no_lot_record';
  detail: string;
}

export interface LoanerBalanceItem {
  catalogNo: string;
  description: string;
  loanedOut: number;
  returned: number;
  netOut: number;
  lastDate: string;
}

export interface ValuationGroup {
  name: string;
  skuCount: number;
  totalUnits: number;
  totalValue: number;
}

export interface HygieneItem {
  supply: Supply;
  missingLocation: boolean;
  missingGtin: boolean;
  missingCdm: boolean;
  overcrowdedSpot?: string;
}

export interface ExpiringPullItem {
  id: string; // catalogNo::lotNo
  catalogNo: string;
  description: string;
  lotNo: string;
  expirationDate: string;
  daysUntilExp: number;
  qty: number;
  estValue: number;
  area: string;
  asset: string;
  fullAddress: string;
  isExpired: boolean;
}

export interface ExpiringPullGroup {
  groupKey: string;
  area: string;
  asset: string;
  items: ExpiringPullItem[];
  totalUnits: number;
  totalValue: number;
}

export interface AnalyticsReportBundle {
  morningHuddleCritical: DosRiskItem[];
  dosDangerZone: DosRiskItem[];
  velocitySpikes: VelocitySpikeItem[];
  fridayCliffItems: DosRiskItem[];
  isLateWeek: boolean;

  heatMapDates: string[];
  heatMapRows: HeatMapRow[];
  staleBackorders: DosRiskItem[];
  parDriftItems: ParDriftItem[];
  expiringRunwayItems: {
    supply: Supply;
    lot: LotSummary;
    effectiveOnHand: number;
  }[];
  expiringPullGroups: ExpiringPullGroup[];
  expiringPullTotalUnits: number;
  expiringPullTotalValue: number;

  stockedInstantAdds: StockedInstantAddEvent[];
  rgBundleMismatches: RgBundleMismatch[];
  ghostLots: GhostLotItem[];
  wasteEvents: TransactionWasteEvent[];
  wasteTotals: {
    openedNotUsedQty: number;
    openedNotUsedCost: number;
    attemptedQty: number;
    attemptedCost: number;
    damagedQty: number;
    damagedCost: number;
    grandTotalCost: number;
  };
  unreturnedLoaners: LoanerBalanceItem[];

  totalInventoryValue: number;
  valuationByArea: ValuationGroup[];
  valuationByManufacturer: ValuationGroup[];
  dormantStock: { supply: Supply; value: number }[];
  hygieneQueue: HygieneItem[];
  barcodeReadinessGaps: Supply[];
  failedScanCount: number;

  epHubConnected: boolean;
  orphanedSupplies: Supply[];
}

const REPLENISHMENT_LEAD_DAYS = 3;

export function computeAnalyticsReports(
  supplies: Supply[],
  locations: SupplyLocation[],
  analytics: AnalyticsState,
  globalFilter: 'all' | 'case_stoppers' | 'rg_critical' = 'all',
  pullHorizonDays: 30 | 60 | 90 = 60
): AnalyticsReportBundle {
  const filteredSupplies = supplies.filter((s) => {
    if (globalFilter === 'case_stoppers') return s.criticalityTier === 'vital';
    if (globalFilter === 'rg_critical') return Boolean(s.rgCritical);
    return true;
  });

  const supplyByCat = new Map<string, Supply>();
  filteredSupplies.forEach((s) => supplyByCat.set(s.catalogNo.trim().toUpperCase(), s));

  const allSupplyByCat = new Map<string, Supply>();
  supplies.forEach((s) => allSupplyByCat.set(s.catalogNo.trim().toUpperCase(), s));

  const activeLocsByCat = new Map<string, SupplyLocation[]>();
  const addressCounts = new Map<string, number>();

  locations.forEach((loc) => {
    if (!loc.active) return;
    const catKey = loc.catalogNo.trim().toUpperCase();
    const list = activeLocsByCat.get(catKey) || [];
    list.push(loc);
    activeLocsByCat.set(catKey, list);

    const addr = formatDynamicAddress(loc);
    if (addr && addr !== 'Unassigned') {
      addressCounts.set(addr, (addressCounts.get(addr) || 0) + 1);
    }
  });

  const rollups = [...analytics.transactionRollups].sort((a, b) => a.date.localeCompare(b.date));
  const snapshots = [...analytics.snapshots].sort((a, b) => a.date.localeCompare(b.date));

  const useExactTx = rollups.length > 0;
  const heatMapDates = useExactTx
    ? rollups.slice(-5).map((r) => r.date)
    : snapshots.slice(-5).map((s) => s.date);

  const rollupByDate = new Map(rollups.map((r) => [r.date, r]));
  const snapByDate = new Map(snapshots.map((s) => [s.date, s]));

  const staleOrderDaysByCat = new Map<string, number>();
  if (snapshots.length >= 2) {
    for (const s of filteredSupplies) {
      if (s.isTrunkStock) continue;
      const catKey = s.catalogNo.trim().toUpperCase();
      if ((s.quantityOnOrder || 0) <= 0) continue;
      let streak = 0;
      let prevOrder: number | null = null;
      for (let i = snapshots.length - 1; i >= 0; i--) {
        const entry = snapshots[i].items[catKey];
        if (!entry || entry.qtyOnOrder <= 0) break;
        if (prevOrder === null || entry.qtyOnOrder === prevOrder) {
          streak++;
          prevOrder = entry.qtyOnOrder;
        } else {
          break;
        }
      }
      staleOrderDaysByCat.set(catKey, streak);
    }
  }

  const heatMapRows: HeatMapRow[] = [];
  const burnStatsByCat = new Map<
    string,
    { avgDailyBurn: number; recentBurn: number; total5DayBurn: number; daysWithBurn: number }
  >();

  for (const s of filteredSupplies) {
    const catKey = s.catalogNo.trim().toUpperCase();
    const par = s.parLevel && s.parLevel > 0 ? s.parLevel : Math.max(1, s.quantityOnHand || 1);
    const cells: HeatMapDayCell[] = [];
    let totalBurn = 0;
    let daysWithBurn = 0;

    for (let i = 0; i < heatMapDates.length; i++) {
      const d = heatMapDates[i];
      let used = 0;
      let received = 0;
      let source: 'exact' | 'inferred' = 'exact';
      let isAdjustment = false;

      if (useExactTx) {
        const dayTx = rollupByDate.get(d)?.items[catKey];
        used = dayTx?.used || 0;
        received = dayTx?.added || 0;
        source = 'exact';
      } else {
        source = 'inferred';
        if (i > 0) {
          const prevSnap = snapByDate.get(heatMapDates[i - 1])?.items[catKey];
          const currSnap = snapByDate.get(d)?.items[catKey];
          if (prevSnap && currSnap) {
            received = Math.max(0, (prevSnap.qtyOnOrder || 0) - (currSnap.qtyOnOrder || 0));
            const rawUsage = prevSnap.qty + received - currSnap.qty;
            if (rawUsage < 0) {
              used = 0;
              isAdjustment = true;
            } else {
              used = rawUsage;
            }
          }
        }
      }

      if (used > 0) daysWithBurn++;
      totalBurn += used;

      cells.push({
        date: d,
        used,
        received,
        source,
        pctOfPar: par > 0 ? Math.round((used / par) * 100) : 0,
        isAdjustment,
      });
    }

    const activeDays = Math.max(
      1,
      useExactTx ? heatMapDates.length : Math.max(1, heatMapDates.length - 1)
    );
    const avgDailyBurn = totalBurn / activeDays;

    const last2 = cells.slice(-2);
    const recentBurn =
      last2.length > 0 ? last2.reduce((acc, c) => acc + c.used, 0) / last2.length : 0;

    burnStatsByCat.set(catKey, {
      avgDailyBurn,
      recentBurn,
      total5DayBurn: totalBurn,
      daysWithBurn,
    });

    if (!s.isTrunkStock && (totalBurn > 0 || (s.quantityOnOrder || 0) > 0)) {
      heatMapRows.push({
        catalogNo: s.catalogNo,
        description: s.description,
        parLevel: s.parLevel ?? 0,
        onHand: s.quantityOnHand,
        onOrder: s.quantityOnOrder ?? 0,
        totalBurn,
        avgDailyBurn: Number(avgDailyBurn.toFixed(2)),
        days: cells,
      });
    }
  }

  heatMapRows.sort((a, b) => b.totalBurn - a.totalBurn);

  const dosDangerZone: DosRiskItem[] = [];
  const staleBackorders: DosRiskItem[] = [];
  const velocitySpikes: VelocitySpikeItem[] = [];
  const fridayCliffItems: DosRiskItem[] = [];
  const parDriftItems: ParDriftItem[] = [];

  for (const s of filteredSupplies) {
    // Skip rep-supplied / trunk stock items from stockout, huddle, spike, and par alerts
    if (s.isTrunkStock) continue;

    const catKey = s.catalogNo.trim().toUpperCase();
    const burn = burnStatsByCat.get(catKey);
    const avgDailyBurn = burn?.avgDailyBurn || 0;
    const lotInfo = analytics.lotSummaries[catKey];
    const expiring30dQty = (lotInfo?.expiringWithin30DaysQty || 0) + (lotInfo?.expiredQty || 0);
    const effectiveOnHand = Math.max(0, s.quantityOnHand - expiring30dQty);
    const staleDays = staleOrderDaysByCat.get(catKey) || 0;

    const daysOfSupply =
      avgDailyBurn > 0 ? Number((s.quantityOnHand / avgDailyBurn).toFixed(1)) : 999;
    const effectiveDos =
      avgDailyBurn > 0 ? Number((effectiveOnHand / avgDailyBurn).toFixed(1)) : 999;

    const isCaseStopper = s.criticalityTier === 'vital';
    const isRgCritical = Boolean(s.rgCritical);
    const hasOrder = (s.quantityOnOrder || 0) > 0;

    const riskItem: DosRiskItem = {
      supply: s,
      avgDailyBurn: Number(avgDailyBurn.toFixed(2)),
      daysOfSupply,
      effectiveOnHand,
      effectiveDos,
      bucket: !hasOrder ? 'unprotected' : staleDays >= 3 ? 'waiting_vendor' : 'watch',
      staleOrderDays: staleDays,
      isCaseStopper,
      isRgCritical,
      expiring30dQty,
    };

    const lowVsPar =
      s.parLevel && s.parLevel > 0 && s.quantityOnHand <= Math.max(1, s.parLevel * 0.3);
    if (
      (avgDailyBurn > 0 && effectiveDos <= REPLENISHMENT_LEAD_DAYS) ||
      (s.quantityOnHand <= 2 && lowVsPar)
    ) {
      dosDangerZone.push(riskItem);
    }

    if (hasOrder && staleDays >= 3) {
      staleBackorders.push(riskItem);
    }

    if (
      burn &&
      burn.recentBurn >= 2 &&
      burn.avgDailyBurn > 0 &&
      burn.recentBurn / burn.avgDailyBurn >= 1.75
    ) {
      velocitySpikes.push({
        supply: s,
        recentDailyBurn: Number(burn.recentBurn.toFixed(1)),
        baselineDailyBurn: Number(burn.avgDailyBurn.toFixed(1)),
        spikeRatio: Number((burn.recentBurn / burn.avgDailyBurn).toFixed(1)),
      });
    }

    if (avgDailyBurn >= 1 && s.quantityOnHand < avgDailyBurn * 2) {
      fridayCliffItems.push(riskItem);
    }

    if (s.parLevel && s.parLevel > 0 && burn) {
      const recommended = Math.ceil(burn.total5DayBurn + avgDailyBurn * 2);
      if (burn.total5DayBurn > 0 && recommended > s.parLevel * 1.25) {
        parDriftItems.push({
          supply: s,
          currentPar: s.parLevel,
          peak5DayBurn: burn.total5DayBurn,
          recommendedPar: recommended,
          status: 'under_par',
          reason: `5-day burn (${burn.total5DayBurn}) + buffer exceeds Par (${s.parLevel})`,
        });
      } else if (burn.total5DayBurn === 0 && s.quantityOnHand >= s.parLevel * 2 && s.parLevel >= 6) {
        parDriftItems.push({
          supply: s,
          currentPar: s.parLevel,
          peak5DayBurn: 0,
          recommendedPar: Math.max(2, Math.ceil(s.parLevel * 0.5)),
          status: 'over_par',
          reason: `Zero recent movement with ${s.quantityOnHand} on hand`,
        });
      }
    }
  }

  dosDangerZone.sort((a, b) => {
    if (a.isCaseStopper !== b.isCaseStopper) return a.isCaseStopper ? -1 : 1;
    return a.effectiveDos - b.effectiveDos;
  });

  const morningHuddleCritical = dosDangerZone.filter(
    (d) => d.isCaseStopper || d.effectiveDos <= 2 || d.supply.quantityOnHand === 0
  );

  // Build Expiration Pull / Sweep Sheet grouped by Area + Asset
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const cutoffDate = new Date(today);
  cutoffDate.setDate(cutoffDate.getDate() + pullHorizonDays);

  const pullGroupMap = new Map<string, ExpiringPullGroup>();
  let expiringPullTotalUnits = 0;
  let expiringPullTotalValue = 0;

  for (const s of filteredSupplies) {
    const catKey = s.catalogNo.trim().toUpperCase();
    const lotSummary = analytics.lotSummaries[catKey];
    if (!lotSummary || lotSummary.isVirtualBundleSku || lotSummary.lots.length === 0) continue;

    const locs = activeLocsByCat.get(catKey) || [];
    const primaryLoc = locs[0];
    const area = primaryLoc?.area || 'Unmapped';
    const asset = primaryLoc?.asset || 'No Storage Unit';
    const fullAddress = primaryLoc ? formatDynamicAddress(primaryLoc) : 'Unassigned';
    const unitCost = s.unitCost ?? lotSummary.unitPrice ?? 0;

    for (const lotEntry of lotSummary.lots) {
      if (lotEntry.qty <= 0) continue;
      const expDate = new Date(`${lotEntry.expirationDate}T00:00:00`);
      if (Number.isNaN(expDate.getTime()) || expDate > cutoffDate) continue;

      const diffMs = expDate.getTime() - today.getTime();
      const daysUntilExp = Math.round(diffMs / (1000 * 60 * 60 * 24));
      const estValue = Number((lotEntry.qty * unitCost).toFixed(2));

      expiringPullTotalUnits += lotEntry.qty;
      expiringPullTotalValue += estValue;

      const groupKey = `${area}::${asset}`;
      let group = pullGroupMap.get(groupKey);
      if (!group) {
        group = {
          groupKey,
          area,
          asset,
          items: [],
          totalUnits: 0,
          totalValue: 0,
        };
        pullGroupMap.set(groupKey, group);
      }

      group.totalUnits += lotEntry.qty;
      group.totalValue += estValue;
      group.items.push({
        id: `${s.catalogNo}::${lotEntry.lotNo}::${lotEntry.expirationDate}`,
        catalogNo: s.catalogNo,
        description: s.description,
        lotNo: lotEntry.lotNo,
        expirationDate: lotEntry.expirationDate,
        daysUntilExp,
        qty: lotEntry.qty,
        estValue,
        area,
        asset,
        fullAddress,
        isExpired: daysUntilExp < 0,
      });
    }
  }

  const expiringPullGroups = Array.from(pullGroupMap.values())
    .map((g) => ({
      ...g,
      items: g.items.sort((a, b) => a.expirationDate.localeCompare(b.expirationDate)),
    }))
    .sort((a, b) => {
      if (a.area === 'Unmapped' && b.area !== 'Unmapped') return 1;
      if (b.area === 'Unmapped' && a.area !== 'Unmapped') return -1;
      const areaCmp = a.area.localeCompare(b.area);
      return areaCmp !== 0 ? areaCmp : a.asset.localeCompare(b.asset);
    });

  const expiringRunwayItems = filteredSupplies
    .map((s) => {
      const lot = analytics.lotSummaries[s.catalogNo.trim().toUpperCase()];
      if (!lot || (lot.expiringWithin60DaysQty === 0 && lot.expiredQty === 0)) return null;
      return {
        supply: s,
        lot,
        effectiveOnHand: Math.max(
          0,
          s.quantityOnHand - lot.expiringWithin30DaysQty - lot.expiredQty
        ),
      };
    })
    .filter(
      (x): x is { supply: Supply; lot: LotSummary; effectiveOnHand: number } => x !== null
    )
    .sort((a, b) =>
      (a.lot.soonestExpiration || '9999').localeCompare(b.lot.soonestExpiration || '9999')
    );

  // Tab 3: Revenue & Waste
  const stockedInstantAdds: StockedInstantAddEvent[] = [];
  const wasteEvents: TransactionWasteEvent[] = [];
  const rgBundleMismatches: RgBundleMismatch[] = [];
  const loanerMap = new Map<string, LoanerBalanceItem>();

  for (const r of rollups) {
    r.stockedInstantAdds.forEach((ev) => {
      const catKey = ev.catalogNo.trim().toUpperCase();
      const matchedSup = allSupplyByCat.get(catKey);
      if (matchedSup?.isTrunkStock) return;

      if (supplyByCat.has(catKey) || globalFilter === 'all') {
        stockedInstantAdds.push(ev);
      }
    });

    r.wasteEvents.forEach((ev) => {
      const catKey = ev.catalogNo.trim().toUpperCase();
      if (supplyByCat.has(catKey) || globalFilter === 'all') {
        wasteEvents.push(ev);
      }
    });

    r.physicianClusters.forEach((cluster) => {
      let watchmanDevices = 0;
      let watchmanBundles = 0;
      Object.entries(cluster.catalogCounts).forEach(([cat, qty]) => {
        const sup = supplies.find((s) => s.catalogNo.trim().toUpperCase() === cat);
        const desc = (sup?.description || '').toUpperCase();
        const isBundle = cat.includes('PERPROC') || cat.includes('PPPR');
        const isWatchman =
          cat.includes('WFLX') || cat.includes('WMFLX') || desc.includes('WATCHMAN');
        if (isWatchman && isBundle) {
          watchmanBundles += qty;
        } else if (isWatchman && !isBundle && !desc.includes('ACCESS')) {
          watchmanDevices += qty;
        }
      });

      if (watchmanDevices > 0 && watchmanDevices !== watchmanBundles) {
        rgBundleMismatches.push({
          date: cluster.date,
          leadPhysician: cluster.leadPhysician,
          deviceCount: watchmanDevices,
          bundleCount: watchmanBundles,
          note:
            watchmanBundles < watchmanDevices
              ? `Missing ${watchmanDevices - watchmanBundles} Watchman PPPR bundle scan(s)`
              : `Extra Watchman PPPR bundle scan (${watchmanBundles} vs ${watchmanDevices} device)`,
        });
      }
    });

    r.loanerEvents.forEach((ev) => {
      const key = ev.catalogNo.trim().toUpperCase();
      const curr = loanerMap.get(key) || {
        catalogNo: ev.catalogNo,
        description: ev.description,
        loanedOut: 0,
        returned: 0,
        netOut: 0,
        lastDate: ev.date,
      };
      if (ev.direction === 'out') curr.loanedOut += ev.qty;
      else curr.returned += ev.qty;
      curr.netOut = curr.loanedOut - curr.returned;
      if (ev.date > curr.lastDate) curr.lastDate = ev.date;
      loanerMap.set(key, curr);
    });
  }

  const unreturnedLoaners = Array.from(loanerMap.values()).filter((l) => l.netOut > 0);

  const wasteTotals = wasteEvents.reduce(
    (acc, ev) => {
      if (ev.bucket === 'opened_not_used') {
        acc.openedNotUsedQty += ev.qty;
        acc.openedNotUsedCost += ev.estCost;
      } else if (ev.bucket === 'opened_attempted') {
        acc.attemptedQty += ev.qty;
        acc.attemptedCost += ev.estCost;
      } else {
        acc.damagedQty += ev.qty;
        acc.damagedCost += ev.estCost;
      }
      acc.grandTotalCost += ev.estCost;
      return acc;
    },
    {
      openedNotUsedQty: 0,
      openedNotUsedCost: 0,
      attemptedQty: 0,
      attemptedCost: 0,
      damagedQty: 0,
      damagedCost: 0,
      grandTotalCost: 0,
    }
  );

  const ghostLots: GhostLotItem[] = [];
  const hasLotData = Object.keys(analytics.lotSummaries).length > 0;
  if (hasLotData) {
    for (const s of filteredSupplies) {
      if (s.quantityOnHand <= 0) continue;
      const catKey = s.catalogNo.trim().toUpperCase();
      const lot = analytics.lotSummaries[catKey];
      if (lot?.isVirtualBundleSku) continue;

      if (!lot) {
        ghostLots.push({
          supply: s,
          issue: 'no_lot_record',
          detail: `${s.quantityOnHand} on hand in inventory, but 0 lots in Lot/Exp export`,
        });
      } else if (lot.missingLotRows > 0) {
        ghostLots.push({
          supply: s,
          issue: 'missing_lot',
          detail: `${lot.missingLotRows} row(s) missing Lot # or Expiration Date`,
        });
      } else if (lot.activeLotCount > 0 && lot.expiredQty >= lot.totalLotQty) {
        ghostLots.push({
          supply: s,
          issue: 'expired_only',
          detail: `All ${lot.totalLotQty} units in QSight lots are expired`,
        });
      }
    }
  }

  let totalInventoryValue = 0;
  const areaValMap = new Map<string, ValuationGroup>();
  const mfgValMap = new Map<string, ValuationGroup>();
  const dormantStock: { supply: Supply; value: number }[] = [];
  const hygieneQueue: HygieneItem[] = [];
  const barcodeReadinessGaps: Supply[] = [];

  for (const s of filteredSupplies) {
    const catKey = s.catalogNo.trim().toUpperCase();
    const unitCost = s.unitCost ?? analytics.lotSummaries[catKey]?.unitPrice ?? 0;
    const val = (s.quantityOnHand || 0) * unitCost;
    totalInventoryValue += val;

    const locs = activeLocsByCat.get(catKey) || [];
    const primaryArea = locs[0]?.area || 'Unmapped';
    const areaGrp = areaValMap.get(primaryArea) || {
      name: primaryArea,
      skuCount: 0,
      totalUnits: 0,
      totalValue: 0,
    };
    areaGrp.skuCount++;
    areaGrp.totalUnits += s.quantityOnHand || 0;
    areaGrp.totalValue += val;
    areaValMap.set(primaryArea, areaGrp);

    const mfgName = s.manufacturer || 'Unspecified';
    const mfgGrp = mfgValMap.get(mfgName) || {
      name: mfgName,
      skuCount: 0,
      totalUnits: 0,
      totalValue: 0,
    };
    mfgGrp.skuCount++;
    mfgGrp.totalUnits += s.quantityOnHand || 0;
    mfgGrp.totalValue += val;
    mfgValMap.set(mfgName, mfgGrp);

    const burn = burnStatsByCat.get(catKey);
    if (!s.isTrunkStock && val >= 1000 && (!burn || burn.total5DayBurn === 0)) {
      dormantStock.push({ supply: s, value: val });
    }

    const missingLocation = locs.length === 0;
    const missingGtin = !s.productId || !s.productId.trim();
    const missingCdm = !s.epicCdm || !s.epicCdm.trim();

    let overcrowdedSpot: string | undefined;
    for (const loc of locs) {
      const addr = formatDynamicAddress(loc);
      if ((addressCounts.get(addr) || 0) >= 4) {
        overcrowdedSpot = `${addr} (${addressCounts.get(addr)} SKUs)`;
        break;
      }
    }

    if (missingLocation || missingGtin || overcrowdedSpot) {
      hygieneQueue.push({
        supply: s,
        missingLocation,
        missingGtin,
        missingCdm,
        overcrowdedSpot,
      });
    }

    if ((s.rgCritical || s.criticalityTier === 'vital') && (missingGtin || missingCdm)) {
      barcodeReadinessGaps.push(s);
    }
  }

  dormantStock.sort((a, b) => b.value - a.value);

  const dayOfWeek = new Date().getDay();
  const isLateWeek = dayOfWeek === 4 || dayOfWeek === 5;

  const epHubKeys = new Set(
    Object.keys(analytics.epHubMetadata || {}).map((k) => k.toUpperCase())
  );
  const epHubConnected = epHubKeys.size > 0;
  const orphanedSupplies = epHubConnected
    ? filteredSupplies.filter((s) => !epHubKeys.has(s.catalogNo.trim().toUpperCase()))
    : [];

  return {
    morningHuddleCritical,
    dosDangerZone,
    velocitySpikes: velocitySpikes.sort((a, b) => b.spikeRatio - a.spikeRatio),
    fridayCliffItems,
    isLateWeek,
    heatMapDates,
    heatMapRows,
    staleBackorders,
    parDriftItems,
    expiringRunwayItems,
    expiringPullGroups,
    expiringPullTotalUnits,
    expiringPullTotalValue,
    stockedInstantAdds: stockedInstantAdds.sort((a, b) => b.date.localeCompare(a.date)),
    rgBundleMismatches,
    ghostLots,
    wasteEvents: wasteEvents.sort((a, b) => b.estCost - a.estCost),
    wasteTotals,
    unreturnedLoaners,
    totalInventoryValue,
    valuationByArea: Array.from(areaValMap.values()).sort((a, b) => b.totalValue - a.totalValue),
    valuationByManufacturer: Array.from(mfgValMap.values()).sort(
      (a, b) => b.totalValue - a.totalValue
    ),
    dormantStock: dormantStock.slice(0, 25),
    hygieneQueue,
    barcodeReadinessGaps,
    failedScanCount: analytics.failedScans.length,
    epHubConnected,
    orphanedSupplies,
  };
}