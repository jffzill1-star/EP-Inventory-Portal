import {
  Supply,
  SupplyLocation,
  QSightFileKind,
  InventorySnapshot,
  LotSummary,
  LotEntrySummary,
  DailyTransactionRollup,
  DailyItemTxMetrics,
  StockedInstantAddEvent,
  TransactionWasteEvent,
  PhysicianDayCluster,
  LoanerActivityEvent,
  SmartFilePreview,
  UsagePacingRecord,
} from '../types/inventory';
import { readSpreadsheetFileAsCSV } from './inventoryLogic';

const MAX_ROLLING_DAYS = 30;
const MAX_FINGERPRINTS = 8000;

function parseCSVRows(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (inQuotes && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      currentRow.push(cur);
      cur = '';
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && text[i + 1] === '\n') {
        i++;
      }
      currentRow.push(cur);
      rows.push(currentRow);
      currentRow = [];
      cur = '';
    } else {
      cur += char;
    }
  }

  if (cur.length > 0 || currentRow.length > 0) {
    currentRow.push(cur);
    rows.push(currentRow);
  }

  return rows;
}

function getCleanHeaders(rows: string[][]): string[] {
  if (rows.length === 0) return [];
  return rows[0]
    .map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase())
    .filter((h) => h !== '');
}

function findCol(headers: string[], candidates: string[], exclude: number[] = []): number {
  const lower = candidates.map((c) => c.toLowerCase());
  for (let i = 0; i < headers.length; i++) {
    if (exclude.includes(i)) continue;
    if (lower.includes(headers[i])) return i;
  }
  for (let i = 0; i < headers.length; i++) {
    if (exclude.includes(i)) continue;
    if (lower.some((c) => headers[i].includes(c))) return i;
  }
  return -1;
}

function parseNumber(raw?: string): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[$,\s]/g, '');
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseOptionalNumber(raw?: string): number | undefined {
  if (!raw || !raw.trim()) return undefined;
  const cleaned = raw.replace(/[$,\s]/g, '');
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

function formatISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getTodayDateString(): string {
  return formatISODate(new Date());
}

function parseQSightDate(raw?: string): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim();

  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  const usMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (usMatch) {
    const month = usMatch[1].padStart(2, '0');
    const day = usMatch[2].padStart(2, '0');
    const year = usMatch[3].length === 2 ? `20${usMatch[3]}` : usMatch[3];
    return `${year}-${month}-${day}`;
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return formatISODate(parsed);
  }
  return undefined;
}

export function isVirtualBundleCatalog(catalogNo: string, description?: string): boolean {
  const catUpper = (catalogNo || '').toUpperCase();
  const descUpper = (description || '').toUpperCase();
  return (
    catUpper.includes('PERPROC') ||
    catUpper.includes('PPPR') ||
    descUpper.includes('PER PROCEDURE') ||
    descUpper.includes('BUNDLE CHARGE')
  );
}

export function isDeviceOrLeadItem(
  catalogNo: string,
  description?: string,
  alias?: string,
  category?: string
): boolean {
  const combined = `${catalogNo || ''} ${description || ''} ${alias || ''} ${category || ''}`.toLowerCase();
  return (
    /\b(pacemaker|leadless|micra|aveir|icd|crt-?d|crt-?p|generator|ipg|pulse\s*generator|defibrillator|pacing\s*lead|lv\s*lead|cs\s*lead|ra\s*lead|rv\s*lead|device\s*lead|implantable\s*lead)\b/.test(
      combined
    ) || /\bleads?\b/.test(combined.replace(/\b(guidewire|sheath|catheter|introducer)\b/g, ''))
  );
}

