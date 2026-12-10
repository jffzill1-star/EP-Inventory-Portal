import * as XLSX from 'xlsx';
import { Supply } from '../types/inventory';

// Static controlled vocabularies for Layers 1-4
export const DEFAULT_AREAS: string[] = [
  'Sterile Core',
  'Outer Core',
  'EP Supply Room 1',
  'EP Supply Room 2',
  'Lab 1',
  'Lab 2',
  'Lab 10',
  'Lab 11',
  'Lab 12',
  'Lab 12 Vestibule',
  'Lab 14',
  'Cath Lab Storage',
  'IR Suite Holding',
];

export const DEFAULT_SECTIONS: string[] = [
  'Left',
  'Center',
  'Right',
  'Top',
  'Bottom',
];

export const DEFAULT_STORAGE_TYPES: string[] = [
  'Shelf',
  'Drawer',
  'Hanger',
  'Bin',
  'Cabinet',
  'Hook',
  'Slot',
  'Rack',
];

export const DEFAULT_ASSET_TYPES: string[] = [
  'Cart',
  'Rack',
  'Cabinet',
  'Aisle',
  'Tower',
  'Refrigerator',
  'Hanger Stand',
];

export const COORDINATE_GRID: { id: string; label: string; row: 'Front' | 'Middle' | 'Back' }[] = [
  { id: 'A1', label: 'A1 (Front Left)', row: 'Front' },
  { id: 'A2', label: 'A2 (Front Center)', row: 'Front' },
  { id: 'A3', label: 'A3 (Front Right)', row: 'Front' },
  { id: 'B1', label: 'B1 (Mid Left)', row: 'Middle' },
  { id: 'B2', label: 'B2 (Mid Center)', row: 'Middle' },
  { id: 'B3', label: 'B3 (Mid Right)', row: 'Middle' },
  { id: 'C1', label: 'C1 (Back Left)', row: 'Back' },
  { id: 'C2', label: 'C2 (Back Center)', row: 'Back' },
  { id: 'C3', label: 'C3 (Back Right)', row: 'Back' },
];

export interface StockStatus {
  status: 'critical' | 'low' | 'adequate' | 'overstocked';
  label: string;
  badgeClass: string;
}

export function getStockStatus(qty: number, par?: number): StockStatus {
  if (qty <= 0) {
    return {
      status: 'critical',
      label: 'Out of Stock',
      badgeClass: 'bg-red-100 text-red-800 border-red-200',
    };
  }

  if (par === undefined || par <= 0) {
    return {
      status: 'adequate',
      label: 'In Stock',
      badgeClass: 'bg-green-100 text-green-800 border-green-200',
    };
  }

  if (qty < par * 0.5) {
    return {
      status: 'critical',
      label: 'Critically Low',
      badgeClass: 'bg-red-100 text-red-800 border-red-200',
    };
  }

  if (qty < par) {
    return {
      status: 'low',
      label: 'Low Stock',
      badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
    };
  }

  if (qty > par * 2) {
    return {
      status: 'overstocked',
      label: 'Overstocked',
      badgeClass: 'bg-blue-100 text-blue-800 border-blue-200',
    };
  }

  return {
    status: 'adequate',
    label: 'Adequate',
    badgeClass: 'bg-green-100 text-green-800 border-green-200',
  };
}

/**
 * Parses a date string (ISO or MM/DD/YYYY) to epoch ms, or null if missing/invalid.
 */
export function parseEventDateMs(dateStr?: string): number | null {
  if (!dateStr || !dateStr.trim()) return null;
  const trimmed = dateStr.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const d = new Date(
      Number(isoMatch[1]),
      Number(isoMatch[2]) - 1,
      Number(isoMatch[3])
    );
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
}

/**
 * Returns true if an item has not been used, ordered, or received within the last 365 days
 * (or has no recorded activity date across all three fields).
 */
export function isItemInactiveOver365Days(
  supply: Pick<Supply, 'lastUsedDate' | 'lastOrderDate' | 'lastReceiptDate'>,
  nowMs: number = Date.now()
): boolean {
  const candidates = [
    parseEventDateMs(supply.lastUsedDate),
    parseEventDateMs(supply.lastOrderDate),
    parseEventDateMs(supply.lastReceiptDate),
  ].filter((ms): ms is number => ms !== null);

  if (candidates.length === 0) {
    return true;
  }

  const mostRecentMs = Math.max(...candidates);
  const cutoffMs = nowMs - 365 * 24 * 60 * 60 * 1000;
  return mostRecentMs < cutoffMs;
}

/**
 * Evaluates the 365-day auto-archive rule across a supply list.
 * Items meeting the 365-day inactivity threshold are marked isArchived = true,
 * UNLESS they are protected (e.g., they have an active mapped storage location).
 */
