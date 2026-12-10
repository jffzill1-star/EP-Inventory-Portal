import {
  Asset,
  SupplyLocation,
  LocationAuditEvent,
  LocalStorageRecoveryPayload,
} from '../types/inventory';
import { INITIAL_ASSETS, INITIAL_LOCATIONS } from '../data/seedData';

export const UNSYNCED_OUTBOX_KEY = 'ep_portal_unsynced_outbox_v1';
export const LOCAL_RECOVERY_STORAGE_KEY = 'ep_portal_local_recovery_v1';

export interface UnsyncedLocalOutbox {
  locations: Record<string, SupplyLocation>;
  assets: Record<string, Asset>;
  updatedAt: string;
}

export function makeAssetOutboxKey(area: string, asset: string): string {
  return `${area.trim().toLowerCase()}::${asset.trim().toLowerCase()}`;
}

export function readUnsyncedOutbox(): UnsyncedLocalOutbox {
  try {
    const raw = localStorage.getItem(UNSYNCED_OUTBOX_KEY);
    if (!raw) {
      return { locations: {}, assets: {}, updatedAt: '' };
    }
    const parsed = JSON.parse(raw) as Partial<UnsyncedLocalOutbox>;
    return {
      locations:
        parsed.locations && typeof parsed.locations === 'object' ? parsed.locations : {},
      assets: parsed.assets && typeof parsed.assets === 'object' ? parsed.assets : {},
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return { locations: {}, assets: {}, updatedAt: '' };
  }
}

function writeUnsyncedOutbox(next: UnsyncedLocalOutbox): void {
  try {
    const isEmpty =
      Object.keys(next.locations).length === 0 && Object.keys(next.assets).length === 0;
    if (isEmpty) {
      localStorage.removeItem(UNSYNCED_OUTBOX_KEY);
    } else {
      localStorage.setItem(UNSYNCED_OUTBOX_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore localStorage quota restrictions
  }
}

export function recordOutboxLocation(loc: SupplyLocation): void {
  const current = readUnsyncedOutbox();
  current.locations[loc.id] = loc;
  current.updatedAt = new Date().toISOString();
  writeUnsyncedOutbox(current);
}

export function recordOutboxAsset(asset: Asset): void {
  const current = readUnsyncedOutbox();
  current.assets[makeAssetOutboxKey(asset.area, asset.asset)] = asset;
  current.updatedAt = new Date().toISOString();
  writeUnsyncedOutbox(current);
}

export function clearOutboxLocations(): void {
  const current = readUnsyncedOutbox();
  if (Object.keys(current.locations).length === 0) return;
  current.locations = {};
  current.updatedAt = new Date().toISOString();
  writeUnsyncedOutbox(current);
}

export function clearOutboxAssets(): void {
  const current = readUnsyncedOutbox();
  if (Object.keys(current.assets).length === 0) return;
  current.assets = {};
  current.updatedAt = new Date().toISOString();
  writeUnsyncedOutbox(current);
}

export function readStoredLocalRecovery(): LocalStorageRecoveryPayload | null {
  try {
    const raw = localStorage.getItem(LOCAL_RECOVERY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalStorageRecoveryPayload>;
    const locations = Array.isArray(parsed.locations) ? parsed.locations : [];
    const assets = Array.isArray(parsed.assets) ? parsed.assets : [];
    if (locations.length === 0 && assets.length === 0) return null;
    return {
      locations,
      assets,
      capturedAt:
        typeof parsed.capturedAt === 'string' ? parsed.capturedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function writeStoredLocalRecovery(payload: LocalStorageRecoveryPayload | null): void {
  try {
    if (!payload || (payload.locations.length === 0 && payload.assets.length === 0)) {
      localStorage.removeItem(LOCAL_RECOVERY_STORAGE_KEY);
    } else {
      localStorage.setItem(LOCAL_RECOVERY_STORAGE_KEY, JSON.stringify(payload));
    }
  } catch {
    // Ignore storage errors
  }
}

function locationSignature(loc: SupplyLocation): string {
  return [
    loc.catalogNo.trim().toLowerCase(),
    loc.area.trim().toLowerCase(),
    loc.asset.trim().toLowerCase(),
    (loc.section || '').trim().toLowerCase(),
    (loc.level || '').trim().toLowerCase(),
    (loc.coordinate || '').trim().toLowerCase(),
  ].join('|');
}

/**
 * Non-destructively merges unsynced Admin/Coordinator outbox creations into
 * incoming Firestore locations & assets without clobbering remote edits.
 */
export function mergeOutboxIntoRemote(
  remoteLocations: SupplyLocation[],
  remoteAssets: Asset[],
  outbox: UnsyncedLocalOutbox
): {
  nextLocations: SupplyLocation[];
  nextAssets: Asset[];
  recoveredLocations: SupplyLocation[];
  recoveredAssets: Asset[];
} {
  const nextLocations = [...remoteLocations];
  const recoveredLocations: SupplyLocation[] = [];

  for (const outLoc of Object.values(outbox.locations)) {
    const existingIdx = nextLocations.findIndex((l) => l.id === outLoc.id);
    if (existingIdx !== -1) {
      const remoteLoc = nextLocations[existingIdx];
      const remoteTs = remoteLoc.lastVerified ? Date.parse(remoteLoc.lastVerified) : 0;
      const outTs = outLoc.lastVerified ? Date.parse(outLoc.lastVerified) : Date.now();
      if (outTs > remoteTs) {
        nextLocations[existingIdx] = outLoc;
        recoveredLocations.push(outLoc);
      }
    } else {
      const sig = locationSignature(outLoc);
      const duplicateActive = nextLocations.some(
        (l) => l.active && locationSignature(l) === sig
      );
      if (!duplicateActive) {
        nextLocations.push(outLoc);
        recoveredLocations.push(outLoc);
      }
    }
  }

  const nextAssets = [...remoteAssets];
  const recoveredAssets: Asset[] = [];

  for (const outAsset of Object.values(outbox.assets)) {
    const outKey = makeAssetOutboxKey(outAsset.area, outAsset.asset);
    const existingIdx = nextAssets.findIndex(
      (a) => makeAssetOutboxKey(a.area, a.asset) === outKey
    );
    if (existingIdx === -1) {
      nextAssets.push(outAsset);
      recoveredAssets.push(outAsset);
    } else if (outAsset.active && !nextAssets[existingIdx].active) {
      nextAssets[existingIdx] = { ...nextAssets[existingIdx], active: true };
      recoveredAssets.push(outAsset);
    }
  }

  return { nextLocations, nextAssets, recoveredLocations, recoveredAssets };
}

const SEED_LOCATION_IDS = new Set(INITIAL_LOCATIONS.map((l) => l.id));
const SEED_ASSET_KEYS = new Set(INITIAL_ASSETS.map((a) => makeAssetOutboxKey(a.area, a.asset)));

/**
 * Compares a pre-sync localStorage snapshot captured BEFORE onSnapshot runs
 * against incoming Firestore data to detect any Admin/Coordinator local-only
 * locations or assets created before the outbox existed.
 */
export function extractPreSyncLocalDiffs(
  preSyncLocations: SupplyLocation[],
  preSyncAssets: Asset[],
  remoteLocations: SupplyLocation[],
  remoteAssets: Asset[]
): LocalStorageRecoveryPayload | null {
  const remoteLocIds = new Set(remoteLocations.map((l) => l.id));
  const remoteActiveSigs = new Set(
    remoteLocations.filter((l) => l.active).map((l) => locationSignature(l))
  );

  const missingLocations = preSyncLocations.filter((loc) => {
    if (!loc || !loc.active || !loc.id) return false;
    if (SEED_LOCATION_IDS.has(loc.id)) return false;
    if (remoteLocIds.has(loc.id)) return false;
    if (remoteActiveSigs.has(locationSignature(loc))) return false;
    return true;
  });

  const remoteAssetKeys = new Set(
    remoteAssets.map((a) => makeAssetOutboxKey(a.area, a.asset))
  );

  const missingAssets = preSyncAssets.filter((a) => {
    if (!a || !a.active || !a.area?.trim() || !a.asset?.trim()) return false;
    const key = makeAssetOutboxKey(a.area, a.asset);
    if (SEED_ASSET_KEYS.has(key)) return false;
    if (remoteAssetKeys.has(key)) return false;
    return true;
  });

  if (missingLocations.length === 0 && missingAssets.length === 0) {
    return null;
  }

  return {
    locations: missingLocations,
    assets: missingAssets,
    capturedAt: new Date().toISOString(),
  };
}

function escapeCsvCell(value: string | undefined | null): string {
  const str = String(value ?? '');
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildLocationAuditCsv(events: LocationAuditEvent[]): string {
  const headers = [
    'Timestamp',
    'Action',
    'User',
    'Role',
    'Catalog #',
    'Item Description',
    'Area',
    'Storage Unit',
    'Before',
    'After',
    'Details',
  ];

  const rows = events.map((ev) =>
    [
      ev.timestamp,
      ev.actionLabel,
      ev.actor,
      ev.userRole,
      ev.catalogNo || '',
      ev.description || '',
      ev.area || '',
      ev.asset || '',
      ev.beforeSummary || '',
      ev.afterSummary || '',
      ev.details,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [headers.join(','), ...rows].join('\n');
}
