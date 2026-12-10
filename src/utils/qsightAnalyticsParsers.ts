import {
  Supply,
  SupplyLocation,
  QSightFileKind,
  InventorySnapshot,
  LotSummary,
  LotEntrySummary,
  DailyTransactionRollup,
  DailyItemTxMetrics,
  MonthlyUsageRollup,
  StockedInstantAddEvent,
  TransactionWasteEvent,
  PhysicianDayCluster,
  PhysicianTransactionEvent,
  LoanerActivityEvent,
  SmartFilePreview,
  UsagePacingRecord,
} from '../types/inventory';
import { readSpreadsheetFileAsCSV } from './inventoryLogic';
import { hashFingerprint } from './compression';
import { ArchivedTxRow } from './cloudArchive';

const MAX_ROLLING_DAYS = 90;
const MAX_ROLLING_MONTHS = 24;
const MAX_FINGERPRINTS = 100000;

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

export function parseQSightDate(raw?: string): string | undefined {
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

export function extractDateSpanFromCSV(
  csvText: string
): { min?: string; max?: string; rowCount: number } {
  const rows = parseCSVRows(csvText).filter((r) => r.some((c) => c.trim() !== ''));
  if (rows.length < 2) return { rowCount: 0 };

  const rawHeaders = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
  const dateCols = rawHeaders
    .map((h, idx) =>
      h.includes('date') && !h.includes('expiration') ? idx : -1
    )
    .filter((idx) => idx !== -1);

  if (dateCols.length === 0) return { rowCount: rows.length - 1 };

  let minDate: string | undefined;
  let maxDate: string | undefined;

  for (let i = 1; i < rows.length; i++) {
    for (const colIdx of dateCols) {
      const iso = parseQSightDate(rows[i][colIdx]);
      if (!iso) continue;
      if (!minDate || iso < minDate) minDate = iso;
      if (!maxDate || iso > maxDate) maxDate = iso;
    }
  }

  return { min: minDate, max: maxDate, rowCount: rows.length - 1 };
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
        summaryText = `${dataRowCount.toLocaleString()} catalog rows • Updates On-Hand, Par, Product Type & Qty on Order + saves today's snapshot`;
      } else if (kind === 'lot_expiration') {
        summaryText = `${dataRowCount.toLocaleString()} lot rows • Updates lot counts, expiration runway & unit prices`;
      } else if (kind === 'transaction_detail') {
        summaryText = `${dataRowCount.toLocaleString()} transaction rows • PHI-free 90d daily + 24m monthly rollup + Cloud Storage archive (gzipped)`;
      } else if (kind === 'usage_pacing') {
        summaryText = `${dataRowCount.toLocaleString()} pacing rows • Imports Product Type, Last Date Used On Patient & Total Usage`;
      } else if (kind === 'alias_sheet') {
        summaryText = `${dataRowCount.toLocaleString()} alias rows • Merges Standard Supply Names into existing catalog`;
      } else {
        warnings.push('Unrecognized headers — this file will be skipped.');
        summaryText = `${dataRowCount.toLocaleString()} rows • Unrecognized format`;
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
    const lastOrderDate = lastOrderIdx !== -1 ? parseQSightDate(cols[lastOrderIdx]) : undefined;
    const lastReceiptDate =
      lastReceiptIdx !== -1 ? parseQSightDate(cols[lastReceiptIdx]) : undefined;
    const dateFirstAdded =
      firstAddedIdx !== -1 ? parseQSightDate(cols[firstAddedIdx]) : undefined;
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
        lastOrderDate,
        lastReceiptDate,
        dateFirstAdded,
      };
    } else {
      const hadDate = Boolean(existing.lastDateUsed);
      const bestLastUsed =
        existing.lastDateUsed && lastDateUsed
          ? existing.lastDateUsed > lastDateUsed
            ? existing.lastDateUsed
            : lastDateUsed
          : existing.lastDateUsed || lastDateUsed;

      const bestLastOrder =
        existing.lastOrderDate && lastOrderDate
          ? existing.lastOrderDate > lastOrderDate
            ? existing.lastOrderDate
            : lastOrderDate
          : existing.lastOrderDate || lastOrderDate;

      const bestLastReceipt =
        existing.lastReceiptDate && lastReceiptDate
          ? existing.lastReceiptDate > lastReceiptDate
            ? existing.lastReceiptDate
            : lastReceiptDate
          : existing.lastReceiptDate || lastReceiptDate;

      const earliestFirstAdded =
        existing.dateFirstAdded && dateFirstAdded
          ? existing.dateFirstAdded < dateFirstAdded
            ? existing.dateFirstAdded
            : dateFirstAdded
          : existing.dateFirstAdded || dateFirstAdded;

      if (!hadDate && bestLastUsed) withLastUsedDate++;

      records[key] = {
        ...existing,
        productType: existing.productType || productType || undefined,
        unitPrice: existing.unitPrice ?? unitPrice,
        totalUsage: existing.totalUsage + totalUsage,
        lastDateUsed: bestLastUsed,
        lastOrderDate: bestLastOrder,
        lastReceiptDate: bestLastReceipt,
        dateFirstAdded: earliestFirstAdded,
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
    .slice(-30);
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

function parseQSightTimeAndTimestamp(
  dateIso: string,
  rawDate: string,
  rawTime?: string
): { time?: string; timestampMs?: number } {
  const combined = `${rawTime || ''} ${rawDate || ''}`.trim();
  // Match 12-hour or 24-hour clock times in combined Date+Time columns:
  // e.g. "12/7/2026 8:15:22 AM", "12/07/2026 08:15 PM", "2026-12-07 14:32:05",
  // "2026-12-07T08:15:22.000Z", "8:15 a.m."
  const timeMatch = combined.match(
    /(?:^|[\sT])(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(a\.?m\.?|p\.?m\.?)?(?:Z|[+-]\d{2}:?\d{2})?(?:\b|$)/i
  );
  if (!timeMatch) return {};

  let hours = parseInt(timeMatch[1], 10);
  const mins = parseInt(timeMatch[2], 10);
  const secs = timeMatch[3] ? parseInt(timeMatch[3], 10) : 0;
  const meridiemRaw = timeMatch[4]?.replace(/\./g, '').toUpperCase();

  if (meridiemRaw === 'PM' && hours < 12) hours += 12;
  if (meridiemRaw === 'AM' && hours === 12) hours = 0;

  if (hours < 0 || hours > 23 || mins < 0 || mins > 59 || secs < 0 || secs > 59) {
    return {};
  }

  const hh = String(hours).padStart(2, '0');
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  const timeStr = timeMatch[3] ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
  const dt = new Date(`${dateIso}T${hh}:${mm}:${ss}`);
  const timestampMs = !Number.isNaN(dt.getTime()) ? dt.getTime() : undefined;
  return { time: timeStr, timestampMs };
}

function isClinicalPhysicianTx(txLower: string): boolean {
  return (
    txLower === 'used - patient procedure' ||
    txLower === 'opened - attempted to use' ||
    txLower === 'discarded - damaged' ||
    txLower === 'opened - not used'
  );
}

export function parseTransactionDetailCSV(
  csvText: string,
  supplies: Supply[],
  locations: SupplyLocation[],
  lotSummaries: Record<string, LotSummary>,
  existingRollups: DailyTransactionRollup[],
  existingFingerprints: string[],
  existingMonthlyRollups: Record<string, MonthlyUsageRollup> = {}
): {
  rollups: DailyTransactionRollup[];
  monthlyRollups: Record<string, MonthlyUsageRollup>;
  monthlyArchiveRows: Record<string, ArchivedTxRow[]>;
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
      monthlyRollups: existingMonthlyRollups,
      monthlyArchiveRows: {},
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
  const dateIdx = findCol(rawHeaders, [
    'date/time',
    'transaction date/time',
    'date & time',
    'date',
    'transaction date',
    'tx date',
    'trans. date',
  ]);
  const timeIdx = findCol(rawHeaders, ['transaction time', 'scan time', 'time'], [dateIdx]);
  const catIdx = findCol(rawHeaders, ['catalog no.', 'catalog no', 'catalog']);
  const descIdx = findCol(rawHeaders, ['description']);
  const lotIdx = findCol(rawHeaders, ['lot no', 'lot']);
  const txTypeIdx = findCol(rawHeaders, ['transaction type']);
  const physicianIdx = findCol(rawHeaders, ['lead physician', 'physician']);
  const techIdx = findCol(
    rawHeaders,
    [
      'user name',
      'user full name',
      'user id',
      'user',
      'operator',
      'scanned by',
      'entered by',
      'performed by',
      'created by',
      'employee',
      'tech',
      'clinician',
      'staff',
    ],
    [physicianIdx]
  );
  const roomIdx = findCol(
    rawHeaders,
    ['procedure room', 'room', 'lab', 'sub-location', 'sublocation', 'location', 'dept location'],
    [dateIdx, catIdx, descIdx, txTypeIdx, physicianIdx, techIdx]
  );
  const qtyIdx = findCol(rawHeaders, ['quantity (ea)', 'quantity', 'qty']);
  const parIdx = findCol(rawHeaders, ['current par level', 'par level', 'par']);
  const postQtyIdx = findCol(rawHeaders, ['qty post-transaction', 'post-transaction']);
  const onOrderIdx = findCol(rawHeaders, ['qty on order', 'on order']);

  if (dateIdx === -1 || catIdx === -1 || txTypeIdx === -1 || qtyIdx === -1) {
    return {
      rollups: existingRollups,
      monthlyRollups: existingMonthlyRollups,
      monthlyArchiveRows: {},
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

  const fingerprintSet = new Set<string>();
  const normalizedExisting: string[] = [];
  for (const fp of existingFingerprints) {
    const compact = fp.includes('|') ? hashFingerprint(fp) : fp;
    if (!fingerprintSet.has(compact)) {
      fingerprintSet.add(compact);
      normalizedExisting.push(compact);
    }
  }
  const newFingerprints: string[] = [];
  const monthlyArchiveRows: Record<string, ArchivedTxRow[]> = {};

  const rollupByDate = new Map<string, DailyTransactionRollup>();
  const existingEventIdsByDate = new Map<string, Set<string>>();
  for (const r of existingRollups) {
    const clonedEvents = (r.physicianEvents || []).map((e) => ({ ...e }));
    rollupByDate.set(r.date, {
      ...r,
      items: { ...r.items },
      stockedInstantAdds: [...r.stockedInstantAdds],
      wasteEvents: [...r.wasteEvents],
      physicianClusters: r.physicianClusters.map((c) => ({
        ...c,
        catalogCounts: { ...c.catalogCounts },
      })),
      physicianEvents: clonedEvents,
      loanerEvents: [...r.loanerEvents],
    });
    existingEventIdsByDate.set(r.date, new Set(clonedEvents.map((e) => e.id)));
  }

  const monthlyMap = new Map<string, MonthlyUsageRollup>();
  Object.entries(existingMonthlyRollups || {}).forEach(([monthKey, m]) => {
    const clonedItems: MonthlyUsageRollup['items'] = {};
    Object.entries(m.items || {}).forEach(([k, v]) => {
      clonedItems[k] = { ...v };
    });
    const clonedDocs: MonthlyUsageRollup['physicians'] = {};
    Object.entries(m.physicians || {}).forEach(([docName, catMap]) => {
      clonedDocs[docName] = {};
      Object.entries(catMap || {}).forEach(([k, v]) => {
        clonedDocs[docName][k] = { ...v };
      });
    });
    monthlyMap.set(monthKey, {
      month: m.month || monthKey,
      items: clonedItems,
      physicians: clonedDocs,
    });
  });

  const recordMonthlyUsage = (
    monthKey: string,
    catKey: string,
    leadPhysician: string,
    usedDelta: number,
    attemptedDelta: number
  ) => {
    let mRollup = monthlyMap.get(monthKey);
    if (!mRollup) {
      mRollup = { month: monthKey, items: {}, physicians: {} };
      monthlyMap.set(monthKey, mRollup);
    }
    if (!mRollup.items[catKey]) {
      mRollup.items[catKey] = { used: 0, attempted: 0 };
    }
    mRollup.items[catKey].used += usedDelta;
    mRollup.items[catKey].attempted += attemptedDelta;

    if (leadPhysician) {
      if (!mRollup.physicians[leadPhysician]) {
        mRollup.physicians[leadPhysician] = {};
      }
      if (!mRollup.physicians[leadPhysician][catKey]) {
        mRollup.physicians[leadPhysician][catKey] = { used: 0, attempted: 0 };
      }
      mRollup.physicians[leadPhysician][catKey].used += usedDelta;
      mRollup.physicians[leadPhysician][catKey].attempted += attemptedDelta;
    }
  };

  const touchedDates = new Set<string>();
  let newRowsProcessed = 0;
  let duplicatesSkipped = 0;
  let stockedInstantAddsCount = 0;
  let wasteEventsCount = 0;

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i];
    const rawDate = (cols[dateIdx] || '').trim();
    const rawTime = timeIdx !== -1 ? (cols[timeIdx] || '').trim() : '';
    const catalogNo = (cols[catIdx] || '').trim();
    const txTypeRaw = (cols[txTypeIdx] || '').trim();

    if (!rawDate || !catalogNo || !txTypeRaw) continue;

    const dateIso = parseQSightDate(rawDate);
    if (!dateIso) continue;
    const monthKey = dateIso.slice(0, 7);

    const lotNo = lotIdx !== -1 ? (cols[lotIdx] || '').trim() : '';
    const qtyRaw = parseNumber(cols[qtyIdx]);
    const absQty = Math.abs(Math.round(qtyRaw)) || 1;
    const postQty = postQtyIdx !== -1 ? Math.round(parseNumber(cols[postQtyIdx])) : undefined;

    const rawFp = `${rawDate}|${catalogNo.toUpperCase()}|${lotNo}|${txTypeRaw}|${qtyRaw}|${postQty ?? ''}`;
    const fpHash = hashFingerprint(rawFp);

    const catKey = catalogNo.toUpperCase();
    const description = descIdx !== -1 ? (cols[descIdx] || '').trim() : catalogNo;
    const leadPhysician = physicianIdx !== -1 ? (cols[physicianIdx] || '').trim() : '';
    const techName = techIdx !== -1 ? (cols[techIdx] || '').trim() : '';
    const room = roomIdx !== -1 ? (cols[roomIdx] || '').trim() : '';
    const { time, timestampMs } = parseQSightTimeAndTimestamp(dateIso, rawDate, rawTime);
    const txLower = txTypeRaw.toLowerCase();

    const upsertPhysicianEvent = (rollup: DailyTransactionRollup): boolean => {
      if (!leadPhysician || !isClinicalPhysicianTx(txLower)) return false;
      if (!rollup.physicianEvents) rollup.physicianEvents = [];
      let evIdSet = existingEventIdsByDate.get(dateIso);
      if (!evIdSet) {
        evIdSet = new Set(rollup.physicianEvents.map((e) => e.id));
        existingEventIdsByDate.set(dateIso, evIdSet);
      }
      const evId = `tx-${fpHash}`;
      if (evIdSet.has(evId)) {
        // Enrich existing event in place if time, techName, or room was previously missing
        const existingEv = rollup.physicianEvents.find((e) => e.id === evId);
        if (existingEv) {
          let mutated = false;
          if (!existingEv.time && time) {
            existingEv.time = time;
            mutated = true;
          }
          if (existingEv.timestampMs === undefined && timestampMs !== undefined) {
            existingEv.timestampMs = timestampMs;
            mutated = true;
          }
          if (!existingEv.techName && techName) {
            existingEv.techName = techName;
            mutated = true;
          }
          if (!existingEv.room && room) {
            existingEv.room = room;
            mutated = true;
          }
          return mutated;
        }
        return false;
      }
      evIdSet.add(evId);
      const ev: PhysicianTransactionEvent = {
        id: evId,
        date: dateIso,
        ...(time ? { time } : {}),
        ...(timestampMs !== undefined ? { timestampMs } : {}),
        catalogNo: supplyByCat.get(catKey)?.catalogNo || catalogNo,
        description: description || supplyByCat.get(catKey)?.description || catalogNo,
        txType: txTypeRaw,
        qty: absQty,
        leadPhysician,
        ...(techName ? { techName } : {}),
        ...(room ? { room } : {}),
        ...(lotNo ? { lotNo } : {}),
      };
      rollup.physicianEvents.push(ev);
      return true;
    };

    const backfillInstantAddMetadata = (rollup: DailyTransactionRollup): boolean => {
      if (txLower !== 'add - instant add' || !rollup.stockedInstantAdds?.length) return false;
      const match = rollup.stockedInstantAdds.find(
        (ia) =>
          ia.catalogNo.trim().toUpperCase() === catKey &&
          ia.qty === absQty &&
          (ia.lotNo || '') === lotNo &&
          (!ia.time || !ia.techName || !ia.txType)
      );
      if (!match) return false;
      let mutated = false;
      if (!match.txType && txTypeRaw) {
        match.txType = txTypeRaw;
        mutated = true;
      }
      if (!match.time && time) {
        match.time = time;
        mutated = true;
      }
      if (match.timestampMs === undefined && timestampMs !== undefined) {
        match.timestampMs = timestampMs;
        mutated = true;
      }
      if (!match.techName && techName) {
        match.techName = techName;
        mutated = true;
      }
      if (!match.room && room) {
        match.room = room;
        mutated = true;
      }
      return mutated;
    };

    if (fingerprintSet.has(fpHash)) {
      // Non-destructively backfill timestamps, tech names & Instant-Add details on re-import
      const existingDay = rollupByDate.get(dateIso);
      if (existingDay) {
        const enrichedEvent = upsertPhysicianEvent(existingDay);
        const enrichedInstant = backfillInstantAddMetadata(existingDay);
        if (enrichedEvent || enrichedInstant) {
          touchedDates.add(dateIso);
        }
      }
      duplicatesSkipped++;
      continue;
    }

    fingerprintSet.add(fpHash);
    newFingerprints.push(fpHash);
    newRowsProcessed++;
    touchedDates.add(dateIso);

    const txPar = parIdx !== -1 ? parseNumber(cols[parIdx]) : 0;
    const txOnOrder = onOrderIdx !== -1 ? Math.round(parseNumber(cols[onOrderIdx])) : undefined;

    // Collect compact PHI-free row for Cloud Storage monthly archive
    if (!monthlyArchiveRows[monthKey]) {
      monthlyArchiveRows[monthKey] = [];
    }
    monthlyArchiveRows[monthKey].push({
      d: dateIso,
      ...(time ? { tm: time } : {}),
      c: catKey,
      ...(description && description !== catalogNo ? { ds: description.slice(0, 80) } : {}),
      q: absQty,
      t: txTypeRaw,
      ...(leadPhysician ? { p: leadPhysician } : {}),
      ...(techName ? { u: techName } : {}),
      ...(room ? { r: room } : {}),
      ...(lotNo ? { l: lotNo } : {}),
      f: fpHash,
    });

    let dayRollup = rollupByDate.get(dateIso);
    if (!dayRollup) {
      dayRollup = {
        date: dateIso,
        rowCount: 0,
        items: {},
        stockedInstantAdds: [],
        wasteEvents: [],
        physicianClusters: [],
        physicianEvents: [],
        loanerEvents: [],
      };
      rollupByDate.set(dateIso, dayRollup);
      existingEventIdsByDate.set(dateIso, new Set());
    }
    dayRollup.rowCount++;

    // Record granular physician transaction event for Hybrid Encounter Engine
    upsertPhysicianEvent(dayRollup);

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

    if (txLower === 'used - patient procedure') {
      metrics.used += absQty;
      recordMonthlyUsage(monthKey, catKey, leadPhysician, absQty, 0);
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
          ...(time ? { time } : {}),
          ...(timestampMs !== undefined ? { timestampMs } : {}),
          txType: txTypeRaw,
          ...(techName ? { techName } : {}),
          ...(room ? { room } : {}),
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
      recordMonthlyUsage(monthKey, catKey, leadPhysician, 0, absQty);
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

  const sortedMonthKeys = Array.from(monthlyMap.keys())
    .sort((a, b) => a.localeCompare(b))
    .slice(-MAX_ROLLING_MONTHS);
  const mergedMonthlyRollups: Record<string, MonthlyUsageRollup> = {};
  for (const mk of sortedMonthKeys) {
    mergedMonthlyRollups[mk] = monthlyMap.get(mk)!;
  }

  const mergedFingerprints = [...normalizedExisting, ...newFingerprints].slice(
    -MAX_FINGERPRINTS
  );

  return {
    rollups: mergedRollups,
    monthlyRollups: mergedMonthlyRollups,
    monthlyArchiveRows,
    seenFingerprints: mergedFingerprints,
    daysUpdated: touchedDates.size,
    newRowsProcessed,
    duplicatesSkipped,
    stockedInstantAddsCount,
    wasteEventsCount,
    errors,
  };
}