export function applyAutoArchiveRule(
  list: Supply[],
  nowMs: number = Date.now(),
  protectedCatalogs?: Set<string>
): { nextSupplies: Supply[]; newlyArchivedCount: number; protectedSkippedCount: number } {
  let newlyArchivedCount = 0;
  let protectedSkippedCount = 0;
  const archivedAtIso = new Date(nowMs).toISOString();

  const nextSupplies = list.map((item) => {
    if (item.isArchived) return item;
    if (isItemInactiveOver365Days(item, nowMs)) {
      const catLower = item.catalogNo.trim().toLowerCase();
      const baseLower = normalizeCatalogBase(item.catalogNo).toLowerCase();
      if (
        protectedCatalogs &&
        (protectedCatalogs.has(catLower) || (baseLower && protectedCatalogs.has(baseLower)))
      ) {
        protectedSkippedCount++;
        return item;
      }
      newlyArchivedCount++;
      return {
        ...item,
        isArchived: true,
        archivedReason: 'auto_365d_inactive' as const,
        archivedAt: archivedAtIso,
      };
    }
    return item;
  });

  return { nextSupplies, newlyArchivedCount, protectedSkippedCount };
}

/**
 * Reads any uploaded .csv, .xlsx, or .xls File and converts it to CSV text in memory
 * so both QSight exports and Excel alias workbooks work seamlessly.
 */