export function detectQSightFileType(csvText: string): QSightFileKind {
  const rows = parseCSVRows(csvText).filter((r) => r.some((c) => c.trim() !== ''));
  if (rows.length < 2) return 'unknown';

  const headers = getCleanHeaders(rows);
  const has = (needle: string) => headers.some((h) => h.includes(needle));

  if (has('transaction type')) {
    return 'transaction_detail';
  }

  if (
    has('last date used on patient') ||
    (has('total usage') && (has('recommended par') || has('orders per week')))
  ) {
    return 'usage_pacing';
  }

  if (has('lot no') && has('expiration date')) {
    return 'lot_expiration';
  }

  if (
    (has('standard supply name') || has('cat/ref')) &&
    !has('quantity') &&
    !has('par level')
  ) {
    return 'alias_sheet';
  }

  if (
    (has('catalog no') || has('catalog')) &&
    (has('description') || has('quantity') || has('qty on order') || has('manufacturer'))
  ) {
    return 'main_inventory';
  }

  return 'unknown';
}

export async function inspectSmartFiles(files: File[]): Promise<SmartFilePreview[]> {
  const previews: SmartFilePreview[] = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const id = `${file.name}-${file.size}-${i}`;
    try {
      const csvText = await readSpreadsheetFileAsCSV(file);
      const rows = parseCSVRows(csvText).filter((r) => r.some((c) => c.trim() !== ''));
      const dataRowCount = Math.max(0, rows.length - 1);
      const kind = detectQSightFileType(csvText);

      const warnings: string[] = [];
      let summaryText = '';

      if (kind === 'main_inventory') {
        summaryText = `${dataRowCount} catalog rows • Updates On-Hand, Par, Product Type & Qty on Order + saves today's snapshot`;
      } else if (kind === 'lot_expiration') {
        summaryText = `${dataRowCount} lot rows • Updates lot counts, expiration runway & unit prices`;
      } else if (kind === 'transaction_detail') {
        summaryText = `${dataRowCount} transaction rows • PHI-free rollup (ignores Encounter Type & User Name, auto-deduplicates)`;
      } else if (kind === 'usage_pacing') {
        summaryText = `${dataRowCount} pacing rows • Imports Product Type, Last Date Used On Patient & Total Usage`;
      } else if (kind === 'alias_sheet') {
        summaryText = `${dataRowCount} alias rows • Merges Standard Supply Names into existing catalog`;
      } else {
        warnings.push('Unrecognized headers — this file will be skipped.');
        summaryText = `${dataRowCount} rows • Unrecognized format`;
      }

      previews.push({
        id,
        fileName: file.name,
        kind,
        csvText,
        rowCount: dataRowCount,
        summaryText,
        warnings,
      });
    } catch (err) {
      previews.push({
        id,
        fileName: file.name,
        kind: 'unknown',
        csvText: '',
        rowCount: 0,
        summaryText: 'Failed to read file',
        warnings: [err instanceof Error ? err.message : 'Unable to read spreadsheet'],
      });
    }
  }

  const order: Record<QSightFileKind, number> = {
    main_inventory: 1,
    lot_expiration: 2,
    transaction_detail: 3,
    usage_pacing: 4,
    alias_sheet: 5,
    unknown: 6,
  };

  return previews.sort((a, b) => order[a.kind] - order[b.kind]);
}

/**
 * Parses UsagePacing CSV (including Product Type, Last Date Used On Patient,
 * Total Usage, Recommended Par, and Current Price Each).
 */
