import { ref, uploadBytes, getBytes } from 'firebase/storage';
import { storage } from '../lib/firebase';
import { gzipString, gunzipToString } from './compression';

/**
 * Compact, PHI-free transaction row stored in Cloud Storage monthly archives.
 * Keys are shortened to minimize JSON & gzip payload size.
 */
export interface ArchivedTxRow {
  d: string; // ISO date (YYYY-MM-DD)
  tm?: string; // Time of day (HH:MM or HH:MM:SS)
  c: string; // Catalog No. (uppercase)
  ds?: string; // Description
  q: number; // Quantity (Ea)
  t: string; // Transaction Type
  p?: string; // Lead Physician
  u?: string; // Scanning Tech / User
  r?: string; // Room / Location
  l?: string; // Lot No
  f: string; // Fingerprint hash for deduplication
}

const ARCHIVE_PREFIX = 'archives/transactions';

/**
 * Downloads and decompresses a single month's raw transaction archive from Cloud Storage.
 * Returns an empty array if the month does not exist yet or Storage is unavailable.
 */
export async function fetchMonthlyArchiveFromCloud(
  month: string
): Promise<ArchivedTxRow[]> {
  if (!storage || !month) return [];
  try {
    const fileRef = ref(storage, `${ARCHIVE_PREFIX}/${month}.json.gz`);
    const buffer = await getBytes(fileRef);
    const json = await gunzipToString(new Uint8Array(buffer));
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as ArchivedTxRow[]) : [];
  } catch (err: any) {
    if (err?.code !== 'storage/object-not-found') {
      console.warn(`Cloud archive fetch skipped for ${month}:`, err?.code || err);
    }
    return [];
  }
}

/**
 * Merges newly parsed transaction rows into each month's gzipped Cloud Storage archive.
 * Runs asynchronously in the background after a CSV sync.
 */
export async function archiveMonthlyTransactionsToCloud(
  incomingByMonth: Record<string, ArchivedTxRow[]>
): Promise<{ monthsArchived: number; rowsArchived: number }> {
  if (!storage) return { monthsArchived: 0, rowsArchived: 0 };

  const entries = Object.entries(incomingByMonth).filter(([, rows]) => rows.length > 0);
  if (entries.length === 0) return { monthsArchived: 0, rowsArchived: 0 };

  let monthsArchived = 0;
  let rowsArchived = 0;

  for (const [month, newRows] of entries) {
    try {
      const existing = await fetchMonthlyArchiveFromCloud(month);
      const seen = new Set(existing.map((r) => r.f));
      const merged = [...existing];

      for (const row of newRows) {
        if (!seen.has(row.f)) {
          seen.add(row.f);
          merged.push(row);
        }
      }

      const json = JSON.stringify(merged);
      const compressed = await gzipString(json);
      const payload = compressed ?? new TextEncoder().encode(json);
      const fileRef = ref(storage, `${ARCHIVE_PREFIX}/${month}.json.gz`);

      await uploadBytes(fileRef, payload, {
        contentType: compressed ? 'application/gzip' : 'application/json',
        customMetadata: {
          month,
          rowCount: String(merged.length),
          updatedAt: new Date().toISOString(),
        },
      });

      monthsArchived++;
      rowsArchived += newRows.length;
    } catch (err) {
      console.warn(`Cloud archive upload skipped for ${month}:`, err);
    }
  }

  return { monthsArchived, rowsArchived };
}