export async function readSpreadsheetFileAsCSV(file: File): Promise<string> {
  const fileName = file.name.toLowerCase();

  if (fileName.endsWith('.xlsx') || fileName.endsWith('.xls')) {
    const arrayBuffer = await file.arrayBuffer();
    const workbook = XLSX.read(arrayBuffer, { type: 'array', cellDates: true });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new Error('Excel workbook contains no sheets.');
    }
    const worksheet = workbook.Sheets[firstSheetName];

    // Preserve full date+time values on Excel serial date cells before CSV conversion
    // (default sheet_to_csv follows Excel display formats like m/d/yy which silently drop clock times)
    for (const addr of Object.keys(worksheet)) {
      if (addr.startsWith('!')) continue;
      const cell = worksheet[addr];
      if (!cell || cell.t !== 'd' || !(cell.v instanceof Date) || Number.isNaN(cell.v.getTime())) {
        continue;
      }
      const d = cell.v;
      const y = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, '0');
      const dy = String(d.getDate()).padStart(2, '0');
      const hh = d.getHours();
      const mm = d.getMinutes();
      const ss = d.getSeconds();
      const formatted =
        hh !== 0 || mm !== 0 || ss !== 0
          ? `${y}-${mo}-${dy} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
          : `${y}-${mo}-${dy}`;
      cell.t = 's';
      cell.v = formatted;
      cell.w = formatted;
    }

    return XLSX.utils.sheet_to_csv(worksheet, { blankrows: false });
  }

  return await file.text();
}

/**
 * Combines multiple clinical aliases/nicknames for a single Catalog # without duplicates.
 */
export function mergeAliasStrings(existing?: string, incoming?: string): string | undefined {
  const parts = [
    ...(existing ? existing.split(/\s*\|\s*|\s*;\s*/) : []),
    ...(incoming ? incoming.split(/\s*\|\s*|\s*;\s*/) : []),
  ]
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) return undefined;

  const unique: string[] = [];
  const seenLower = new Set<string>();

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (!seenLower.has(lower)) {
      seenLower.add(lower);
      unique.push(part);
    }
  }

  return unique.join(' | ');
}

function mergeProductIds(existing?: string, incoming?: string): string | undefined {
  const tokens = [
    ...(existing ? existing.split(/[,;|/\s]+/) : []),
    ...(incoming ? incoming.split(/[,;|/\s]+/) : []),
  ]
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) return undefined;

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const tok of tokens) {
    const lower = tok.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      unique.push(tok);
    }
  }
  return unique.join(', ');
}

/**
 * Merges duplicate Supply records sharing the same catalogNo (case-insensitive)
 * so React lists never encounter duplicate keys and stock/GTINs are preserved.
 */
export function deduplicateSupplies(list: Supply[]): Supply[] {
  const byCatalog = new Map<string, Supply>();

  for (const item of list) {
    const cleanCat = (item.catalogNo || '').trim();
    if (!cleanCat) continue;
    const key = cleanCat.toLowerCase();
    const existing = byCatalog.get(key);

    if (!existing) {
      byCatalog.set(key, { ...item, catalogNo: cleanCat });
    } else {
      byCatalog.set(key, {
        ...existing,
        catalogNo: existing.catalogNo,
        description: existing.description || item.description,
        productId: mergeProductIds(existing.productId, item.productId),
        alias: mergeAliasStrings(existing.alias, item.alias),
        quantityOnHand: (existing.quantityOnHand || 0) + (item.quantityOnHand || 0),
        quantityOnOrder: (existing.quantityOnOrder || 0) + (item.quantityOnOrder || 0),
        parLevel:
          existing.parLevel !== undefined && item.parLevel !== undefined
            ? Math.max(existing.parLevel, item.parLevel)
            : existing.parLevel ?? item.parLevel,
        notes: existing.notes || item.notes,
        manufacturer: existing.manufacturer || item.manufacturer,
        category: existing.category || item.category,
        epicCdm: existing.epicCdm || item.epicCdm,
        unitCost: existing.unitCost ?? item.unitCost,
        department: existing.department || item.department,
        lastUsedDate:
          existing.lastUsedDate && item.lastUsedDate
            ? existing.lastUsedDate > item.lastUsedDate
              ? existing.lastUsedDate
              : item.lastUsedDate
            : existing.lastUsedDate || item.lastUsedDate,
        lastOrderDate:
          existing.lastOrderDate && item.lastOrderDate
            ? existing.lastOrderDate > item.lastOrderDate
              ? existing.lastOrderDate
              : item.lastOrderDate
            : existing.lastOrderDate || item.lastOrderDate,
        lastReceiptDate:
          existing.lastReceiptDate && item.lastReceiptDate
            ? existing.lastReceiptDate > item.lastReceiptDate
              ? existing.lastReceiptDate
              : item.lastReceiptDate
            : existing.lastReceiptDate || item.lastReceiptDate,
        dateFirstAdded:
          existing.dateFirstAdded && item.dateFirstAdded
            ? existing.dateFirstAdded < item.dateFirstAdded
              ? existing.dateFirstAdded
              : item.dateFirstAdded
            : existing.dateFirstAdded || item.dateFirstAdded,
        isArchived: Boolean(existing.isArchived && item.isArchived),
      });
    }
  }

  return Array.from(byCatalog.values());
}

/**
 * Strips GS1 symbology prefixes (]C1, ]d2, ]e0) and invisible ASCII control chars (\x1d).
 */
export function sanitizeRawBarcode(rawScan: string): string {
  return (rawScan || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/^(\]C1|\]d2|\]e0|\]Q3|\]J1)/i, '')
    .trim();
}

/**
 * Strips FDA GUDID / manufacturer packaging suffixes.
 */
export function normalizeCatalogBase(cat: string): string {
  return (cat || '')
    .trim()
    .replace(/\/[A-Za-z0-9]{1,3}$/, '')
    .replace(/-(?:S|ST|EA|BX|US|EU)$/i, '')
    .trim();
}

/**
 * Strict alphanumeric normalizer for matching hydrated GUDID/barcode CAT#s against QSight records.
 */
export function normalizeCatalogStrict(cat: string): string {
  return (cat || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export interface ParsedGS1UDI {
  gtin?: string;
  expirationDate?: string;
  rawExpiration?: string;
  lotNumber?: string;
  serialNumber?: string;
  rawCleaned: string;
}

export function parseGS1UDI(rawScan: string): ParsedGS1UDI {
  const cleaned = sanitizeRawBarcode(rawScan);
  const result: ParsedGS1UDI = { rawCleaned: cleaned };

  const formatExp = (yymmdd: string): string => {
    const yy = parseInt(yymmdd.slice(0, 2), 10);
    const mm = yymmdd.slice(2, 4);
    const dd = yymmdd.slice(4, 6);
    const dayStr = dd === '00' ? '28' : dd;
    return `20${yy.toString().padStart(2, '0')}-${mm}-${dayStr}`;
  };

  const parenGtin = cleaned.match(/\(01\)\s*(\d{14})/);
  if (parenGtin) {
    result.gtin = parenGtin[1];
    const parenExp = cleaned.match(/\(17\)\s*(\d{6})/);
    if (parenExp) {
      result.rawExpiration = parenExp[1];
      result.expirationDate = formatExp(parenExp[1]);
    }
    const parenLot = cleaned.match(/\(10\)\s*([^\(\)]+)/);
    if (parenLot) {
      result.lotNumber = parenLot[1].trim();
    }
    const parenSerial = cleaned.match(/\(21\)\s*([^\(\)]+)/);
    if (parenSerial) {
      result.serialNumber = parenSerial[1].trim();
    }
    return result;
  }

  const rawMatch = cleaned.match(/^01(\d{14})(.*)$/);
  if (rawMatch) {
    result.gtin = rawMatch[1];
    let remainder = rawMatch[2] || '';

    if (/^11\d{6}/.test(remainder)) {
      remainder = remainder.slice(8);
    }

    const expMatch = remainder.match(/^17(\d{6})(.*)$/);
    if (expMatch) {
      result.rawExpiration = expMatch[1];
      result.expirationDate = formatExp(expMatch[1]);
      remainder = expMatch[2] || '';
    }

    if (remainder.startsWith('10') && remainder.length > 2) {
      result.lotNumber = remainder.slice(2).trim();
    } else if (remainder.startsWith('21') && remainder.length > 2) {
      result.serialNumber = remainder.slice(2).trim();
    }

    return result;
  }

  if (/^\d{10,14}$/.test(cleaned)) {
    result.gtin = cleaned;
  }

  return result;
}

export function extractGTINFromUDI(rawScan: string): string | undefined {
  return parseGS1UDI(rawScan).gtin;
}

export function toCore12Digits(digits: string): string {
  const clean = digits.replace(/\D/g, '');
  if (clean.length === 14) {
    return clean.slice(1, 13);
  }
  if (clean.length === 13) {
    return clean.slice(0, 12);
  }
  if (clean.length === 12) {
    return clean;
  }
  if (clean.length === 11) {
    return clean.padStart(12, '0');
  }
  return clean;
}

export function scoreGTINMatch(scannedGtin: string, storedProductIdField?: string): number {
  if (!scannedGtin || !storedProductIdField) return 0;

  const scanDigits = scannedGtin.replace(/\D/g, '');
  if (scanDigits.length < 10) return 0;

  const scan14 = scanDigits.padStart(14, '0');
  const scanCore12 = toCore12Digits(scan14);

  const storedCandidates = storedProductIdField
    .split(/[,;|/\s]+/)
    .map((tok) => tok.replace(/\D/g, ''))
    .filter((tok) => tok.length >= 10);

  let bestScore = 0;

  for (const dbDigits of storedCandidates) {
    const db14 = dbDigits.padStart(14, '0');
    if (scan14 === db14) {
      return 14;
    }

    const dbCore12 = toCore12Digits(db14);
    if (scanCore12.length === 12 && dbCore12.length === 12 && scanCore12 === dbCore12) {
      bestScore = Math.max(bestScore, 12);
    }
  }

  return bestScore;
}

export function areGTINsEquivalent(scannedGtin: string, storedProductIdField?: string): boolean {
  return scoreGTINMatch(scannedGtin, storedProductIdField) >= 12;
}

export function guessManufacturerFromGTIN(supplies: Supply[], gtin?: string): string | undefined {
  if (!gtin) return undefined;
  const core12 = toCore12Digits(gtin);
  const companyPrefix7 = core12.slice(0, 7);
  const companyPrefix6 = core12.slice(0, 6);

  for (const s of supplies) {
    if (!s.productId || !s.manufacturer) continue;
    const tokens = s.productId.split(/[,;|/\s]+/);
    for (const tok of tokens) {
      const d = tok.replace(/\D/g, '');
      if (d.length >= 11) {
        const dbCore = toCore12Digits(d);
        if (dbCore.slice(0, 7) === companyPrefix7 || dbCore.slice(0, 6) === companyPrefix6) {
          return s.manufacturer;
        }
      }
    }
  }
  return undefined;
}

export function resolveScannedSupply(
  supplies: Supply[],
  rawScan: string
): {
  supply?: Supply;
  extractedGtin?: string;
  expirationDate?: string;
  lotNumber?: string;
  detectedManufacturer?: string;
  normalizedCode: string;
} {
  const parsedUdi = parseGS1UDI(rawScan);
  const cleaned = parsedUdi.rawCleaned;
  const extractedGtin = parsedUdi.gtin;

  if (extractedGtin) {
    let exact14Match: Supply | undefined;
    let exactCore12Match: Supply | undefined;

    for (const s of supplies) {
      const score = Math.max(
        scoreGTINMatch(extractedGtin, s.productId),
        scoreGTINMatch(extractedGtin, s.catalogNo)
      );
      if (score === 14) {
        exact14Match = s;
        break;
      }
      if (score === 12 && !exactCore12Match) {
        exactCore12Match = s;
      }
    }

    const matched = exact14Match || exactCore12Match;
    if (matched) {
      return {
        supply: matched,
        extractedGtin,
        expirationDate: parsedUdi.expirationDate,
        lotNumber: parsedUdi.lotNumber,
        detectedManufacturer: matched.manufacturer,
        normalizedCode: matched.catalogNo,
      };
    }
  }

  const strippedLabelPrefix = cleaned
    .replace(/^(?:ref|cat(?:alog)?(?:\s*no\.?)?|model|reorder)\s*[:#.]*\s*/i, '')
    .trim();
  const baseScan = normalizeCatalogBase(strippedLabelPrefix || cleaned);
  const strictScan = normalizeCatalogStrict(strippedLabelPrefix || cleaned);
  const strictBaseScan = normalizeCatalogStrict(baseScan);
  const noLeadingZerosScan = strictBaseScan.replace(/^0+/, '');

  const byCatalog = supplies.find((s) => {
    const sCat = s.catalogNo.trim();
    const sBase = normalizeCatalogBase(sCat);
    const sStrict = normalizeCatalogStrict(sCat);
    const sStrictBase = normalizeCatalogStrict(sBase);
    const sNoZeros = sStrictBase.replace(/^0+/, '');

    return (
      sCat.toLowerCase() === cleaned.toLowerCase() ||
      sCat.toLowerCase() === strippedLabelPrefix.toLowerCase() ||
      sBase.toLowerCase() === baseScan.toLowerCase() ||
      (strictScan.length >= 3 && sStrict === strictScan) ||
      (strictBaseScan.length >= 3 && sStrictBase === strictBaseScan) ||
      (noLeadingZerosScan.length >= 4 && sNoZeros === noLeadingZerosScan)
    );
  });

  if (byCatalog) {
    return {
      supply: byCatalog,
      extractedGtin,
      expirationDate: parsedUdi.expirationDate,
      lotNumber: parsedUdi.lotNumber,
      detectedManufacturer: byCatalog.manufacturer,
      normalizedCode: byCatalog.catalogNo,
    };
  }

  const ai240Match = cleaned.match(/\(240\)\s*([A-Za-z0-9\-_/]{3,24})/);
  if (ai240Match && ai240Match[1]) {
    const refCandidate = normalizeCatalogStrict(normalizeCatalogBase(ai240Match[1]));
    const byAi240 = supplies.find(
      (s) => normalizeCatalogStrict(normalizeCatalogBase(s.catalogNo)) === refCandidate
    );
    if (byAi240) {
      return {
        supply: byAi240,
        extractedGtin,
        expirationDate: parsedUdi.expirationDate,
        lotNumber: parsedUdi.lotNumber,
        detectedManufacturer: byAi240.manufacturer,
        normalizedCode: byAi240.catalogNo,
      };
    }
  }

  const detectedManufacturer = guessManufacturerFromGTIN(supplies, extractedGtin);

  return {
    extractedGtin,
    expirationDate: parsedUdi.expirationDate,
    lotNumber: parsedUdi.lotNumber,
    detectedManufacturer,
    normalizedCode: extractedGtin || baseScan,
  };
}

export function normalizeSearchText(input: string): string {
  return (input || '')
    .toLowerCase()
    .replace(/(\d)\.(\d)/g, '$1DECIMALPOINT$2')
    .replace(/(\d+)([a-z]+)/g, '$1 $2')
    .replace(/([a-z]+)(\d+)/g, '$1 $2')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/decimalpoint/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenMatchesBlob(
  token: string,
  spacedBlob: string,
  compactBlob: string,
  blobWords: string[]
): boolean {
  if (spacedBlob.includes(token) || compactBlob.includes(token)) {
    return true;
  }

  const cleanDigits = token.replace(/^0*\./, '').replace(/\./g, '');
  if (cleanDigits && /^\d+$/.test(cleanDigits) && cleanDigits.length >= 2) {
    if (spacedBlob.includes(cleanDigits) || compactBlob.includes(cleanDigits)) {
      return true;
    }
  }

  if (token === 'f' || token === 'fr' || token === 'french') {
    if (
      blobWords.includes('f') ||
      blobWords.includes('fr') ||
      blobWords.includes('french')
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Dynamic Tokenized & Spacing-Agnostic Supply Search:
 * Includes archived items so staff can still search historical/inactive supplies.
 */
export function searchSupplies(supplies: Supply[], rawQuery: string): Supply[] {
  const trimmedRaw = (rawQuery || '').trim();
  if (!trimmedRaw) return supplies;

  const queryLower = trimmedRaw.toLowerCase();
  const extractedGtin = extractGTINFromUDI(trimmedRaw);
  const sanitizedRef = normalizeCatalogBase(sanitizeRawBarcode(trimmedRaw))
    .toLowerCase()
    .replace(/^\(01\)/i, '')
    .replace(/^ref[:\s#]*/i, '')
    .replace(/^cat[:\s#]*/i, '')
    .trim();

  const normalizedQuery = normalizeSearchText(trimmedRaw);
  const queryTokens = normalizedQuery ? normalizedQuery.split(' ').filter(Boolean) : [];

  const scoredResults: { supply: Supply; score: number }[] = [];

  for (const s of supplies) {
    const catLower = s.catalogNo.toLowerCase();
    const catBaseLower = normalizeCatalogBase(s.catalogNo).toLowerCase();
    const pidLower = (s.productId || '').toLowerCase();

    let score = 0;

    if (extractedGtin && areGTINsEquivalent(extractedGtin, s.productId)) {
      score += 200;
    }

    const compactCat = normalizeCatalogStrict(catBaseLower);
    const compactSanitized = normalizeCatalogStrict(sanitizedRef);

    if (
      catLower === queryLower ||
      (sanitizedRef.length > 0 && catBaseLower === sanitizedRef) ||
      (compactSanitized.length >= 3 && compactCat === compactSanitized)
    ) {
      score += 150;
    } else if (
      (sanitizedRef.length > 0 && (catLower.includes(sanitizedRef) || pidLower.includes(sanitizedRef))) ||
      catLower.includes(queryLower) ||
      (pidLower && pidLower.includes(queryLower))
    ) {
      score += 80;
    }

    if (queryTokens.length > 0) {
      const normalizedDesc = normalizeSearchText(s.description);
      const compactDesc = normalizedDesc.replace(/\s+/g, '');
      const normalizedAlias = normalizeSearchText(s.alias || '');
      const compactAlias = normalizedAlias.replace(/\s+/g, '');

      const spacedBlob = normalizeSearchText(
        `${s.catalogNo} ${s.productId || ''} ${s.description} ${s.alias || ''} ${
          s.manufacturer || ''
        } ${s.category || ''} ${s.department || ''} ${s.epicCdm || ''} ${s.notes || ''}`
      );
      const compactBlob = spacedBlob.replace(/\s+/g, '');
      const blobWords = spacedBlob.split(' ');

      const allTokensMatch = queryTokens.every((token) =>
        tokenMatchesBlob(token, spacedBlob, compactBlob, blobWords)
      );

      if (allTokensMatch) {
        score += 40;

        for (const token of queryTokens) {
          if (blobWords.includes(token)) {
            score += 10;
          }
          if (
            normalizedDesc.includes(token) ||
            compactDesc.includes(token) ||
            normalizedAlias.includes(token) ||
            compactAlias.includes(token)
          ) {
            score += 6;
          }
        }

        if (
          normalizedDesc.startsWith(queryTokens[0]) ||
          compactDesc.startsWith(queryTokens[0]) ||
          normalizedAlias.startsWith(queryTokens[0]) ||
          compactAlias.startsWith(queryTokens[0])
        ) {
          score += 15;
        }
      }
    }

    if (score > 0) {
      scoredResults.push({ supply: s, score });
    }
  }

  return scoredResults
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.supply);
}

export function extractInfoFromOCR(rawText: string): {
  catalogNo?: string;
  productId?: string;
  suggestedName?: string;
  lot?: string;
  raw: string;
} {
  const text = rawText || '';
  let catalogNo: string | undefined;
  let productId: string | undefined;
  let lot: string | undefined;
  let suggestedName: string | undefined;

  const gtinMatch = text.match(/\(01\)\s*(\d{14})/);
  if (gtinMatch && gtinMatch[1]) {
    productId = gtinMatch[1];
  }

  const refMatch = text.match(
    /\b(?:REF|CAT(?:ALOG)?(?:\s*NO\.?)?|MODEL|REORDER)\b\s*[:#.]?\s*([A-Za-z0-9\-_/]{4,24})/i
  );
  if (refMatch && refMatch[1]) {
    catalogNo = normalizeCatalogBase(refMatch[1]);
  }

  const lotMatch = text.match(/\bLOT\b\s*[:#.]?\s*([A-Za-z0-9\-_]{3,16})/i);
  if (lotMatch && lotMatch[1]) {
    lot = lotMatch[1].trim();
  }

  if (!catalogNo) {
    const codeMatch = text.match(/\b([A-Z0-9]{5,20})\b/);
    if (codeMatch) {
      catalogNo = codeMatch[1];
    }
  }

  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length > 0) {
    const candidate = lines.find(
      (l) => !/^(ref|lot|cat|exp|date|mfg|sterile|\(01\))/i.test(l) && l.length > 3
    );
    if (candidate) {
      suggestedName = candidate;
    }
  }

  return {
    catalogNo,
    productId,
    suggestedName,
    lot,
    raw: text,
  };
}

function findHeaderColIndex(
  headers: string[],
  names: string[],
  exclude: number[] = []
): number {
  const lowerNames = names.map((n) => n.toLowerCase());
  for (let i = 0; i < headers.length; i++) {
    if (exclude.includes(i)) continue;
    if (lowerNames.includes(headers[i])) return i;
  }
  for (let i = 0; i < headers.length; i++) {
    if (exclude.includes(i)) continue;
    if (lowerNames.some((n) => headers[i].includes(n))) return i;
  }
  return -1;
}

export function parseAliasCSV(csvText: string): {
  entries: { catalogNo: string; alias: string }[];
  skippedRows: string[];
  errors: string[];
} {
  const rows = parseCSVRows(csvText).filter((row) => row.some((cell) => cell.trim() !== ''));
  const entries: { catalogNo: string; alias: string }[] = [];
  const skippedRows: string[] = [];
  const errors: string[] = [];

  if (rows.length < 2) {
    errors.push('Spreadsheet file contains no data rows.');
    return { entries, skippedRows, errors };
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());

  const catIdx = findHeaderColIndex(headers, [
    'cat/ref #',
    'cat/ref',
    'catalog no.',
    'catalog no',
    'catalog#',
    'cat #',
    'cat#',
    'ref',
  ]);
  const aliasIdx = findHeaderColIndex(
    headers,
    [
      'standard supply name',
      'standard name',
      'supply name',
      'alias',
      'nickname',
      'pick list name',
      'description alias',
      'name',
    ],
    catIdx !== -1 ? [catIdx] : []
  );

  if (catIdx === -1 || aliasIdx === -1) {
    errors.push(
      'File must include a Catalog column (e.g. "CAT/REF #" or "Catalog No.") and a Name/Alias column (e.g. "Standard Supply name" or "Alias").'
    );
    return { entries, skippedRows, errors };
  }

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i];
    const rawCat = (cols[catIdx] || '').trim();
    const rawAlias = (cols[aliasIdx] || '').trim();

    if (!rawCat && !rawAlias) continue;

    if (!rawCat) {
      skippedRows.push(`Row ${i + 1}: "${rawAlias}" is missing a CAT/REF #`);
      continue;
    }

    if (!rawAlias) {
      skippedRows.push(`Row ${i + 1}: CAT# "${rawCat}" is missing a Standard Supply name`);
      continue;
    }

    entries.push({ catalogNo: rawCat, alias: rawAlias });
  }

  return { entries, skippedRows, errors };
}