export function parseUsagePacingCSV(csvText: string): {
  records: Record<string, UsagePacingRecord>;
  withLastUsedDate: number;
  errors: string[];
} {
  const rows = parseCSVRows(csvText).filter((r) => r.some((c) => c.trim() !== ''));
  const errors: string[] = [];

  if (rows.length < 2) {
    return {
      records: {},
      withLastUsedDate: 0,
      errors: ['Usage Pacing file contains no data rows.'],
    };
  }

  const rawHeaders = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
  const catIdx = findCol(rawHeaders, ['catalog no', 'catalog no.', 'catalog']);
  const typeIdx = findCol(rawHeaders, ['product type', 'category', 'product category']);
  const parIdx = findCol(rawHeaders, ['par level']);
  const totalUsageIdx = findCol(rawHeaders, ['total usage']);
  const recParIdx = findCol(rawHeaders, ['recommended par']);
  const invQtyIdx = findCol(rawHeaders, ['inventory qty.', 'inventory qty']);
  const priceIdx = findCol(rawHeaders, ['current price each', 'unit cost', 'price']);
  const lastUsedIdx = findCol(rawHeaders, ['last date used on patient', 'last date used']);
  const lastOrderIdx = findCol(rawHeaders, ['last order date']);
  const lastReceiptIdx = findCol(rawHeaders, ['last receipt date']);
  const firstAddedIdx = findCol(rawHeaders, ['date first added']);

  if (catIdx === -1) {
    return {
      records: {},
      withLastUsedDate: 0,
      errors: ['Usage Pacing file must include a "Catalog No" column.'],
    };
  }

  const records: Record<string, UsagePacingRecord> = {};
  let withLastUsedDate = 0;

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i];
    const rawCat = (cols[catIdx] || '').trim();
    if (!rawCat) continue;

    const cleanCat = rawCat.replace(/\s*\(DUPE\)\s*$/i, '').trim();
    const key = cleanCat.toUpperCase();
    if (!key) continue;

    const productType = typeIdx !== -1 && cols[typeIdx] ? cols[typeIdx].trim() : undefined;
    const lastDateUsed = lastUsedIdx !== -1 ? parseQSightDate(cols[lastUsedIdx]) : undefined;
    const totalUsage = totalUsageIdx !== -1 ? parseNumber(cols[totalUsageIdx]) : 0;
    const parsedPrice = priceIdx !== -1 ? parseOptionalNumber(cols[priceIdx]) : undefined;
    const unitPrice = parsedPrice !== undefined && parsedPrice > 0 ? parsedPrice : undefined;

    const existing = records[key];
    if (!existing) {
      if (lastDateUsed) withLastUsedDate++;
      records[key] = {
        catalogNo: cleanCat,
        productType: productType || undefined,
        parLevel: parIdx !== -1 ? parseOptionalNumber(cols[parIdx]) : undefined,
        totalUsage,
        recommendedPar: recParIdx !== -1 ? parseOptionalNumber(cols[recParIdx]) : undefined,
        inventoryQty: invQtyIdx !== -1 ? parseOptionalNumber(cols[invQtyIdx]) : undefined,
        unitPrice,
        lastDateUsed,
        lastOrderDate: lastOrderIdx !== -1 ? parseQSightDate(cols[lastOrderIdx]) : undefined,
        lastReceiptDate:
          lastReceiptIdx !== -1 ? parseQSightDate(cols[lastReceiptIdx]) : undefined,
        dateFirstAdded: firstAddedIdx !== -1 ? parseQSightDate(cols[firstAddedIdx]) : undefined,
      };
    } else {
      const hadDate = Boolean(existing.lastDateUsed);
      const bestLastUsed =
        existing.lastDateUsed && lastDateUsed
          ? existing.lastDateUsed > lastDateUsed
            ? existing.lastDateUsed
            : lastDateUsed
          : existing.lastDateUsed || lastDateUsed;

      if (!hadDate && bestLastUsed) withLastUsedDate++;

      records[key] = {
        ...existing,
        productType: existing.productType || productType || undefined,
        unitPrice: existing.unitPrice ?? unitPrice,
        totalUsage: existing.totalUsage + totalUsage,
        lastDateUsed: bestLastUsed,
        recommendedPar:
          existing.recommendedPar ??
          (recParIdx !== -1 ? parseOptionalNumber(cols[recParIdx]) : undefined),
      };
    }
  }

  return { records, withLastUsedDate, errors };
}

export function buildDailySnapshot(
  supplies: Supply[],
  dateStr: string = getTodayDateString()
): InventorySnapshot {
  const items: InventorySnapshot['items'] = {};

  for (const s of supplies) {
    const key = s.catalogNo.trim().toUpperCase();
    if (!key) continue;
    items[key] = {
      qty: s.quantityOnHand || 0,
      qtyOnOrder: s.quantityOnOrder || 0,
      ...(s.parLevel !== undefined ? { par: s.parLevel } : {}),
    };
  }

  return {
    date: dateStr,
    capturedAt: new Date().toISOString(),
    skuCount: Object.keys(items).length,
    items,
  };
}