export function parseQSightCSV(csvText: string): { supplies: Supply[]; errors: string[] } {
  const rows = parseCSVRows(csvText).filter((row) => row.some((cell) => cell.trim() !== ''));
  const errors: string[] = [];
  const rawSupplies: Supply[] = [];

  if (rows.length < 2) {
    errors.push('File contains no data rows.');
    return { supplies: [], errors };
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());

  const catIdx = findHeaderColIndex(headers, [
    'catalog no.',
    'catalog no',
    'catalog',
    'catalog#',
    'cat/ref #',
    'ref',
  ]);
  const prodIdIdx = findHeaderColIndex(headers, ['product id', 'product_id', 'device identifier']);
  const gtinIdx = findHeaderColIndex(headers, ['gtin', 'udi', 'upn']);
  const aliasIdx = findHeaderColIndex(headers, [
    'description alias',
    'standard supply name',
    'alias',
    'secondary description',
    'brand name',
  ]);
  const descIdx = findHeaderColIndex(
    headers,
    ['description', 'item description', 'product name'],
    aliasIdx !== -1 ? [aliasIdx] : []
  );
  const orderIdx = findHeaderColIndex(headers, [
    'qty on order (ea)',
    'quantity on order',
    'on order',
    'qty on order',
  ]);
  const qtyIdx = findHeaderColIndex(
    headers,
    ['quantity (ea)', 'quantity', 'qty', 'on hand', 'quantity on hand'],
    orderIdx !== -1 ? [orderIdx] : []
  );
  const parIdx = findHeaderColIndex(headers, ['par level', 'par', 'par_level']);
  const notesIdx = findHeaderColIndex(headers, ['product notes', 'notes', 'comments']);
  const mfgIdx = findHeaderColIndex(headers, ['manufacturer', 'mfg', 'vendor']);
  const categoryIdx = findHeaderColIndex(headers, [
    'category',
    'product category',
    'product type',
    'class',
  ]);
  const cdmIdx = findHeaderColIndex(headers, ['epic cdm', 'cdm', 'charge code']);
  const costIdx = findHeaderColIndex(headers, ['unit cost', 'cost', 'price']);

  const effectiveDescIdx = descIdx !== -1 ? descIdx : aliasIdx;

  if (catIdx === -1 || effectiveDescIdx === -1) {
    errors.push(
      'File must include at minimum "Catalog No." (or "CAT/REF #") and "Description" (or "Standard Supply name") columns.'
    );
    return { supplies: [], errors };
  }

  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i];
    const catalogNo = (cols[catIdx] || '').trim();
    const description = (cols[effectiveDescIdx] || '').trim();

    if (!catalogNo || !description) {
      continue;
    }

    const rawProdId = prodIdIdx !== -1 && cols[prodIdIdx] ? cols[prodIdIdx].trim() : '';
    const rawGtin = gtinIdx !== -1 && cols[gtinIdx] ? cols[gtinIdx].trim() : '';
    const idSet = new Set<string>();
    if (rawProdId) idSet.add(extractGTINFromUDI(rawProdId) || rawProdId);
    if (rawGtin) idSet.add(extractGTINFromUDI(rawGtin) || rawGtin);
    const productId = idSet.size > 0 ? Array.from(idSet).join(', ') : undefined;

    const alias = aliasIdx !== -1 && cols[aliasIdx] ? cols[aliasIdx].trim() : undefined;
    const qtyRaw = qtyIdx !== -1 ? cols[qtyIdx] || '0' : '0';
    const parRaw = parIdx !== -1 ? cols[parIdx] || '' : '';
    const orderRaw = orderIdx !== -1 ? cols[orderIdx] || '0' : '0';
    const notes = notesIdx !== -1 && cols[notesIdx] ? cols[notesIdx].trim() : undefined;
    const manufacturer = mfgIdx !== -1 && cols[mfgIdx] ? cols[mfgIdx].trim() : undefined;
    const category = categoryIdx !== -1 && cols[categoryIdx] ? cols[categoryIdx].trim() : undefined;
    const epicCdm = cdmIdx !== -1 && cols[cdmIdx] ? cols[cdmIdx].trim() : undefined;
    const costRaw = costIdx !== -1 ? cols[costIdx] || '' : '';

    const quantityOnHand = parseInt(qtyRaw.replace(/[^0-9-]/g, ''), 10) || 0;
    const parLevel = parRaw ? parseInt(parRaw.replace(/[^0-9-]/g, ''), 10) : undefined;
    const quantityOnOrder = orderRaw ? parseInt(orderRaw.replace(/[^0-9-]/g, ''), 10) : 0;
    const parsedCost = costRaw ? parseFloat(costRaw.replace(/[^0-9.-]/g, '')) : undefined;

    rawSupplies.push({
      catalogNo,
      productId,
      description,
      alias,
      quantityOnHand,
      parLevel: parLevel !== undefined && !isNaN(parLevel) ? parLevel : undefined,
      quantityOnOrder: isNaN(quantityOnOrder) ? 0 : quantityOnOrder,
      notes,
      manufacturer,
      category,
      epicCdm,
      unitCost: parsedCost !== undefined && !isNaN(parsedCost) ? parsedCost : undefined,
      department: guessDepartment(description, alias, notes, category),
    });
  }

  return { supplies: deduplicateSupplies(rawSupplies), errors };
}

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

export function guessDepartment(
  desc: string,
  alias?: string,
  notes?: string,
  category?: string
): 'EP' | 'Cath Lab' | 'IR' | 'General' {
  const combined = `${desc} ${alias || ''} ${notes || ''} ${category || ''}`.toLowerCase();
  if (
    combined.includes('embolization') ||
    combined.includes('microcatheter') ||
    combined.includes('ir ') ||
    combined.includes('biliary')
  ) {
    return 'IR';
  }
  if (
    combined.includes('catheter') ||
    combined.includes('pacing') ||
    combined.includes('cryo') ||
    combined.includes('farawave') ||
    combined.includes('mapping') ||
    combined.includes('ablation') ||
    combined.includes('ep ') ||
    combined.includes('ice') ||
    combined.includes('deca') ||
    combined.includes('quad')
  ) {
    return 'EP';
  }
  if (
    combined.includes('coronary') ||
    combined.includes('stent') ||
    combined.includes('balloon') ||
    combined.includes('cath') ||
    combined.includes('guiding')
  ) {
    return 'Cath Lab';
  }
  return 'General';
}

export function exportSuppliesToCSV(supplies: Supply[]): string {
  const headers = [
    'Catalog No.',
    'Product ID',
    'Description',
    'Description Alias',
    'Quantity (Ea)',
    'Par Level',
    'Qty On Order (Ea)',
    'Product Notes',
    'Manufacturer',
    'Category',
    'Epic CDM',
    'Unit Cost [$]',
  ];

  const escapeCSV = (val?: string | number) => {
    if (val === undefined || val === null) return '""';
    const s = String(val).replace(/"/g, '""');
    return `"${s}"`;
  };

  const rows = supplies.map((s) =>
    [
      escapeCSV(s.catalogNo),
      escapeCSV(s.productId || ''),
      escapeCSV(s.description),
      escapeCSV(s.alias || ''),
      escapeCSV(s.quantityOnHand),
      escapeCSV(s.parLevel !== undefined ? s.parLevel : ''),
      escapeCSV(s.quantityOnOrder || 0),
      escapeCSV(s.notes || ''),
      escapeCSV(s.manufacturer || ''),
      escapeCSV(s.category || ''),
      escapeCSV(s.epicCdm || ''),
      escapeCSV(s.unitCost !== undefined ? s.unitCost.toFixed(2) : ''),
    ].join(',')
  );

  return [headers.join(','), ...rows].join('\n');
}