export function mergeInventorySnapshots(
  existing: InventorySnapshot[],
  incoming: InventorySnapshot
): InventorySnapshot[] {
  const byDate = new Map<string, InventorySnapshot>();
  for (const snap of existing) {
    byDate.set(snap.date, snap);
  }
  byDate.set(incoming.date, incoming);

  return Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-MAX_ROLLING_DAYS);
}

export function parseLotExpirationCSV(csvText: string): {
  lotSummaries: Record<string, LotSummary>;
  expiring60dUnits: number;
  missingLotAlerts: number;
  errors: string[];
} {
  const rows = parseCSVRows(csvText).filter((r) => r.some((c) => c.trim() !== ''));
  const errors: string[] = [];

  if (rows.length < 2) {
    return {
      lotSummaries: {},
      expiring60dUnits: 0,
      missingLotAlerts: 0,
      errors: ['Lot/Expiration file contains no data rows.'],
    };
  }

  const rawHeaders = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
  const catIdx = findCol(rawHeaders, ['catalog no.', 'catalog no', 'catalog']);
  const descIdx = findCol(rawHeaders, ['description']);
  const lotIdx = findCol(rawHeaders, ['lot no', 'lot number', 'lot']);
  const expIdx = findCol(rawHeaders, ['expiration date', 'exp date', 'expiration']);
  const qtyIdx = findCol(rawHeaders, ['quantity (ea)', 'quantity', 'qty']);
  const priceIdx = findCol(rawHeaders, ['current price each', 'unit cost', 'price']);

  if (catIdx === -1 || lotIdx === -1 || expIdx === -1) {
    return {
      lotSummaries: {},
      expiring60dUnits: 0,
      missingLotAlerts: 0,
      errors: ['Lot file must include "Catalog No.", "Lot No", and "Expiration Date" columns.'],
    };
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const in30Days = new Date(today);
  in30Days.setDate(in30Days.getDate() + 30);
  const in60Days = new Date(today);
  in60Days.setDate(in60Days.getDate() + 60);

  const grouped = new Map<
    string,
    {
      catalogNo: string;
      description: string;
      totalLotQty: number;
      missingLotRows: number;
      unitPrice?: number;
      lots: LotEntrySummary[];
    }
  >();

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i];
    const catalogNo = (cols[catIdx] || '').trim();
    if (!catalogNo) continue;

    const key = catalogNo.toUpperCase();
    const description = descIdx !== -1 ? (cols[descIdx] || '').trim() : '';
    const lotNo = (cols[lotIdx] || '').trim();
    const expIso = parseQSightDate(cols[expIdx]);
    const qty = qtyIdx !== -1 ? Math.max(0, Math.round(parseNumber(cols[qtyIdx]))) : 0;
    const price = priceIdx !== -1 ? parseNumber(cols[priceIdx]) : 0;

    let bucket = grouped.get(key);
    if (!bucket) {
      bucket = {
        catalogNo,
        description,
        totalLotQty: 0,
        missingLotRows: 0,
        unitPrice: price > 0 ? price : undefined,
        lots: [],
      };
      grouped.set(key, bucket);
    }

    bucket.totalLotQty += qty;
    if (!bucket.description && description) bucket.description = description;
    if (bucket.unitPrice === undefined && price > 0) bucket.unitPrice = price;

    if (!lotNo || !expIso) {
      bucket.missingLotRows++;
    } else {
      bucket.lots.push({ lotNo, expirationDate: expIso, qty });
    }
  }

  const lotSummaries: Record<string, LotSummary> = {};
  let expiring60dUnits = 0;
  let missingLotAlerts = 0;

  grouped.forEach((b, key) => {
    const sortedLots = [...b.lots].sort((a, z) =>
      a.expirationDate.localeCompare(z.expirationDate)
    );

    let expiredQty = 0;
    let expiringWithin30DaysQty = 0;
    let expiringWithin60DaysQty = 0;

    for (const l of sortedLots) {
      const expDate = new Date(`${l.expirationDate}T00:00:00`);
      if (expDate < today) {
        expiredQty += l.qty;
      } else {
        if (expDate <= in30Days) expiringWithin30DaysQty += l.qty;
        if (expDate <= in60Days) expiringWithin60DaysQty += l.qty;
      }
    }

    const isVirtual = isVirtualBundleCatalog(b.catalogNo, b.description);
    expiring60dUnits += expiringWithin60DaysQty;
    if (b.missingLotRows > 0 && !isVirtual) {
      missingLotAlerts++;
    }

    lotSummaries[key] = {
      catalogNo: b.catalogNo,
      description: b.description,
      totalLotQty: b.totalLotQty,
      activeLotCount: sortedLots.length,
      missingLotRows: b.missingLotRows,
      isVirtualBundleSku: isVirtual,
      soonestExpiration: sortedLots[0]?.expirationDate,
      expiringWithin30DaysQty,
      expiringWithin60DaysQty,
      expiredQty,
      unitPrice: b.unitPrice,
      lots: sortedLots.slice(0, 8),
    };
  });

  return { lotSummaries, expiring60dUnits, missingLotAlerts, errors };
}

function createEmptyDailyMetrics(): DailyItemTxMetrics {
  return {
    used: 0,
    added: 0,
    instantAddStocked: 0,
    instantAddTrunk: 0,
    wasteOpenedNotUsed: 0,
    wasteAttempted: 0,
    wasteDamaged: 0,
    interDeptRemoved: 0,
    interDeptAdded: 0,
    loanedOut: 0,
    loanedReturned: 0,
  };
}

export function parseTransactionDetailCSV(
  csvText: string,
  supplies: Supply[],
  locations: SupplyLocation[],
  lotSummaries: Record<string, LotSummary>,
  existingRollups: DailyTransactionRollup[],
  existingFingerprints: string[]
): {
  rollups: DailyTransactionRollup[];
  seenFingerprints: string[];
  daysUpdated: number;
  newRowsProcessed: number;
  duplicatesSkipped: number;
  stockedInstantAddsCount: number;
  wasteEventsCount: number;
  errors: string[];
} {
  const rows = parseCSVRows(csvText).filter((r) => r.some((c) => c.trim() !== ''));
  const errors: string[] = [];

  if (rows.length < 2) {
    return {
      rollups: existingRollups,
      seenFingerprints: existingFingerprints,
      daysUpdated: 0,
      newRowsProcessed: 0,
      duplicatesSkipped: 0,
      stockedInstantAddsCount: 0,
      wasteEventsCount: 0,
      errors: ['Transaction Detail file contains no data rows.'],
    };
  }

  const rawHeaders = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
  const dateIdx = findCol(rawHeaders, ['date']);
  const catIdx = findCol(rawHeaders, ['catalog no.', 'catalog no', 'catalog']);
  const descIdx = findCol(rawHeaders, ['description']);
  const lotIdx = findCol(rawHeaders, ['lot no', 'lot']);
  const txTypeIdx = findCol(rawHeaders, ['transaction type']);
  const physicianIdx = findCol(rawHeaders, ['lead physician', 'physician']);
  const qtyIdx = findCol(rawHeaders, ['quantity (ea)', 'quantity', 'qty']);
  const parIdx = findCol(rawHeaders, ['current par level', 'par level', 'par']);
  const postQtyIdx = findCol(rawHeaders, ['qty post-transaction', 'post-transaction']);
  const onOrderIdx = findCol(rawHeaders, ['qty on order', 'on order']);

  if (dateIdx === -1 || catIdx === -1 || txTypeIdx === -1 || qtyIdx === -1) {
    return {
      rollups: existingRollups,
      seenFingerprints: existingFingerprints,
      daysUpdated: 0,
      newRowsProcessed: 0,
      duplicatesSkipped: 0,
      stockedInstantAddsCount: 0,
      wasteEventsCount: 0,
      errors: [
        'Transaction file must include "Date", "Catalog No.", "Transaction Type", and "Quantity (Ea)".',
      ],
    };
  }

  const mappedCatalogs = new Set(
    locations.filter((l) => l.active).map((l) => l.catalogNo.trim().toUpperCase())
  );
  const supplyByCat = new Map<string, Supply>();
  supplies.forEach((s) => supplyByCat.set(s.catalogNo.trim().toUpperCase(), s));

  const fingerprintSet = new Set<string>(existingFingerprints);
  const newFingerprints: string[] = [];

  const rollupByDate = new Map<string, DailyTransactionRollup>();
  for (const r of existingRollups) {
    rollupByDate.set(r.date, {
      ...r,
      items: { ...r.items },
      stockedInstantAdds: [...r.stockedInstantAdds],
      wasteEvents: [...r.wasteEvents],
      physicianClusters: r.physicianClusters.map((c) => ({
        ...c,
        catalogCounts: { ...c.catalogCounts },
      })),
      loanerEvents: [...r.loanerEvents],
    });
  }

  const touchedDates = new Set<string>();
  let newRowsProcessed = 0;
  let duplicatesSkipped = 0;
  let stockedInstantAddsCount = 0;
  let wasteEventsCount = 0;

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i];
    const rawDate = (cols[dateIdx] || '').trim();
    const catalogNo = (cols[catIdx] || '').trim();
    const txTypeRaw = (cols[txTypeIdx] || '').trim();

    if (!rawDate || !catalogNo || !txTypeRaw) continue;

    const dateIso = parseQSightDate(rawDate);
    if (!dateIso) continue;

    const lotNo = lotIdx !== -1 ? (cols[lotIdx] || '').trim() : '';
    const qtyRaw = parseNumber(cols[qtyIdx]);
    const absQty = Math.abs(Math.round(qtyRaw)) || 1;
    const postQty = postQtyIdx !== -1 ? Math.round(parseNumber(cols[postQtyIdx])) : undefined;

    const fp = `${rawDate}|${catalogNo.toUpperCase()}|${lotNo}|${txTypeRaw}|${qtyRaw}|${postQty ?? ''}`;
    if (fingerprintSet.has(fp)) {
      duplicatesSkipped++;
      continue;
    }

    fingerprintSet.add(fp);
    newFingerprints.push(fp);
    newRowsProcessed++;
    touchedDates.add(dateIso);

    let dayRollup = rollupByDate.get(dateIso);
    if (!dayRollup) {
      dayRollup = {
        date: dateIso,
        rowCount: 0,
        items: {},
        stockedInstantAdds: [],
        wasteEvents: [],
        physicianClusters: [],
        loanerEvents: [],
      };
      rollupByDate.set(dateIso, dayRollup);
    }
    dayRollup.rowCount++;

    const catKey = catalogNo.toUpperCase();
    const description = descIdx !== -1 ? (cols[descIdx] || '').trim() : catalogNo;
    const leadPhysician = physicianIdx !== -1 ? (cols[physicianIdx] || '').trim() : '';
    const txPar = parIdx !== -1 ? parseNumber(cols[parIdx]) : 0;
    const txOnOrder = onOrderIdx !== -1 ? Math.round(parseNumber(cols[onOrderIdx])) : undefined;

    const supply = supplyByCat.get(catKey);
    const unitPrice = supply?.unitCost ?? lotSummaries[catKey]?.unitPrice ?? 0;
    const effectivePar = txPar > 0 ? txPar : supply?.parLevel ?? 0;
    const isDeviceOrLead = isDeviceOrLeadItem(
      catalogNo,
      description || supply?.description,
      supply?.alias,
      supply?.category
    );
    const isStockedExceptionEligible =
      !isDeviceOrLead && (effectivePar > 0 || mappedCatalogs.has(catKey));

    if (!dayRollup.items[catKey]) {
      dayRollup.items[catKey] = createEmptyDailyMetrics();
    }
    const metrics = dayRollup.items[catKey];
    if (txOnOrder !== undefined) metrics.lastQtyOnOrder = txOnOrder;
    if (postQty !== undefined) metrics.lastQtyPostTx = postQty;

    const txLower = txTypeRaw.toLowerCase();

    if (txLower === 'used - patient procedure') {
      metrics.used += absQty;
      if (leadPhysician) {
        let cluster = dayRollup.physicianClusters.find(
          (c) => c.leadPhysician.toLowerCase() === leadPhysician.toLowerCase()
        );
        if (!cluster) {
          cluster = {
            date: dateIso,
            leadPhysician,
            catalogCounts: {},
          };
          dayRollup.physicianClusters.push(cluster);
        }
        cluster.catalogCounts[catKey] = (cluster.catalogCounts[catKey] || 0) + absQty;
      }
    } else if (txLower === 'add') {
      metrics.added += absQty;
    } else if (txLower === 'add - instant add') {
      if (isStockedExceptionEligible) {
        metrics.instantAddStocked += absQty;
        stockedInstantAddsCount++;
        dayRollup.stockedInstantAdds.push({
          date: dateIso,
          catalogNo,
          description,
          qty: absQty,
          parLevel: effectivePar,
          lotNo: lotNo || undefined,
        });
      } else {
        metrics.instantAddTrunk += absQty;
      }
    } else if (txLower === 'opened - not used') {
      metrics.wasteOpenedNotUsed += absQty;
      wasteEventsCount++;
      dayRollup.wasteEvents.push({
        date: dateIso,
        catalogNo,
        description,
        bucket: 'opened_not_used',
        qty: absQty,
        estCost: Number((absQty * unitPrice).toFixed(2)),
        leadPhysician: leadPhysician || undefined,
      });
    } else if (txLower === 'opened - attempted to use') {
      metrics.wasteAttempted += absQty;
      wasteEventsCount++;
      dayRollup.wasteEvents.push({
        date: dateIso,
        catalogNo,
        description,
        bucket: 'opened_attempted',
        qty: absQty,
        estCost: Number((absQty * unitPrice).toFixed(2)),
        leadPhysician: leadPhysician || undefined,
      });
    } else if (txLower === 'discarded - damaged') {
      metrics.wasteDamaged += absQty;
      wasteEventsCount++;
      dayRollup.wasteEvents.push({
        date: dateIso,
        catalogNo,
        description,
        bucket: 'discarded_damaged',
        qty: absQty,
        estCost: Number((absQty * unitPrice).toFixed(2)),
        leadPhysician: leadPhysician || undefined,
      });
    } else if (txLower === 'remove - inter-dept. charge') {
      metrics.interDeptRemoved += absQty;
    } else if (txLower === 'add - inter-dept. charge') {
      metrics.interDeptAdded += absQty;
    } else if (txLower === 'remove - loaned to dept./rep') {
      metrics.loanedOut += absQty;
      dayRollup.loanerEvents.push({
        date: dateIso,
        catalogNo,
        description,
        direction: 'out',
        qty: absQty,
      });
    } else if (txLower === 'add - return of loaned item') {
      metrics.loanedReturned += absQty;
      dayRollup.loanerEvents.push({
        date: dateIso,
        catalogNo,
        description,
        direction: 'returned',
        qty: absQty,
      });
    }
  }

  const mergedRollups = Array.from(rollupByDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-MAX_ROLLING_DAYS);

  const mergedFingerprints = [...existingFingerprints, ...newFingerprints].slice(
    -MAX_FINGERPRINTS
  );

  return {
    rollups: mergedRollups,
    seenFingerprints: mergedFingerprints,
    daysUpdated: touchedDates.size,
    newRowsProcessed,
    duplicatesSkipped,
    stockedInstantAddsCount,
    wasteEventsCount,
    errors,
  };
}