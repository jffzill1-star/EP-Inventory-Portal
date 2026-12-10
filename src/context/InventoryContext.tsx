import React, { createContext, useContext, useState, useEffect, useMemo, useRef } from 'react';
import { doc, onSnapshot, setDoc, getDoc, updateDoc } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { useAuth } from './AuthContext';
import { registerPreReloadFlushHook } from '../utils/pwaCache';
import { formatDynamicAddress } from '../utils/locationFormatter';
import {
  readUnsyncedOutbox,
  recordOutboxLocation,
  recordOutboxAsset,
  clearOutboxLocations,
  clearOutboxAssets,
  readStoredLocalRecovery,
  writeStoredLocalRecovery,
  mergeOutboxIntoRemote,
  extractPreSyncLocalDiffs,
  buildLocationAuditCsv,
} from '../utils/localOutbox';
import {
  Supply,
  Asset,
  SupplyLocation,
  UserRole,
  FlagReviewItem,
  AuditLogEntry,
  AuditLogMeta,
  AuditItemDiff,
  LocationAuditAction,
  LocationAuditEvent,
  LocalStorageRecoveryPayload,
  CriticalityTier,
  LifecycleStatus,
  SubstituteLink,
  AnalyticsState,
  MonthlyUsageRollup,
  SmartFilePreview,
  SmartSyncResult,
  UsagePacingRecord,
} from '../types/inventory';
import {
  INITIAL_SUPPLIES,
  INITIAL_ASSETS,
  INITIAL_LOCATIONS,
} from '../data/seedData';
import {
  DEFAULT_AREAS,
  DEFAULT_SECTIONS,
  parseQSightCSV,
  parseAliasCSV,
  mergeAliasStrings,
  deduplicateSupplies,
  applyAutoArchiveRule,
  normalizeCatalogBase,
  guessDepartment,
  exportSuppliesToCSV,
  extractGTINFromUDI,
  areGTINsEquivalent,
} from '../utils/inventoryLogic';
import {
  buildDailySnapshot,
  mergeInventorySnapshots,
  parseLotExpirationCSV,
  parseTransactionDetailCSV,
  parseUsagePacingCSV,
  extractDateSpanFromCSV,
  getTodayDateString,
} from '../utils/qsightAnalyticsParsers';
import {
  buildCompressedFirestorePayload,
  parseCompressedFirestorePayload,
} from '../utils/compression';
import {
  archiveMonthlyTransactionsToCloud,
  ArchivedTxRow,
} from '../utils/cloudArchive';
import { sanitizeFloorMapLayout } from '../utils/floorMapBlueprint';

export type HierarchyCategory = 'areas' | 'sections' | 'storageTypes';

export type FloorMapDoorKind = 'single' | 'double' | 'sliding' | 'opening';
export type FloorMapDoorHingeSide = 'left' | 'right';
export type FloorMapDoorSwingDirection = 'out' | 'in';
export type FloorMapFixtureKind = 'cart' | 'rack' | 'aisle' | 'cabinet';
export type FloorMapRotationDeg = 0 | 90 | 180 | 270;

export interface FloorMapLabelPlacement {
  id: string;
  offsetX: number;
  offsetY: number;
  rotation: FloorMapRotationDeg;
}

export interface FloorMapFixture {
  id: string;
  kind: FloorMapFixtureKind;
  label: string;
  assetName?: string;
  offsetX: number;
  offsetY: number;
  w: number;
  h: number;
  rotation?: FloorMapRotationDeg;
  photoUrl?: string;
}

export interface FloorMapDoor {
  id: string;
  kind: FloorMapDoorKind;
  x: number;
  y: number;
  width: number;
  rotation: FloorMapRotationDeg;
  routable: boolean;
  hingeSide?: FloorMapDoorHingeSide;
  swingDirection?: FloorMapDoorSwingDirection;
  zoneA?: string;
  zoneB?: string;
  label?: string;
}

export interface FloorMapZoneLayout {
  x: number;
  y: number;
  w: number;
  h: number;
  shortLabel: string;
  color: string;
  shape?: 'rect' | 'u_shape' | 'l_shape';
  rotation?: FloorMapRotationDeg;
  uArmThickness?: number;
  hidden?: boolean;
  boxAligned?: boolean;
  parentArea?: string;
  shortCode?: string;
  microCode?: string;
  labels?: FloorMapLabelPlacement[];
  fixtures?: FloorMapFixture[];
  doors?: FloorMapDoor[];
}

export type FloorMapLayoutConfig = Record<string, FloorMapZoneLayout>;

export interface FullSystemSnapshot {
  version: number;
  exportedAt: string;
  supplies: Supply[];
  locations: SupplyLocation[];
  assets: Asset[];
  areas?: string[];
  sections?: string[];
  storageTypes?: string[];
  floorMapLayout?: FloorMapLayoutConfig;
  flaggedItems?: FlagReviewItem[];
  substituteLinks?: SubstituteLink[];
  analyticsState?: AnalyticsState;
}

const EMPTY_ANALYTICS_STATE: AnalyticsState = {
  snapshots: [],
  lotSummaries: {},
  transactionRollups: [],
  monthlyUsageRollups: {},
  seenTxFingerprints: [],
  usagePacing: {},
  failedScans: [],
  epHubMetadata: {},
};

const DEFAULT_POSITION_PREFIXES = ['P', 'H', 'Slot', 'Hook'];

export interface CloudWriteError {
  code: string;
  message: string;
  timestamp: string;
}

type MasterSliceKey =
  | 'supplies'
  | 'locations'
  | 'assets'
  | 'areas'
  | 'sections'
  | 'storageTypes'
  | 'floorMapLayout'
  | 'flaggedItems'
  | 'auditLogs'
  | 'substituteLinks';

const ALL_MASTER_SLICE_KEYS: MasterSliceKey[] = [
  'supplies',
  'locations',
  'assets',
  'areas',
  'sections',
  'storageTypes',
  'floorMapLayout',
  'flaggedItems',
  'auditLogs',
  'substituteLinks',
];

interface InventoryContextType {
  supplies: Supply[];
  locations: SupplyLocation[];
  assets: Asset[];
  areas: string[];
  sections: string[];
  storageTypes: string[];
  floorMapLayout: FloorMapLayoutConfig;
  updateFloorMapZone: (areaName: string, updates: Partial<FloorMapZoneLayout>) => void;
  setFloorMapLayout: React.Dispatch<React.SetStateAction<FloorMapLayoutConfig>>;
  activeRole: UserRole;
  setActiveRole: (role: UserRole) => void;
  flaggedItems: FlagReviewItem[];
  auditLogs: AuditLogEntry[];
  substituteLinks: SubstituteLink[];
  analyticsState: AnalyticsState;
  isSyncing: boolean;
  cloudConnected: boolean;
  cloudWriteError: CloudWriteError | null;
  hasPendingCloudWrite: boolean;
  retryCloudSync: () => Promise<boolean>;
  dismissCloudWriteError: () => void;
  locationAuditEvents: LocationAuditEvent[];
  localRecoveryItems: LocalStorageRecoveryPayload | null;
  syncLocalRecoveryToCloud: () => { locationsRestored: number; assetsRestored: number };
  dismissLocalRecovery: () => void;
  reactivateLocation: (id: string) => void;
  restoreAllMappedArchivedSupplies: () => number;
  exportLocationAuditCSV: () => void;
  quickAdjustQuantity: (catalogNo: string, delta: number) => void;
  updateSupply: (catalogNo: string, updates: Partial<Supply>) => void;
  setSupplyArchived: (
    catalogNo: string,
    archived: boolean,
    reason?: 'auto_365d_inactive' | 'manual_batch' | 'manual_item'
  ) => void;
  batchUpdateSupplies: (
    catalogNos: string[],
    action:
      | 'archive'
      | 'unarchive'
      | 'set_trunk_stock'
      | 'clear_trunk_stock'
      | 'set_research'
      | 'clear_research'
      | 'set_non_billable'
      | 'clear_non_billable'
      | 'set_no_location'
  ) => number;
  runAutoArchiveSweep: () => number;
  reassignGtin: (
    targetCatalogNo: string,
    rawGtinInput: string,
    flagId?: string
  ) => {
    success: boolean;
    normalizedGtin?: string;
    strippedFrom: string[];
    error?: string;
  };
  setSupplyCriticality: (catalogNo: string, tier: CriticalityTier) => void;
  toggleSupplyRgCritical: (catalogNo: string) => void;
  setSupplyLifecycle: (
    catalogNo: string,
    status: LifecycleStatus,
    meta?: { backorderEta?: string; backorderNote?: string; replacedByCatalogNo?: string }
  ) => void;
  addSupply: (newSupply: Supply) => void;
  flagSupply: (flag: Omit<FlagReviewItem, 'id' | 'submittedAt' | 'status'>) => void;
  resolveFlag: (id: string, resolutionNote?: string) => void;
  logFailedScan: (rawCode: string, extractedGtin?: string, linkedCatalogNo?: string) => void;
  addSubstituteLink: (
    link: Omit<SubstituteLink, 'id' | 'verifiedBy' | 'verifiedAt'>
  ) => SubstituteLink;
  removeSubstituteLink: (id: string) => void;
  addLocation: (loc: Omit<SupplyLocation, 'id'>) => SupplyLocation;
  modifyLocation: (id: string, updates: Partial<SupplyLocation>) => void;
  deactivateLocation: (id: string) => void;
  verifyLocation: (id: string, verifierName?: string) => void;
  setPrimaryLocation: (id: string) => void;
  moveLocationOrder: (id: string, direction: 'up' | 'down') => void;
  addAsset: (asset: Asset) => { success: boolean; error?: string };
  toggleAssetActive: (area: string, assetName: string) => void;
  renameAsset: (
    area: string,
    oldName: string,
    newName: string
  ) => { success: boolean; updatedLocations?: number; error?: string };
  moveAsset: (fromArea: string, assetName: string, toArea: string) => number;
  deleteAsset: (area: string, assetName: string) => number;
  sortAssetsAlphabetically: (direction?: 'asc' | 'desc', zoneFilter?: string) => void;
  moveAssetOrder: (
    area: string,
    assetName: string,
    direction: 'up' | 'down',
    zoneFilter?: string
  ) => void;
  addHierarchyOption: (
    category: HierarchyCategory,
    value: string
  ) => { success: boolean; error?: string };
  renameHierarchyOption: (
    category: HierarchyCategory,
    oldValue: string,
    newValue: string
  ) => { success: boolean; error?: string };
  removeHierarchyOption: (category: HierarchyCategory, value: string) => void;
  moveHierarchyOptionOrder: (
    category: HierarchyCategory,
    value: string,
    direction: 'up' | 'down'
  ) => void;
  wipeDatabase: () => void;
  resetToDefaults: () => void;
  importCSV: (
    csvText: string,
    mode: 'replace' | 'merge',
    fileName?: string
  ) => { added: number; updated: number; errors: string[] };
  importAliasesCSV: (
    csvText: string,
    fileName?: string
  ) => {
    matchedAndUpdated: number;
    createdNewItems: number;
    skippedRows: string[];
    errors: string[];
  };
  commitSmartFiles: (
    previews: SmartFilePreview[],
    mainInventoryMode: 'merge' | 'replace'
  ) => Promise<SmartSyncResult>;
  exportCSV: () => string;
  exportFullSnapshotJSON: () => string;
  importFullSnapshotJSON: (jsonText: string) => { success: boolean; error?: string };
  bulkEnrichFromGudid: () => Promise<{
    success: boolean;
    enrichedItems: number;
    newGtinsAdded: number;
    error?: string;
  }>;
  getLocationsForSupply: (catalogNo: string) => SupplyLocation[];
  getSuppliesForAsset: (
    area: string,
    asset: string
  ) => { supply: Supply; location: SupplyLocation }[];
}

const InventoryContext = createContext<InventoryContextType | null>(null);

const STORAGE_KEYS = {
  SUPPLIES: 'ep_portal_supplies_v1',
  LOCATIONS: 'ep_portal_locations_v1',
  ASSETS: 'ep_portal_assets_v1',
  AREAS: 'ep_portal_areas_v1',
  SECTIONS: 'ep_portal_sections_v1',
  STORAGE_TYPES: 'ep_portal_storage_types_v1',
  FLOOR_MAP: 'ep_portal_floor_map_v1',
  FLAGS: 'ep_portal_flags_v1',
  LOGS: 'ep_portal_logs_v1',
  SUBSTITUTES: 'ep_portal_substitutes_v1',
  ANALYTICS: 'ep_portal_analytics_v1',
  ANALYTICS_VERSIONS: 'ep_portal_analytics_versions_v1',
};

type AnalyticsSliceKey = 'analytics' | 'monthlyUsage' | 'txFingerprints' | 'usagePacing';
type BroadcastAnalyticsSlice = 'analytics' | 'monthlyUsage' | 'usagePacing';

interface AnalyticsVersionsMap {
  analytics?: string;
  monthlyUsage?: string;
  usagePacing?: string;
}

const MASTER_WRITE_DEBOUNCE_MS = 600;
const ANALYTICS_WRITE_DEBOUNCE_MS = 450;
const LOCATION_AUDIT_STORAGE_KEY = 'ep_portal_location_audit_v1';
const MAX_LOCATION_AUDIT_EVENTS = 1000;

function buildActiveMappedCatalogSet(locs: SupplyLocation[]): Set<string> {
  const set = new Set<string>();
  for (const loc of locs) {
    if (!loc.active || !loc.catalogNo) continue;
    const catLower = loc.catalogNo.trim().toLowerCase();
    if (catLower) set.add(catLower);
    const baseLower = normalizeCatalogBase(loc.catalogNo).toLowerCase();
    if (baseLower) set.add(baseLower);
  }
  return set;
}

function mergeLocationAuditLists(
  a: LocationAuditEvent[],
  b: LocationAuditEvent[]
): LocationAuditEvent[] {
  const byId = new Map<string, LocationAuditEvent>();
  for (const item of [...a, ...b]) {
    if (item && item.id) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values())
    .sort((x, y) => (y.timestamp || '').localeCompare(x.timestamp || ''))
    .slice(0, MAX_LOCATION_AUDIT_EVENTS);
}

function formatCloudWriteError(err: unknown): CloudWriteError {
  const code = String((err as { code?: unknown })?.code || 'unknown');
  const rawMessage = String((err as { message?: unknown })?.message || '');
  const lowerMsg = rawMessage.toLowerCase();

  let message = 'Unable to save changes to the cloud database. Tap Retry Save to try again.';
  if (code === 'permission-denied') {
    message =
      'Cloud save was blocked by Firestore permissions. Your changes are only stored on this device until permissions are updated.';
  } else if (
    code === 'invalid-argument' ||
    lowerMsg.includes('maximum allowed size') ||
    lowerMsg.includes('exceeds') ||
    lowerMsg.includes('too large')
  ) {
    message =
      'Cloud save failed because the portal master document exceeded Firestore’s 1 MB document limit.';
  } else if (code === 'unavailable' || code === 'deadline-exceeded') {
    message =
      'Could not reach the cloud database. Check your network connection and tap Retry Save.';
  } else if (rawMessage) {
    message = `Cloud save failed (${code}): ${rawMessage}`;
  }

  return {
    code,
    message,
    timestamp: new Date().toISOString(),
  };
}

const INITIAL_SUB_ZONES = [
  ...DEFAULT_SECTIONS,
  'Left Door',
  'Right Door',
  'Exterior Side',
];

function sortAssetListAlpha(list: Asset[], direction: 'asc' | 'desc' = 'asc'): Asset[] {
  const mult = direction === 'asc' ? 1 : -1;
  return [...list].sort((a, b) => {
    const areaCmp = a.area.localeCompare(b.area, undefined, { sensitivity: 'base' });
    if (areaCmp !== 0) return areaCmp * mult;
    return a.asset.localeCompare(b.asset, undefined, { sensitivity: 'base', numeric: true }) * mult;
  });
}

function stripUndefined<T>(data: T): T {
  return JSON.parse(JSON.stringify(data));
}

function mergeProductIdStrings(existing?: string, incoming?: string): string | undefined {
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

export const InventoryProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, role: authRole } = useAuth();

  const [supplies, setSupplies] = useState<Supply[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.SUPPLIES);
      return saved ? deduplicateSupplies(JSON.parse(saved)) : INITIAL_SUPPLIES;
    } catch {
      return INITIAL_SUPPLIES;
    }
  });

  const [locations, setLocations] = useState<SupplyLocation[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.LOCATIONS);
      return saved ? JSON.parse(saved) : INITIAL_LOCATIONS;
    } catch {
      return INITIAL_LOCATIONS;
    }
  });

  const [assets, setAssets] = useState<Asset[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.ASSETS);
      return saved ? JSON.parse(saved) : sortAssetListAlpha(INITIAL_ASSETS, 'asc');
    } catch {
      return sortAssetListAlpha(INITIAL_ASSETS, 'asc');
    }
  });

  const [areas, setAreas] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.AREAS);
      const parsed = saved ? JSON.parse(saved) : null;
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_AREAS;
    } catch {
      return DEFAULT_AREAS;
    }
  });

  const [sections, setSections] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.SECTIONS);
      const parsed = saved ? JSON.parse(saved) : null;
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : INITIAL_SUB_ZONES;
    } catch {
      return INITIAL_SUB_ZONES;
    }
  });

  const [storageTypes, setStorageTypes] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.STORAGE_TYPES);
      const parsed = saved ? JSON.parse(saved) : null;
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_POSITION_PREFIXES;
    } catch {
      return DEFAULT_POSITION_PREFIXES;
    }
  });

  const [floorMapLayout, setFloorMapLayout] = useState<FloorMapLayoutConfig>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.FLOOR_MAP);
      return saved ? sanitizeFloorMapLayout(JSON.parse(saved) as FloorMapLayoutConfig) : {};
    } catch {
      return {};
    }
  });

  const [substituteLinks, setSubstituteLinks] = useState<SubstituteLink[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.SUBSTITUTES);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [analyticsState, setAnalyticsState] = useState<AnalyticsState>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.ANALYTICS);
      if (!saved) return EMPTY_ANALYTICS_STATE;
      const parsed = JSON.parse(saved) as Partial<AnalyticsState>;
      return {
        ...EMPTY_ANALYTICS_STATE,
        ...parsed,
      };
    } catch {
      return EMPTY_ANALYTICS_STATE;
    }
  });

  const [roleOverride, setRoleOverride] = useState<UserRole | null>(null);
  const activeRole: UserRole =
    authRole === 'Administrator' && roleOverride ? roleOverride : authRole;

  useEffect(() => {
    setRoleOverride(null);
  }, [authRole, user?.uid]);

  const [flaggedItems, setFlaggedItems] = useState<FlagReviewItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.FLAGS);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.LOGS);
      return saved
        ? JSON.parse(saved)
        : [
            {
              id: 'log-init',
              timestamp: new Date().toISOString(),
              action: 'System Initialized',
              userRole: 'Administrator',
              details: 'Loaded clinical supply catalog & storage units.',
            },
          ];
    } catch {
      return [];
    }
  });

  const [isSyncing, setIsSyncing] = useState(false);
  const [cloudConnected, setCloudConnected] = useState(false);
  const [cloudWriteError, setCloudWriteError] = useState<CloudWriteError | null>(null);
  const [hasPendingCloudWrite, setHasPendingCloudWrite] = useState(false);
  const [locationAuditEvents, setLocationAuditEvents] = useState<LocationAuditEvent[]>(() => {
    try {
      const saved = localStorage.getItem(LOCATION_AUDIT_STORAGE_KEY);
      return saved ? (JSON.parse(saved) as LocationAuditEvent[]) : [];
    } catch {
      return [];
    }
  });
  const [localRecoveryItems, setLocalRecoveryItems] = useState<LocalStorageRecoveryPayload | null>(
    () => readStoredLocalRecovery()
  );

  // Capture pre-sync localStorage snapshot ONCE synchronously on mount BEFORE onSnapshot can overwrite localStorage
  const preSyncLocalSnapshotRef = useRef<{
    locations: SupplyLocation[];
    assets: Asset[];
  }>({
    locations: (() => {
      try {
        const raw = localStorage.getItem(STORAGE_KEYS.LOCATIONS);
        return raw ? (JSON.parse(raw) as SupplyLocation[]) : [];
      } catch {
        return [];
      }
    })(),
    assets: (() => {
      try {
        const raw = localStorage.getItem(STORAGE_KEYS.ASSETS);
        return raw ? (JSON.parse(raw) as Asset[]) : [];
      } catch {
        return [];
      }
    })(),
  });
  const firstRemoteSyncHandledRef = useRef(false);
  const locationAuditHydratedRef = useRef(false);
  const locationAuditDirtyRef = useRef(false);
  const latestLocationAuditRef = useRef<LocationAuditEvent[]>(locationAuditEvents);
  latestLocationAuditRef.current = locationAuditEvents;

  const initialHydrationDoneRef = useRef(false);
  const masterDocExistsRef = useRef(false);
  const analyticsHydratedRef = useRef(false);
  const seededMasterRef = useRef(false);
  const legacyAnalyticsCheckedRef = useRef(false);
  const txFingerprintsLoadedRef = useRef(false);
  const dirtyMasterSlicesRef = useRef<Set<MasterSliceKey>>(new Set());
  const inFlightMasterSlicesRef = useRef<Set<MasterSliceKey>>(new Set());
  const lastRemoteSlicesRef = useRef<Partial<Record<MasterSliceKey, unknown>>>({});
  const prevMasterSlicesRef = useRef<Record<MasterSliceKey, unknown>>({
    supplies,
    locations,
    assets,
    areas,
    sections,
    storageTypes,
    floorMapLayout,
    flaggedItems,
    auditLogs,
    substituteLinks,
  });
  const latestMasterSlicesRef = useRef<Record<MasterSliceKey, unknown>>(
    prevMasterSlicesRef.current
  );
  latestMasterSlicesRef.current = {
    supplies,
    locations,
    assets,
    areas,
    sections,
    storageTypes,
    floorMapLayout,
    flaggedItems,
    auditLogs,
    substituteLinks,
  };
  const authRoleRef = useRef<UserRole>(authRole);
  authRoleRef.current = authRole;
  const dirtyAnalyticsSlicesRef = useRef<Set<AnalyticsSliceKey>>(new Set());
  const localAnalyticsVersionsRef = useRef<AnalyticsVersionsMap>((() => {
    try {
      if (!localStorage.getItem(STORAGE_KEYS.ANALYTICS)) return {};
      const saved = localStorage.getItem(STORAGE_KEYS.ANALYTICS_VERSIONS);
      return saved ? (JSON.parse(saved) as AnalyticsVersionsMap) : {};
    } catch {
      return {};
    }
  })());
  const analyticsVersionsStateRef = useRef<AnalyticsVersionsMap>({
    ...localAnalyticsVersionsRef.current,
  });
  const masterWriteTimerRef = useRef<number | null>(null);
  const flushPendingMasterWriteRef = useRef<() => Promise<boolean>>(async () => true);
  const clientInstanceIdRef = useRef(
    `client-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  );

  const persistLocalAnalyticsVersions = (next: AnalyticsVersionsMap) => {
    localAnalyticsVersionsRef.current = next;
    try {
      localStorage.setItem(STORAGE_KEYS.ANALYTICS_VERSIONS, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const markAnalyticsDirty = (...slices: AnalyticsSliceKey[]) => {
    slices.forEach((slice) => dirtyAnalyticsSlicesRef.current.add(slice));
  };

  const fetchAnalyticsSlice = async (
    slice: BroadcastAnalyticsSlice,
    expectedVersion?: string,
    isCancelledFn?: () => boolean
  ) => {
    if (!isFirebaseConfigured || !db) return;
    try {
      const snap = await getDoc(doc(db, 'portalState', slice));
      if (isCancelledFn?.() || !snap.exists()) {
        if (expectedVersion) {
          persistLocalAnalyticsVersions({
            ...localAnalyticsVersionsRef.current,
            [slice]: expectedVersion,
          });
        }
        return;
      }

      const data = snap.data();
      const resolvedVersion =
        expectedVersion || (typeof data.updatedAt === 'string' ? data.updatedAt : undefined);

      if (slice === 'analytics') {
        const parsedCore =
          (await parseCompressedFirestorePayload<Partial<AnalyticsState>>(data)) ||
          (data as Partial<AnalyticsState>);
        if (isCancelledFn?.()) return;

        setAnalyticsState((prev) => ({
          ...prev,
          snapshots: Array.isArray(parsedCore.snapshots) ? parsedCore.snapshots : prev.snapshots,
          lotSummaries: parsedCore.lotSummaries || prev.lotSummaries,
          lotLastSyncedAt: parsedCore.lotLastSyncedAt || prev.lotLastSyncedAt,
          transactionRollups: Array.isArray(parsedCore.transactionRollups)
            ? parsedCore.transactionRollups
            : prev.transactionRollups,
          monthlyUsageRollups:
            parsedCore.monthlyUsageRollups &&
            Object.keys(parsedCore.monthlyUsageRollups).length > 0 &&
            Object.keys(prev.monthlyUsageRollups || {}).length === 0
              ? parsedCore.monthlyUsageRollups
              : prev.monthlyUsageRollups,
          seenTxFingerprints:
            Array.isArray(parsedCore.seenTxFingerprints) &&
            parsedCore.seenTxFingerprints.length > 0 &&
            prev.seenTxFingerprints.length === 0
              ? parsedCore.seenTxFingerprints
              : prev.seenTxFingerprints,
          txLastSyncedAt: parsedCore.txLastSyncedAt || prev.txLastSyncedAt,
          failedScans: Array.isArray(parsedCore.failedScans)
            ? parsedCore.failedScans
            : prev.failedScans,
          epHubMetadata: parsedCore.epHubMetadata || prev.epHubMetadata,
          updatedAt: (data.updatedAt as string) || parsedCore.updatedAt,
        }));
      } else if (slice === 'monthlyUsage') {
        const parsedMonthly =
          await parseCompressedFirestorePayload<Record<string, MonthlyUsageRollup>>(data);
        if (isCancelledFn?.() || !parsedMonthly) return;

        setAnalyticsState((prev) => ({
          ...prev,
          monthlyUsageRollups: parsedMonthly,
        }));
      } else if (slice === 'usagePacing') {
        const parsedPacing =
          await parseCompressedFirestorePayload<Record<string, UsagePacingRecord>>(data);
        if (isCancelledFn?.() || !parsedPacing) return;

        setAnalyticsState((prev) => ({
          ...prev,
          usagePacing: parsedPacing,
          usagePacingLastSyncedAt: (data.updatedAt as string) || prev.usagePacingLastSyncedAt,
        }));
      }

      if (resolvedVersion) {
        persistLocalAnalyticsVersions({
          ...localAnalyticsVersionsRef.current,
          [slice]: resolvedVersion,
        });
      }
    } catch (err) {
      console.warn(`Firestore ${slice} sync fetch error:`, err);
    }
  };

  const ensureTxFingerprintsLoaded = async (): Promise<string[]> => {
    if (txFingerprintsLoadedRef.current || !isFirebaseConfigured || !db) {
      return analyticsState.seenTxFingerprints;
    }
    try {
      const snap = await getDoc(doc(db, 'portalState', 'txFingerprints'));
      txFingerprintsLoadedRef.current = true;
      if (!snap.exists()) {
        return analyticsState.seenTxFingerprints;
      }
      const parsedFps = await parseCompressedFirestorePayload<string[]>(snap.data());
      if (Array.isArray(parsedFps)) {
        setAnalyticsState((prev) => ({
          ...prev,
          seenTxFingerprints: parsedFps,
        }));
        return parsedFps;
      }
    } catch (err) {
      console.warn('Firestore on-demand txFingerprints fetch error:', err);
    }
    return analyticsState.seenTxFingerprints;
  };

  useEffect(() => {
    let unsubscribeMaster: (() => void) | null = null;
    let isCancelled = false;
    const isCancelledFn = () => isCancelled;

    const initCloudSync = async () => {
      if (isFirebaseConfigured && db) {
        const masterDocRef = doc(db, 'portalState', 'master');

        try {
          setIsSyncing(true);

          unsubscribeMaster = onSnapshot(
            masterDocRef,
            (docSnap) => {
              if (!docSnap.exists()) {
                // Never seed or unlock cloud writes from an unconfirmed local cache miss
                if (docSnap.metadata.fromCache) {
                  return;
                }
                setCloudConnected(true);
                masterDocExistsRef.current = false;
                initialHydrationDoneRef.current = true;
                analyticsHydratedRef.current = true;
                setIsSyncing(false);

                if (
                  !seededMasterRef.current &&
                  !isCancelled &&
                  authRoleRef.current === 'Administrator'
                ) {
                  seededMasterRef.current = true;
                  const snapshot = latestMasterSlicesRef.current;
                  void setDoc(
                    masterDocRef,
                    stripUndefined({
                      supplies: snapshot.supplies,
                      locations: snapshot.locations,
                      assets: snapshot.assets,
                      areas: snapshot.areas,
                      sections: snapshot.sections,
                      storageTypes: snapshot.storageTypes,
                      floorMapLayout: sanitizeFloorMapLayout(
                        snapshot.floorMapLayout as FloorMapLayoutConfig
                      ),
                      flaggedItems: snapshot.flaggedItems,
                      auditLogs: snapshot.auditLogs,
                      substituteLinks: snapshot.substituteLinks,
                      analyticsVersions: analyticsVersionsStateRef.current,
                      updatedAt: new Date().toISOString(),
                      updatedByClient: clientInstanceIdRef.current,
                    }),
                    { merge: true }
                  )
                    .then(() => {
                      masterDocExistsRef.current = true;
                    })
                    .catch((err) => {
                      seededMasterRef.current = false;
                      console.warn('Failed to seed initial master doc:', err);
                      setCloudWriteError(formatCloudWriteError(err));
                    });
                }
                return;
              }

              setCloudConnected(true);
              masterDocExistsRef.current = true;
              initialHydrationDoneRef.current = true;
              analyticsHydratedRef.current = true;
              setIsSyncing(false);
              if (dirtyMasterSlicesRef.current.size === 0) {
                setCloudWriteError(null);
              }

              const data = docSnap.data();
              const remoteVersions = (data.analyticsVersions || undefined) as
                | AnalyticsVersionsMap
                | undefined;

              if (remoteVersions) {
                analyticsVersionsStateRef.current = {
                  ...analyticsVersionsStateRef.current,
                  ...remoteVersions,
                };
              }

              if (remoteVersions) {
                const slices: BroadcastAnalyticsSlice[] = [
                  'analytics',
                  'monthlyUsage',
                  'usagePacing',
                ];
                const slicesToFetch = slices.filter((slice) => {
                  const remoteVer = remoteVersions[slice];
                  if (!remoteVer) return false;
                  return remoteVer !== localAnalyticsVersionsRef.current[slice];
                });

                if (slicesToFetch.length > 0) {
                  void Promise.all(
                    slicesToFetch.map((slice) =>
                      fetchAnalyticsSlice(slice, remoteVersions[slice], isCancelledFn)
                    )
                  );
                }
              } else if (!legacyAnalyticsCheckedRef.current) {
                legacyAnalyticsCheckedRef.current = true;
                const slices: BroadcastAnalyticsSlice[] = [
                  'analytics',
                  'monthlyUsage',
                  'usagePacing',
                ];
                void Promise.all(
                  slices.map((slice) => fetchAnalyticsSlice(slice, undefined, isCancelledFn))
                );
              }

              if (data.updatedByClient === clientInstanceIdRef.current) {
                return;
              }

              const canApplyRemote = (slice: MasterSliceKey) =>
                !dirtyMasterSlicesRef.current.has(slice) &&
                !inFlightMasterSlicesRef.current.has(slice);

              const isManagerUser =
                authRoleRef.current === 'Administrator' ||
                authRoleRef.current === 'Inventory Coordinator';

              let incomingLocations: SupplyLocation[] | null = Array.isArray(data.locations)
                ? (data.locations as SupplyLocation[])
                : null;
              let incomingAssets: Asset[] | null = Array.isArray(data.assets)
                ? (data.assets as Asset[])
                : null;

              // On first confirmed cloud hydration for Admins/Coordinators, protect & extract unsynced local creations
              if (!firstRemoteSyncHandledRef.current && (incomingLocations || incomingAssets)) {
                firstRemoteSyncHandledRef.current = true;

                if (isManagerUser) {
                  const remoteLocs = incomingLocations || [];
                  const remoteAssts = incomingAssets || [];
                  const outbox = readUnsyncedOutbox();
                  const hasOutboxEntries =
                    Object.keys(outbox.locations).length > 0 ||
                    Object.keys(outbox.assets).length > 0;

                  let mergedLocs = remoteLocs;
                  let mergedAssts = remoteAssts;

                  if (hasOutboxEntries) {
                    const merged = mergeOutboxIntoRemote(remoteLocs, remoteAssts, outbox);
                    mergedLocs = merged.nextLocations;
                    mergedAssts = merged.nextAssets;

                    if (merged.recoveredLocations.length > 0) {
                      incomingLocations = mergedLocs;
                      dirtyMasterSlicesRef.current.add('locations');
                    }
                    if (merged.recoveredAssets.length > 0) {
                      incomingAssets = sortAssetListAlpha(mergedAssts, 'asc');
                      dirtyMasterSlicesRef.current.add('assets');
                    }
                    if (
                      merged.recoveredLocations.length > 0 ||
                      merged.recoveredAssets.length > 0
                    ) {
                      setHasPendingCloudWrite(true);
                      const recoveryEvent: LocationAuditEvent = {
                        id: `laud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                        timestamp: new Date().toISOString(),
                        action: 'local_recovery_synced',
                        actionLabel: 'Publication Local Outbox Merged',
                        actor: user?.displayName || user?.email || authRoleRef.current,
                        userRole: authRoleRef.current,
                        details: `Auto-merged ${merged.recoveredLocations.length} location(s) and ${merged.recoveredAssets.length} storage unit(s) from device outbox after reload/publication.`,
                      };
                      locationAuditDirtyRef.current = true;
                      setLocationAuditEvents((prev) =>
                        mergeLocationAuditLists([recoveryEvent], prev)
                      );
                    }
                  }

                  // Also inspect pre-update localStorage snapshot for any pre-outbox Admin/Coordinator edits
                  const preDiffs = extractPreSyncLocalDiffs(
                    preSyncLocalSnapshotRef.current.locations,
                    preSyncLocalSnapshotRef.current.assets,
                    mergedLocs,
                    mergedAssts
                  );
                  if (preDiffs) {
                    writeStoredLocalRecovery(preDiffs);
                    setLocalRecoveryItems(preDiffs);
                  }
                }
              }

              if (Array.isArray(data.supplies) && canApplyRemote('supplies')) {
                const nextSupplies = deduplicateSupplies(data.supplies);
                lastRemoteSlicesRef.current.supplies = nextSupplies;
                setSupplies(nextSupplies);
              }
              if (incomingLocations) {
                if (dirtyMasterSlicesRef.current.has('locations') && firstRemoteSyncHandledRef.current && isManagerUser && incomingLocations !== data.locations) {
                  // Outbox merge produced a new locations array that needs flushing to cloud
                  setLocations(incomingLocations);
                } else if (canApplyRemote('locations')) {
                  lastRemoteSlicesRef.current.locations = incomingLocations;
                  setLocations(incomingLocations);
                }
              }
              if (incomingAssets) {
                if (dirtyMasterSlicesRef.current.has('assets') && firstRemoteSyncHandledRef.current && isManagerUser && incomingAssets !== data.assets) {
                  // Outbox merge produced a new assets array that needs flushing to cloud
                  setAssets(incomingAssets);
                } else if (canApplyRemote('assets')) {
                  lastRemoteSlicesRef.current.assets = incomingAssets;
                  setAssets(incomingAssets);
                }
              }
              if (Array.isArray(data.areas) && data.areas.length > 0 && canApplyRemote('areas')) {
                lastRemoteSlicesRef.current.areas = data.areas;
                setAreas(data.areas);
              }
              if (
                Array.isArray(data.sections) &&
                data.sections.length > 0 &&
                canApplyRemote('sections')
              ) {
                lastRemoteSlicesRef.current.sections = data.sections;
                setSections(data.sections);
              }
              if (
                Array.isArray(data.storageTypes) &&
                data.storageTypes.length > 0 &&
                canApplyRemote('storageTypes')
              ) {
                lastRemoteSlicesRef.current.storageTypes = data.storageTypes;
                setStorageTypes(data.storageTypes);
              }
              if (
                data.floorMapLayout &&
                typeof data.floorMapLayout === 'object' &&
                canApplyRemote('floorMapLayout')
              ) {
                const nextFloorMap = sanitizeFloorMapLayout(
                  data.floorMapLayout as FloorMapLayoutConfig
                );
                lastRemoteSlicesRef.current.floorMapLayout = nextFloorMap;
                setFloorMapLayout(nextFloorMap);
              }
              if (Array.isArray(data.flaggedItems) && canApplyRemote('flaggedItems')) {
                lastRemoteSlicesRef.current.flaggedItems = data.flaggedItems;
                setFlaggedItems(data.flaggedItems);
              }
              if (Array.isArray(data.substituteLinks) && canApplyRemote('substituteLinks')) {
                lastRemoteSlicesRef.current.substituteLinks = data.substituteLinks;
                setSubstituteLinks(data.substituteLinks);
              }
              if (
                Array.isArray(data.auditLogs) &&
                data.auditLogs.length > 0 &&
                canApplyRemote('auditLogs')
              ) {
                lastRemoteSlicesRef.current.auditLogs = data.auditLogs;
                setAuditLogs(data.auditLogs);
              }
            },
            (err) => {
              console.warn('Firestore snapshot listener error:', err);
              setCloudConnected(false);
              setIsSyncing(false);
              // Keep initialHydrationDoneRef false on snapshot error so stale localStorage can never overwrite Firestore
              setCloudWriteError({
                code: String((err as { code?: unknown })?.code || 'snapshot-error'),
                message:
                  'Could not sync with the cloud database. Cloud saving is paused to protect live inventory until connection recovers.',
                timestamp: new Date().toISOString(),
              });
            }
          );
        } catch (err) {
          console.warn('Firestore initialization error:', err);
          setCloudConnected(false);
          setIsSyncing(false);
          setCloudWriteError(formatCloudWriteError(err));
        }
        return;
      }

      try {
        const res = await fetch('/api/state');
        if (res.ok) {
          const data = await res.json();
          if (data?.initialized && data?.state && !isCancelled) {
            const nextSupplies = deduplicateSupplies(data.state.supplies || []);
            lastRemoteSlicesRef.current.supplies = nextSupplies;
            setSupplies(nextSupplies);

            const nextLocations = data.state.locations || [];
            lastRemoteSlicesRef.current.locations = nextLocations;
            setLocations(nextLocations);

            const nextAssets = data.state.assets || sortAssetListAlpha(INITIAL_ASSETS, 'asc');
            lastRemoteSlicesRef.current.assets = nextAssets;
            setAssets(nextAssets);

            if (Array.isArray(data.state.areas) && data.state.areas.length > 0) {
              lastRemoteSlicesRef.current.areas = data.state.areas;
              setAreas(data.state.areas);
            }
            if (Array.isArray(data.state.sections) && data.state.sections.length > 0) {
              lastRemoteSlicesRef.current.sections = data.state.sections;
              setSections(data.state.sections);
            }
            if (Array.isArray(data.state.storageTypes) && data.state.storageTypes.length > 0) {
              lastRemoteSlicesRef.current.storageTypes = data.state.storageTypes;
              setStorageTypes(data.state.storageTypes);
            }
            if (data.state.floorMapLayout && typeof data.state.floorMapLayout === 'object') {
              const nextFloorMap = sanitizeFloorMapLayout(
                data.state.floorMapLayout as FloorMapLayoutConfig
              );
              lastRemoteSlicesRef.current.floorMapLayout = nextFloorMap;
              setFloorMapLayout(nextFloorMap);
            }
            const nextFlags = data.state.flaggedItems || [];
            lastRemoteSlicesRef.current.flaggedItems = nextFlags;
            setFlaggedItems(nextFlags);

            if (Array.isArray(data.state.substituteLinks)) {
              lastRemoteSlicesRef.current.substituteLinks = data.state.substituteLinks;
              setSubstituteLinks(data.state.substituteLinks);
            }
            if (Array.isArray(data.state.auditLogs) && data.state.auditLogs.length > 0) {
              lastRemoteSlicesRef.current.auditLogs = data.state.auditLogs;
              setAuditLogs(data.state.auditLogs);
            }
          }
        }
      } catch {
        // Offline
      } finally {
        if (!isCancelled) {
          initialHydrationDoneRef.current = true;
          analyticsHydratedRef.current = true;
        }
      }
    };

    initCloudSync();

    return () => {
      isCancelled = true;
      if (unsubscribeMaster) unsubscribeMaster();
    };
  }, []);

  const flushPendingMasterWrite = async (): Promise<boolean> => {
    if (masterWriteTimerRef.current !== null) {
      window.clearTimeout(masterWriteTimerRef.current);
      masterWriteTimerRef.current = null;
    }

    const slicesToWrite = Array.from(dirtyMasterSlicesRef.current);
    if (slicesToWrite.length === 0) {
      setHasPendingCloudWrite(false);
      return true;
    }

    if (isFirebaseConfigured && db) {
      if (!initialHydrationDoneRef.current) {
        setCloudWriteError({
          code: 'not-hydrated',
          message:
            'Cloud connection has not finished loading yet. Waiting for live sync before saving to avoid overwriting shared data.',
          timestamp: new Date().toISOString(),
        });
        return false;
      }

      const currentSnapshot = latestMasterSlicesRef.current;
      const flushedSnapshots: Partial<Record<MasterSliceKey, unknown>> = {};
      const partialUpdates: Record<string, unknown> = {
        updatedAt: new Date().toISOString(),
        updatedByClient: clientInstanceIdRef.current,
      };

      for (const slice of slicesToWrite) {
        const val = currentSnapshot[slice];
        flushedSnapshots[slice] = val;
        partialUpdates[slice] =
          slice === 'floorMapLayout'
            ? sanitizeFloorMapLayout(val as FloorMapLayoutConfig)
            : val;
        inFlightMasterSlicesRef.current.add(slice);
      }

      const masterDocRef = doc(db, 'portalState', 'master');
      const sanitizedPartial = stripUndefined(partialUpdates);

      try {
        setIsSyncing(true);
        if (masterDocExistsRef.current) {
          try {
            await updateDoc(masterDocRef, sanitizedPartial);
          } catch (updateErr) {
            const code = String((updateErr as { code?: unknown })?.code || '');
            if (code === 'not-found') {
              await setDoc(masterDocRef, sanitizedPartial, { merge: true });
              masterDocExistsRef.current = true;
            } else {
              throw updateErr;
            }
          }
        } else {
          await setDoc(masterDocRef, sanitizedPartial, { merge: true });
          masterDocExistsRef.current = true;
        }

        for (const slice of slicesToWrite) {
          inFlightMasterSlicesRef.current.delete(slice);
          if (Object.is(latestMasterSlicesRef.current[slice], flushedSnapshots[slice])) {
            dirtyMasterSlicesRef.current.delete(slice);
            if (slice === 'locations') clearOutboxLocations();
            if (slice === 'assets') clearOutboxAssets();
          }
        }

        setCloudConnected(true);
        setCloudWriteError(null);

        if (dirtyMasterSlicesRef.current.size > 0) {
          setHasPendingCloudWrite(true);
          masterWriteTimerRef.current = window.setTimeout(() => {
            void flushPendingMasterWriteRef.current();
          }, 250);
        } else {
          setHasPendingCloudWrite(false);
        }
        return true;
      } catch (err) {
        for (const slice of slicesToWrite) {
          inFlightMasterSlicesRef.current.delete(slice);
        }
        console.error('Failed to write slice update to Firestore:', err);
        setCloudConnected(false);
        setHasPendingCloudWrite(true);
        setCloudWriteError(formatCloudWriteError(err));
        return false;
      } finally {
        setIsSyncing(false);
      }
    }

    // Local Express /api/state fallback when Firebase is not configured
    const currentSnapshot = latestMasterSlicesRef.current;
    const payload = stripUndefined({
      supplies: currentSnapshot.supplies,
      locations: currentSnapshot.locations,
      assets: currentSnapshot.assets,
      areas: currentSnapshot.areas,
      sections: currentSnapshot.sections,
      storageTypes: currentSnapshot.storageTypes,
      floorMapLayout: sanitizeFloorMapLayout(
        currentSnapshot.floorMapLayout as FloorMapLayoutConfig
      ),
      flaggedItems: currentSnapshot.flaggedItems,
      auditLogs: currentSnapshot.auditLogs,
      substituteLinks: currentSnapshot.substituteLinks,
      analyticsVersions: analyticsVersionsStateRef.current,
      updatedAt: new Date().toISOString(),
      updatedByClient: clientInstanceIdRef.current,
    });

    try {
      await fetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      dirtyMasterSlicesRef.current.clear();
      setHasPendingCloudWrite(false);
      return true;
    } catch {
      return false;
    }
  };

  flushPendingMasterWriteRef.current = flushPendingMasterWrite;

  const retryCloudSync = async (): Promise<boolean> => {
    return flushPendingMasterWriteRef.current();
  };

  const dismissCloudWriteError = () => {
    setCloudWriteError(null);
  };

  useEffect(() => {
    const unregisterPreReload = registerPreReloadFlushHook(async () => {
      if (dirtyMasterSlicesRef.current.size > 0) {
        await flushPendingMasterWriteRef.current();
      }
    });

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && dirtyMasterSlicesRef.current.size > 0) {
        void flushPendingMasterWriteRef.current();
      }
    };
    const handlePageHide = () => {
      if (dirtyMasterSlicesRef.current.size > 0) {
        void flushPendingMasterWriteRef.current();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      unregisterPreReload();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      if (masterWriteTimerRef.current !== null) {
        window.clearTimeout(masterWriteTimerRef.current);
        masterWriteTimerRef.current = null;
      }
      if (dirtyMasterSlicesRef.current.size > 0) {
        void flushPendingMasterWriteRef.current();
      }
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.SUPPLIES, JSON.stringify(supplies));
      localStorage.setItem(STORAGE_KEYS.LOCATIONS, JSON.stringify(locations));
      localStorage.setItem(STORAGE_KEYS.ASSETS, JSON.stringify(assets));
      localStorage.setItem(STORAGE_KEYS.AREAS, JSON.stringify(areas));
      localStorage.setItem(STORAGE_KEYS.SECTIONS, JSON.stringify(sections));
      localStorage.setItem(STORAGE_KEYS.STORAGE_TYPES, JSON.stringify(storageTypes));
      localStorage.setItem(STORAGE_KEYS.FLOOR_MAP, JSON.stringify(floorMapLayout));
      localStorage.setItem(STORAGE_KEYS.FLAGS, JSON.stringify(flaggedItems));
      localStorage.setItem(STORAGE_KEYS.LOGS, JSON.stringify(auditLogs));
      localStorage.setItem(STORAGE_KEYS.SUBSTITUTES, JSON.stringify(substituteLinks));
    } catch (e) {
      console.warn('Local storage sync error', e);
    }

    const currentSlices: Record<MasterSliceKey, unknown> = {
      supplies,
      locations,
      assets,
      areas,
      sections,
      storageTypes,
      floorMapLayout,
      flaggedItems,
      auditLogs,
      substituteLinks,
    };

    const changedSlices: MasterSliceKey[] = [];
    for (const key of ALL_MASTER_SLICE_KEYS) {
      if (!Object.is(currentSlices[key], prevMasterSlicesRef.current[key])) {
        changedSlices.push(key);
      }
    }
    prevMasterSlicesRef.current = currentSlices;

    if (changedSlices.length === 0) return;

    const localDirtySlices: MasterSliceKey[] = [];
    for (const key of changedSlices) {
      if (Object.is(currentSlices[key], lastRemoteSlicesRef.current[key])) {
        delete lastRemoteSlicesRef.current[key];
      } else {
        localDirtySlices.push(key);
      }
    }

    if (localDirtySlices.length === 0) return;

    if (!initialHydrationDoneRef.current) {
      if (isFirebaseConfigured && db) {
        setCloudWriteError({
          code: 'not-hydrated',
          message:
            'Cloud database has not finished syncing yet. Please wait for sync before editing so live shared data is protected.',
          timestamp: new Date().toISOString(),
        });
      }
      return;
    }

    localDirtySlices.forEach((slice) => dirtyMasterSlicesRef.current.add(slice));
    setHasPendingCloudWrite(true);

    if (masterWriteTimerRef.current !== null) {
      window.clearTimeout(masterWriteTimerRef.current);
    }

    masterWriteTimerRef.current = window.setTimeout(() => {
      void flushPendingMasterWriteRef.current();
    }, MASTER_WRITE_DEBOUNCE_MS);
  }, [
    supplies,
    locations,
    assets,
    areas,
    sections,
    storageTypes,
    floorMapLayout,
    flaggedItems,
    auditLogs,
    substituteLinks,
  ]);

  useEffect(() => {
    try {
      const { seenTxFingerprints: _omitFps, ...localSlimAnalytics } = analyticsState;
      localStorage.setItem(STORAGE_KEYS.ANALYTICS, JSON.stringify(localSlimAnalytics));
    } catch (e) {
      console.warn('Local analytics storage skipped (quota):', e);
    }

    if (!analyticsHydratedRef.current) return;
    if (dirtyAnalyticsSlicesRef.current.size === 0) return;

    const timer = window.setTimeout(async () => {
      const slicesToWrite = Array.from(dirtyAnalyticsSlicesRef.current);
      if (slicesToWrite.length === 0) return;
      dirtyAnalyticsSlicesRef.current.clear();

      if (isFirebaseConfigured && db) {
        const now = new Date().toISOString();
        const clientId = clientInstanceIdRef.current;
        const {
          usagePacing,
          usagePacingLastSyncedAt,
          monthlyUsageRollups,
          seenTxFingerprints,
          ...coreAnalytics
        } = analyticsState;

        try {
          const writes: Promise<void>[] = [];
          const nextVersions: AnalyticsVersionsMap = {
            ...analyticsVersionsStateRef.current,
          };
          let broadcastVersionChanged = false;

          if (slicesToWrite.includes('analytics')) {
            writes.push(
              buildCompressedFirestorePayload(coreAnalytics, now, clientId).then((payload) =>
                setDoc(doc(db!, 'portalState', 'analytics'), payload)
              )
            );
            nextVersions.analytics = now;
            broadcastVersionChanged = true;
          }

          if (slicesToWrite.includes('monthlyUsage')) {
            writes.push(
              buildCompressedFirestorePayload(monthlyUsageRollups || {}, now, clientId).then(
                (payload) => setDoc(doc(db!, 'portalState', 'monthlyUsage'), payload)
              )
            );
            nextVersions.monthlyUsage = now;
            broadcastVersionChanged = true;
          }

          if (slicesToWrite.includes('txFingerprints')) {
            writes.push(
              buildCompressedFirestorePayload(seenTxFingerprints || [], now, clientId).then(
                (payload) => setDoc(doc(db!, 'portalState', 'txFingerprints'), payload)
              )
            );
          }

          if (slicesToWrite.includes('usagePacing')) {
            const pacingVer = usagePacingLastSyncedAt || now;
            writes.push(
              buildCompressedFirestorePayload(usagePacing || {}, pacingVer, clientId).then(
                (payload) => setDoc(doc(db!, 'portalState', 'usagePacing'), payload)
              )
            );
            nextVersions.usagePacing = pacingVer;
            broadcastVersionChanged = true;
          }

          await Promise.all(writes);

          if (broadcastVersionChanged) {
            analyticsVersionsStateRef.current = nextVersions;
            persistLocalAnalyticsVersions({
              ...localAnalyticsVersionsRef.current,
              ...nextVersions,
            });

            await updateDoc(doc(db!, 'portalState', 'master'), {
              analyticsVersions: nextVersions,
              updatedAt: now,
              updatedByClient: clientId,
            }).catch(() => {
              // Ignore if master document has not been created yet
            });
          }
        } catch (err) {
          console.error('Failed to write compressed analytics to Firestore:', err);
        }
      }
    }, ANALYTICS_WRITE_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [analyticsState]);

  // Dedicated Firestore Location & Asset Audit Trail (portalState/locationAuditLog)
  useEffect(() => {
    let cancelled = false;
    if (!isFirebaseConfigured || !db) {
      locationAuditHydratedRef.current = true;
      return;
    }

    const auditRef = doc(db, 'portalState', 'locationAuditLog');
    void getDoc(auditRef)
      .then((snap) => {
        if (cancelled) return;
        locationAuditHydratedRef.current = true;
        if (snap.exists()) {
          const remoteEvents = Array.isArray(snap.data().events)
            ? (snap.data().events as LocationAuditEvent[])
            : [];
          if (remoteEvents.length > 0) {
            setLocationAuditEvents((prev) => mergeLocationAuditLists(prev, remoteEvents));
          }
        }
      })
      .catch((err) => {
        console.warn('Could not load locationAuditLog:', err);
        locationAuditHydratedRef.current = true;
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        LOCATION_AUDIT_STORAGE_KEY,
        JSON.stringify(locationAuditEvents.slice(0, MAX_LOCATION_AUDIT_EVENTS))
      );
    } catch {
      // Ignore storage quota errors
    }

    if (!locationAuditDirtyRef.current || !isFirebaseConfigured || !db) return;

    const timer = window.setTimeout(() => {
      locationAuditDirtyRef.current = false;
      const auditRef = doc(db!, 'portalState', 'locationAuditLog');
      void setDoc(
        auditRef,
        stripUndefined({
          events: latestLocationAuditRef.current.slice(0, MAX_LOCATION_AUDIT_EVENTS),
          updatedAt: new Date().toISOString(),
          updatedByClient: clientInstanceIdRef.current,
        }),
        { merge: true }
      ).catch((err) => {
        console.warn('Failed to persist locationAuditLog:', err);
        locationAuditDirtyRef.current = true;
      });
    }, 800);

    return () => window.clearTimeout(timer);
  }, [locationAuditEvents]);

  const actorLabel = user?.displayName || user?.email || activeRole;
  const isManagerActor =
    authRole === 'Administrator' || authRole === 'Inventory Coordinator';

  const recordLocationAudit = (
    action: LocationAuditAction,
    actionLabel: string,
    details: string,
    meta?: {
      catalogNo?: string;
      description?: string;
      area?: string;
      asset?: string;
      beforeSummary?: string;
      afterSummary?: string;
    }
  ) => {
    const resolvedDesc =
      meta?.description ||
      (meta?.catalogNo
        ? supplies.find(
            (s) => s.catalogNo.toLowerCase() === meta.catalogNo!.toLowerCase()
          )?.description
        : undefined);

    const entry: LocationAuditEvent = {
      id: `laud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      action,
      actionLabel,
      actor: actorLabel,
      userRole: activeRole,
      catalogNo: meta?.catalogNo,
      description: resolvedDesc,
      area: meta?.area,
      asset: meta?.asset,
      beforeSummary: meta?.beforeSummary,
      afterSummary: meta?.afterSummary,
      details,
    };

    locationAuditDirtyRef.current = true;
    setLocationAuditEvents((prev) => mergeLocationAuditLists([entry], prev));
  };

  const exportLocationAuditCSV = () => {
    const csv = buildLocationAuditCsv(locationAuditEvents);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ep-location-audit-trail-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const logAction = (
    action: string,
    details: string,
    catalogNo?: string,
    meta?: AuditLogMeta
  ) => {
    const newLog: AuditLogEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
      action,
      userRole: activeRole,
      details: user ? `${details} (${actorLabel})` : details,
      catalogNo,
      meta,
    };
    setAuditLogs((prev) => [newLog, ...prev.slice(0, 99)]);
  };

  const setActiveRole = (targetRole: UserRole) => {
    if (authRole === 'Administrator') {
      setRoleOverride(targetRole === authRole ? null : targetRole);
    }
  };

  const updateFloorMapZone = (areaName: string, updates: Partial<FloorMapZoneLayout>) => {
    setFloorMapLayout((prev) => {
      const existing = prev[areaName];
      if (!existing) return prev;
      return {
        ...prev,
        [areaName]: {
          ...existing,
          ...updates,
        },
      };
    });
  };

  const quickAdjustQuantity = (catalogNo: string, delta: number) => {
    setSupplies((prev) =>
      prev.map((s) => {
        if (s.catalogNo.toLowerCase() === catalogNo.toLowerCase()) {
          const newQty = Math.max(0, s.quantityOnHand + delta);
          return { ...s, quantityOnHand: newQty };
        }
        return s;
      })
    );
    const sign = delta > 0 ? `+${delta}` : `${delta}`;
    logAction('Stock Adjustment', `Adjusted quantity by ${sign} for ${catalogNo}`, catalogNo);
  };

  const updateSupply = (catalogNo: string, updates: Partial<Supply>) => {
    setSupplies((prev) =>
      prev.map((s) =>
        s.catalogNo.toLowerCase() === catalogNo.toLowerCase() ? { ...s, ...updates } : s
      )
    );
    logAction('Supply Updated', `Updated product details for ${catalogNo}`, catalogNo);
  };

  const setSupplyArchived = (
    catalogNo: string,
    archived: boolean,
    reason: 'auto_365d_inactive' | 'manual_batch' | 'manual_item' = 'manual_item'
  ) => {
    const nowIso = new Date().toISOString();
    setSupplies((prev) =>
      prev.map((s) =>
        s.catalogNo.toLowerCase() === catalogNo.toLowerCase()
          ? {
              ...s,
              isArchived: archived,
              archivedReason: archived ? reason : undefined,
              archivedAt: archived ? nowIso : undefined,
            }
          : s
      )
    );
    logAction(
      archived ? 'Item Archived' : 'Item Restored',
      `${archived ? 'Archived' : 'Restored'} ${catalogNo}`,
      catalogNo
    );
    recordLocationAudit(
      archived ? 'item_archived' : 'item_restored',
      archived ? 'Item Archived' : 'Item Restored from Archive',
      `${archived ? 'Archived' : 'Restored'} ${catalogNo} (${reason})`,
      {
        catalogNo,
        beforeSummary: archived ? 'Active' : 'Archived',
        afterSummary: archived ? `Archived (${reason})` : 'Active',
      }
    );
  };

  const restoreAllMappedArchivedSupplies = (): number => {
    const mappedSet = buildActiveMappedCatalogSet(locations);
    const targets = supplies.filter((s) => {
      if (!s.isArchived) return false;
      const catLower = s.catalogNo.trim().toLowerCase();
      const baseLower = normalizeCatalogBase(s.catalogNo).toLowerCase();
      return mappedSet.has(catLower) || (Boolean(baseLower) && mappedSet.has(baseLower));
    });

    if (targets.length === 0) return 0;

    const targetKeys = new Set(targets.map((s) => s.catalogNo.toLowerCase()));
    setSupplies((prev) =>
      prev.map((s) =>
        targetKeys.has(s.catalogNo.toLowerCase())
          ? {
              ...s,
              isArchived: false,
              archivedReason: undefined,
              archivedAt: undefined,
            }
          : s
      )
    );

    logAction(
      'Mapped Archived Items Restored',
      `Restored ${targets.length} auto-archived item(s) that had active mapped locations`
    );
    recordLocationAudit(
      'item_restored',
      'Bulk Restore Mapped Items',
      `Restored ${targets.length} archived SKU(s) with active storage locations (${targets
        .slice(0, 8)
        .map((t) => t.catalogNo)
        .join(', ')}${targets.length > 8 ? '…' : ''})`,
      {
        beforeSummary: `${targets.length} archived with active locations`,
        afterSummary: `${targets.length} active & visible`,
      }
    );
    return targets.length;
  };

  const batchUpdateSupplies = (
    catalogNos: string[],
    action:
      | 'archive'
      | 'unarchive'
      | 'set_trunk_stock'
      | 'clear_trunk_stock'
      | 'set_research'
      | 'clear_research'
      | 'set_non_billable'
      | 'clear_non_billable'
      | 'set_no_location'
  ): number => {
    if (catalogNos.length === 0) return 0;
    const targetSet = new Set(catalogNos.map((c) => c.trim().toLowerCase()));
    const nowIso = new Date().toISOString();
    const diffs: AuditItemDiff[] = [];

    setSupplies((prev) =>
      prev.map((s) => {
        if (!targetSet.has(s.catalogNo.trim().toLowerCase())) return s;

        if (action === 'archive') {
          diffs.push({
            catalogNo: s.catalogNo,
            description: s.description,
            changeType: 'archived',
            summary: 'Moved to Archive via batch action',
            category: s.category,
            manufacturer: s.manufacturer,
          });
          return {
            ...s,
            isArchived: true,
            archivedReason: 'manual_batch',
            archivedAt: nowIso,
          };
        }

        if (action === 'unarchive') {
          diffs.push({
            catalogNo: s.catalogNo,
            description: s.description,
            changeType: 'unarchived',
            summary: 'Restored from Archive via batch action',
            category: s.category,
            manufacturer: s.manufacturer,
          });
          return {
            ...s,
            isArchived: false,
            archivedReason: undefined,
            archivedAt: undefined,
          };
        }

        if (action === 'set_trunk_stock') {
          diffs.push({
            catalogNo: s.catalogNo,
            description: s.description,
            changeType: 'updated',
            summary: 'Tagged as Trunk Stock',
            category: s.category,
            manufacturer: s.manufacturer,
          });
          return { ...s, isTrunkStock: true };
        }

        if (action === 'clear_trunk_stock') {
          diffs.push({
            catalogNo: s.catalogNo,
            description: s.description,
            changeType: 'updated',
            summary: 'Removed Trunk Stock tag',
            category: s.category,
            manufacturer: s.manufacturer,
          });
          return { ...s, isTrunkStock: false };
        }

        if (action === 'set_research') {
          diffs.push({
            catalogNo: s.catalogNo,
            description: s.description,
            changeType: 'updated',
            summary: 'Tagged as Research Item',
            category: s.category,
            manufacturer: s.manufacturer,
          });
          return { ...s, isResearch: true };
        }

        if (action === 'clear_research') {
          diffs.push({
            catalogNo: s.catalogNo,
            description: s.description,
            changeType: 'updated',
            summary: 'Removed Research tag',
            category: s.category,
            manufacturer: s.manufacturer,
          });
          return { ...s, isResearch: false };
        }

        if (action === 'set_non_billable') {
          diffs.push({
            catalogNo: s.catalogNo,
            description: s.description,
            changeType: 'updated',
            summary: 'Tagged as Non-Billable',
            category: s.category,
            manufacturer: s.manufacturer,
          });
          return { ...s, nonBillable: true };
        }

        if (action === 'clear_non_billable') {
          diffs.push({
            catalogNo: s.catalogNo,
            description: s.description,
            changeType: 'updated',
            summary: 'Removed Non-Billable tag',
            category: s.category,
            manufacturer: s.manufacturer,
          });
          return { ...s, nonBillable: false };
        }

        diffs.push({
          catalogNo: s.catalogNo,
          description: s.description,
          changeType: 'updated',
          summary: 'Marked No Location',
          category: s.category,
          manufacturer: s.manufacturer,
        });
        return { ...s, hasNoLocation: true };
      })
    );

    logAction(
      'Batch Inventory Update',
      `Applied "${action}" to ${catalogNos.length} selected item(s)`,
      undefined,
      {
        updatedCount: catalogNos.length,
        itemDiffs: diffs.slice(0, 100),
      }
    );

    return catalogNos.length;
  };

  const runAutoArchiveSweep = (): number => {
    const mappedSet = buildActiveMappedCatalogSet(locations);
    const { nextSupplies, newlyArchivedCount, protectedSkippedCount } = applyAutoArchiveRule(
      supplies,
      Date.now(),
      mappedSet
    );
    if (newlyArchivedCount > 0) {
      setSupplies(nextSupplies);
      logAction(
        '365-Day Auto-Archive',
        `Auto-archived ${newlyArchivedCount} unmapped item(s) with no activity in >365 days (${protectedSkippedCount} mapped item(s) protected)`,
        undefined,
        { autoArchivedCount: newlyArchivedCount }
      );
      recordLocationAudit(
        'csv_sync_protected',
        'Auto-Archive Sweep Protected Mapped Stock',
        `Auto-archived ${newlyArchivedCount} unmapped item(s); protected ${protectedSkippedCount} actively mapped item(s) from archiving.`
      );
    }
    return newlyArchivedCount;
  };

  const resolveFlag = (id: string, resolutionNote?: string) => {
    const cleanNote = resolutionNote?.trim() || undefined;
    const now = new Date().toISOString();
    setFlaggedItems((prev) =>
      prev.map((f) =>
        f.id === id
          ? {
              ...f,
              status: 'resolved' as const,
              resolutionNote: cleanNote,
              resolvedBy: actorLabel,
              resolvedAt: now,
            }
          : f
      )
    );
    logAction(
      'Flag Resolved',
      cleanNote ? `Resolved flag ${id}: ${cleanNote}` : `Resolved review flag ${id}`
    );
  };

  const reassignGtin = (
    targetCatalogNo: string,
    rawGtinInput: string,
    flagId?: string
  ): {
    success: boolean;
    normalizedGtin?: string;
    strippedFrom: string[];
    error?: string;
  } => {
    const extracted = extractGTINFromUDI(rawGtinInput) || rawGtinInput.replace(/\D/g, '');
    if (extracted.length < 10) {
      return {
        success: false,
        strippedFrom: [],
        error: 'Enter or scan a valid 10–14 digit GTIN or GS1 UDI string.',
      };
    }

    const normalizedGtin = extracted.padStart(14, '0');
    const targetLower = targetCatalogNo.trim().toLowerCase();
    const targetExists = supplies.some((s) => s.catalogNo.toLowerCase() === targetLower);
    if (!targetExists) {
      return {
        success: false,
        strippedFrom: [],
        error: `Catalog item ${targetCatalogNo} not found in inventory.`,
      };
    }

    const strippedFrom: string[] = [];

    setSupplies((prev) =>
      prev.map((s) => {
        const isTarget = s.catalogNo.toLowerCase() === targetLower;
        const existingTokens = (s.productId || '')
          .split(/[,;|/\s]+/)
          .map((t) => t.trim())
          .filter(Boolean);

        if (isTarget) {
          const merged = mergeProductIdStrings(s.productId, normalizedGtin);
          return { ...s, productId: merged };
        }

        if (existingTokens.length === 0) return s;

        const remaining = existingTokens.filter((tok) => !areGTINsEquivalent(normalizedGtin, tok));
        if (remaining.length !== existingTokens.length) {
          strippedFrom.push(s.catalogNo);
          return {
            ...s,
            productId: remaining.length > 0 ? remaining.join(', ') : undefined,
          };
        }

        return s;
      })
    );

    const stripNote =
      strippedFrom.length > 0
        ? `Reassigned GTIN ${normalizedGtin} to ${targetCatalogNo} (stripped from ${strippedFrom.join(', ')})`
        : `Linked GTIN ${normalizedGtin} to ${targetCatalogNo}`;

    logAction('GTIN Reassigned', stripNote, targetCatalogNo);

    if (flagId) {
      resolveFlag(flagId, stripNote);
    }

    return { success: true, normalizedGtin, strippedFrom };
  };

  const setSupplyCriticality = (catalogNo: string, tier: CriticalityTier) => {
    setSupplies((prev) =>
      prev.map((s) =>
        s.catalogNo.toLowerCase() === catalogNo.toLowerCase()
          ? { ...s, criticalityTier: tier }
          : s
      )
    );
    logAction('Criticality Updated', `Marked ${catalogNo} as ${tier}`, catalogNo);
  };

  const toggleSupplyRgCritical = (catalogNo: string) => {
    setSupplies((prev) =>
      prev.map((s) =>
        s.catalogNo.toLowerCase() === catalogNo.toLowerCase()
          ? { ...s, rgCritical: !s.rgCritical }
          : s
      )
    );
    logAction('RG-Critical Toggled', `Toggled Revenue Guardian flag for ${catalogNo}`, catalogNo);
  };

  const setSupplyLifecycle = (
    catalogNo: string,
    status: LifecycleStatus,
    meta?: { backorderEta?: string; backorderNote?: string; replacedByCatalogNo?: string }
  ) => {
    setSupplies((prev) =>
      prev.map((s) =>
        s.catalogNo.toLowerCase() === catalogNo.toLowerCase()
          ? {
              ...s,
              lifecycleStatus: status,
              ...(meta || {}),
            }
          : s
      )
    );
    logAction('Lifecycle Updated', `Set ${catalogNo} lifecycle to ${status}`, catalogNo);
  };

  const addSubstituteLink = (
    link: Omit<SubstituteLink, 'id' | 'verifiedBy' | 'verifiedAt'>
  ): SubstituteLink => {
    const newLink: SubstituteLink = {
      ...link,
      id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      verifiedBy: actorLabel,
      verifiedAt: new Date().toISOString(),
    };
    setSubstituteLinks((prev) => [newLink, ...prev]);
    logAction(
      'Substitute Linked',
      `Linked ${link.sourceCatalogNo} → ${link.targetCatalogNo} (${link.relationType})`,
      link.sourceCatalogNo
    );
    return newLink;
  };

  const removeSubstituteLink = (id: string) => {
    setSubstituteLinks((prev) => prev.filter((l) => l.id !== id));
    logAction('Substitute Removed', `Removed substitute link ${id}`);
  };

  const addSupply = (newSupply: Supply) => {
    setSupplies((prev) => {
      const exists = prev.some(
        (s) => s.catalogNo.toLowerCase() === newSupply.catalogNo.toLowerCase()
      );
      if (exists) {
        return prev.map((s) =>
          s.catalogNo.toLowerCase() === newSupply.catalogNo.toLowerCase()
            ? {
                ...s,
                ...newSupply,
                alias: mergeAliasStrings(s.alias, newSupply.alias),
              }
            : s
        );
      }
      return [newSupply, ...prev];
    });
    logAction(
      'Supply Added',
      `Added product ${newSupply.catalogNo} (${newSupply.description})`,
      newSupply.catalogNo
    );
  };

  const flagSupply = (flag: Omit<FlagReviewItem, 'id' | 'submittedAt' | 'status'>) => {
    const item: FlagReviewItem = {
      ...flag,
      id: `flag-${Date.now()}`,
      submittedAt: new Date().toISOString(),
      status: 'pending',
    };
    setFlaggedItems((prev) => [item, ...prev]);
    logAction(
      'Flagged For Review',
      `Flagged ${flag.catalogNo}: ${flag.flagType} - ${flag.note}`,
      flag.catalogNo
    );
  };

  const logFailedScan = (rawCode: string, extractedGtin?: string, linkedCatalogNo?: string) => {
    markAnalyticsDirty('analytics');
    setAnalyticsState((prev) => ({
      ...prev,
      failedScans: [
        {
          id: `scan-${Date.now()}`,
          timestamp: new Date().toISOString(),
          rawCode,
          extractedGtin,
          linkedCatalogNo,
        },
        ...prev.failedScans.slice(0, 199),
      ],
    }));
  };

  const addLocation = (loc: Omit<SupplyLocation, 'id'>): SupplyLocation => {
    const newLoc: SupplyLocation = {
      ...loc,
      id: `loc-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      lastVerified: new Date().toISOString(),
      verifiedBy: actorLabel,
    };
    if (isManagerActor) {
      recordOutboxLocation(newLoc);
    }
    setLocations((prev) => [...prev, newLoc]);
    const formatted = formatDynamicAddress(newLoc);
    logAction(
      'Location Assigned',
      `Assigned ${loc.catalogNo} to ${formatted}`,
      loc.catalogNo
    );
    recordLocationAudit(
      'location_added',
      'Location Assigned',
      `Assigned ${loc.catalogNo} to ${formatted}`,
      {
        catalogNo: loc.catalogNo,
        area: loc.area,
        asset: loc.asset,
        afterSummary: formatted,
      }
    );
    return newLoc;
  };

  const modifyLocation = (id: string, updates: Partial<SupplyLocation>) => {
    const existing = locations.find((l) => l.id === id);
    const updatedLoc: SupplyLocation | null = existing
      ? { ...existing, ...updates, lastVerified: new Date().toISOString(), verifiedBy: actorLabel }
      : null;

    if (isManagerActor && updatedLoc) {
      recordOutboxLocation(updatedLoc);
    }
    setLocations((prev) =>
      prev.map((l) =>
        l.id === id
          ? { ...l, ...updates, lastVerified: new Date().toISOString(), verifiedBy: actorLabel }
          : l
      )
    );
    const beforeStr = existing ? formatDynamicAddress(existing) : id;
    const afterStr = updatedLoc ? formatDynamicAddress(updatedLoc) : id;
    logAction(
      'Location Modified',
      existing
        ? `Updated ${existing.catalogNo}: ${beforeStr} → ${afterStr}`
        : `Modified location ID ${id}`,
      existing?.catalogNo
    );
    recordLocationAudit(
      'location_modified',
      'Location Modified',
      existing
        ? `Updated ${existing.catalogNo}: ${beforeStr} → ${afterStr}`
        : `Modified location ID ${id}`,
      {
        catalogNo: existing?.catalogNo,
        area: updatedLoc?.area || existing?.area,
        asset: updatedLoc?.asset || existing?.asset,
        beforeSummary: beforeStr,
        afterSummary: afterStr,
      }
    );
  };

  const deactivateLocation = (id: string) => {
    const existing = locations.find((l) => l.id === id);
    setLocations((prev) => prev.map((l) => (l.id === id ? { ...l, active: false } : l)));
    const beforeStr = existing ? formatDynamicAddress(existing) : id;
    logAction(
      'Location Deactivated',
      existing ? `Removed ${existing.catalogNo} from ${beforeStr}` : `Deactivated location ID ${id}`,
      existing?.catalogNo
    );
    recordLocationAudit(
      'location_deactivated',
      'Location Deactivated',
      existing ? `Removed ${existing.catalogNo} from ${beforeStr}` : `Deactivated location ID ${id}`,
      {
        catalogNo: existing?.catalogNo,
        area: existing?.area,
        asset: existing?.asset,
        beforeSummary: beforeStr,
        afterSummary: 'Deactivated (recoverable)',
      }
    );
  };

  const reactivateLocation = (id: string) => {
    const existing = locations.find((l) => l.id === id);
    if (!existing) return;
    const restored: SupplyLocation = {
      ...existing,
      active: true,
      lastVerified: new Date().toISOString(),
      verifiedBy: actorLabel,
    };
    if (isManagerActor) {
      recordOutboxLocation(restored);
    }
    setLocations((prev) => prev.map((l) => (l.id === id ? restored : l)));
    const addr = formatDynamicAddress(restored);
    logAction(
      'Location Restored',
      `Reactivated ${existing.catalogNo} at ${addr}`,
      existing.catalogNo
    );
    recordLocationAudit(
      'location_reactivated',
      'Location Reactivated',
      `Reactivated ${existing.catalogNo} at ${addr}`,
      {
        catalogNo: existing.catalogNo,
        area: existing.area,
        asset: existing.asset,
        beforeSummary: 'Deactivated',
        afterSummary: addr,
      }
    );
  };

  const syncLocalRecoveryToCloud = (): { locationsRestored: number; assetsRestored: number } => {
    if (!localRecoveryItems) return { locationsRestored: 0, assetsRestored: 0 };

    const outboxLike = {
      locations: Object.fromEntries(localRecoveryItems.locations.map((l) => [l.id, l])),
      assets: Object.fromEntries(
        localRecoveryItems.assets.map((a) => [
          `${a.area.trim().toLowerCase()}::${a.asset.trim().toLowerCase()}`,
          a,
        ])
      ),
      updatedAt: new Date().toISOString(),
    };

    const merged = mergeOutboxIntoRemote(locations, assets, outboxLike);
    if (merged.recoveredLocations.length > 0) {
      merged.recoveredLocations.forEach((l) => {
        if (isManagerActor) recordOutboxLocation(l);
      });
      setLocations(merged.nextLocations);
    }
    if (merged.recoveredAssets.length > 0) {
      merged.recoveredAssets.forEach((a) => {
        if (isManagerActor) recordOutboxAsset(a);
      });
      setAssets(sortAssetListAlpha(merged.nextAssets, 'asc'));
    }

    writeStoredLocalRecovery(null);
    setLocalRecoveryItems(null);

    if (merged.recoveredLocations.length > 0 || merged.recoveredAssets.length > 0) {
      logAction(
        'Local Storage Recovery Synced',
        `Synced ${merged.recoveredLocations.length} location(s) and ${merged.recoveredAssets.length} storage unit(s) from device local storage to cloud`
      );
      recordLocationAudit(
        'local_recovery_synced',
        'Local Storage Synced to Cloud',
        `Restored ${merged.recoveredLocations.length} location(s) and ${merged.recoveredAssets.length} storage unit(s) from device localStorage.`,
        {
          afterSummary: `+${merged.recoveredLocations.length} locations, +${merged.recoveredAssets.length} units`,
        }
      );
    }

    return {
      locationsRestored: merged.recoveredLocations.length,
      assetsRestored: merged.recoveredAssets.length,
    };
  };

  const dismissLocalRecovery = () => {
    writeStoredLocalRecovery(null);
    setLocalRecoveryItems(null);
  };

  const verifyLocation = (id: string, verifierName?: string) => {
    setLocations((prev) =>
      prev.map((l) =>
        l.id === id
          ? {
              ...l,
              lastVerified: new Date().toISOString(),
              verifiedBy: verifierName || actorLabel,
            }
          : l
      )
    );
    logAction('Location Verified', `Verified location ID ${id} by ${verifierName || actorLabel}`);
  };

  const setPrimaryLocation = (id: string) => {
    const target = locations.find((l) => l.id === id && l.active);
    if (!target) return;

    setLocations((prev) => {
      const targetIdx = prev.findIndex((l) => l.id === id);
      if (targetIdx === -1) return prev;
      const item = prev[targetIdx];
      const firstMatchIdx = prev.findIndex(
        (l) =>
          l.active &&
          l.catalogNo.toLowerCase() === item.catalogNo.toLowerCase()
      );
      if (firstMatchIdx === -1 || firstMatchIdx === targetIdx) return prev;

      const next = [...prev];
      next.splice(targetIdx, 1);
      const insertIdx = targetIdx < firstMatchIdx ? firstMatchIdx - 1 : firstMatchIdx;
      next.splice(insertIdx, 0, item);
      return next;
    });

    logAction(
      'Primary Location Updated',
      `Set ${target.area} > ${target.asset} as Primary for ${target.catalogNo}`,
      target.catalogNo
    );
  };

  const moveLocationOrder = (id: string, direction: 'up' | 'down') => {
    const target = locations.find((l) => l.id === id && l.active);
    if (!target) return;

    setLocations((prev) => {
      const matchingIndices: number[] = [];
      prev.forEach((loc, idx) => {
        if (
          loc.active &&
          loc.catalogNo.toLowerCase() === target.catalogNo.toLowerCase()
        ) {
          matchingIndices.push(idx);
        }
      });

      const currentPos = matchingIndices.findIndex((idx) => prev[idx].id === id);
      if (currentPos === -1) return prev;

      const swapPos = direction === 'up' ? currentPos - 1 : currentPos + 1;
      if (swapPos < 0 || swapPos >= matchingIndices.length) return prev;

      const idxA = matchingIndices[currentPos];
      const idxB = matchingIndices[swapPos];

      const next = [...prev];
      const temp = next[idxA];
      next[idxA] = next[idxB];
      next[idxB] = temp;
      return next;
    });

    logAction(
      'Location Reordered',
      `Moved ${target.area} > ${target.asset} ${direction} for ${target.catalogNo}`,
      target.catalogNo
    );
  };

  const addAsset = (asset: Asset): { success: boolean; error?: string } => {
    const cleanName = asset.asset.trim();
    const duplicate = assets.some(
      (a) =>
        a.area.toLowerCase() === asset.area.toLowerCase() &&
        a.asset.toLowerCase() === cleanName.toLowerCase()
    );
    if (duplicate) {
      return {
        success: false,
        error: `"${cleanName}" already exists in ${asset.area}.`,
      };
    }

    const cleanAsset: Asset = { ...asset, asset: cleanName };
    if (isManagerActor) {
      recordOutboxAsset(cleanAsset);
    }
    setAssets((prev) => sortAssetListAlpha([...prev, cleanAsset], 'asc'));
    logAction('Asset Created', `Created asset ${cleanName} in ${asset.area}`);
    recordLocationAudit(
      'asset_created',
      'Storage Unit Created',
      `Created ${asset.assetType} "${cleanName}" in ${asset.area}`,
      {
        area: asset.area,
        asset: cleanName,
        afterSummary: `${asset.area} > ${cleanName} (${asset.assetType})`,
      }
    );
    return { success: true };
  };

  const toggleAssetActive = (area: string, assetName: string) => {
    const existing = assets.find(
      (a) =>
        a.area.toLowerCase() === area.toLowerCase() &&
        a.asset.toLowerCase() === assetName.toLowerCase()
    );
    const nextActive = existing ? !existing.active : true;
    if (isManagerActor && existing && nextActive) {
      recordOutboxAsset({ ...existing, active: true });
    }
    setAssets((prev) =>
      prev.map((a) =>
        a.area.toLowerCase() === area.toLowerCase() &&
        a.asset.toLowerCase() === assetName.toLowerCase()
          ? { ...a, active: !a.active }
          : a
      )
    );
    logAction('Asset Status Toggled', `Toggled active state for ${assetName} in ${area}`);
    recordLocationAudit(
      'asset_toggled',
      nextActive ? 'Storage Unit Reactivated' : 'Storage Unit Deactivated',
      `${nextActive ? 'Reactivated' : 'Deactivated'} "${assetName}" in ${area}`,
      {
        area,
        asset: assetName,
        beforeSummary: existing?.active ? 'Active' : 'Inactive',
        afterSummary: nextActive ? 'Active' : 'Inactive',
      }
    );
  };

  const renameAsset = (
    area: string,
    oldName: string,
    newName: string
  ): { success: boolean; updatedLocations?: number; error?: string } => {
    const cleanNew = newName.trim();
    if (!cleanNew) {
      return { success: false, error: 'Asset name cannot be empty.' };
    }
    if (oldName.trim() === cleanNew) {
      return { success: true, updatedLocations: 0 };
    }

    const collision = assets.some(
      (a) =>
        a.area.toLowerCase() === area.toLowerCase() &&
        a.asset.toLowerCase() === cleanNew.toLowerCase() &&
        a.asset.toLowerCase() !== oldName.toLowerCase()
    );
    if (collision) {
      return {
        success: false,
        error: `"${cleanNew}" already exists in ${area}.`,
      };
    }

    const updatedLocations = locations.filter(
      (loc) =>
        loc.active &&
        loc.area.toLowerCase() === area.toLowerCase() &&
        loc.asset.toLowerCase() === oldName.toLowerCase()
    ).length;

    setAssets((prev) =>
      prev.map((a) =>
        a.area.toLowerCase() === area.toLowerCase() &&
        a.asset.toLowerCase() === oldName.toLowerCase()
          ? { ...a, asset: cleanNew }
          : a
      )
    );

    const now = new Date().toISOString();
    setLocations((prev) =>
      prev.map((loc) =>
        loc.active &&
        loc.area.toLowerCase() === area.toLowerCase() &&
        loc.asset.toLowerCase() === oldName.toLowerCase()
          ? {
              ...loc,
              asset: cleanNew,
              lastVerified: now,
              verifiedBy: actorLabel,
            }
          : loc
      )
    );

    // Keep linked floor-plan fixtures in sync when renaming a storage unit
    setFloorMapLayout((prev) => {
      const areaLower = area.trim().toLowerCase();
      const oldLower = oldName.trim().toLowerCase();
      let changed = false;
      const next: FloorMapLayoutConfig = { ...prev };

      for (const [zoneKey, zone] of Object.entries(prev)) {
        if (!zone || !Array.isArray(zone.fixtures) || zone.fixtures.length === 0) continue;
        const zoneMatchesArea =
          zoneKey.trim().toLowerCase() === areaLower ||
          (zone.parentArea || '').trim().toLowerCase() === areaLower;
        if (!zoneMatchesArea) continue;

        let zoneChanged = false;
        const nextFixtures = zone.fixtures.map((fix) => {
          const fixAssetLower = (fix.assetName || '').trim().toLowerCase();
          const fixLabelLower = fix.label.trim().toLowerCase();
          if (fixAssetLower === oldLower) {
            zoneChanged = true;
            return {
              ...fix,
              assetName: cleanNew,
              label: fixLabelLower === oldLower ? cleanNew : fix.label,
            };
          }
          if (!fix.assetName && fixLabelLower === oldLower) {
            zoneChanged = true;
            return {
              ...fix,
              assetName: cleanNew,
              label: cleanNew,
            };
          }
          return fix;
        });

        if (zoneChanged) {
          changed = true;
          next[zoneKey] = { ...zone, fixtures: nextFixtures };
        }
      }

      return changed ? next : prev;
    });

    if (isManagerActor) {
      const targetAsset = assets.find(
        (a) =>
          a.area.toLowerCase() === area.toLowerCase() &&
          a.asset.toLowerCase() === oldName.toLowerCase()
      );
      if (targetAsset) {
        recordOutboxAsset({ ...targetAsset, asset: cleanNew });
      }
      locations.forEach((loc) => {
        if (
          loc.active &&
          loc.area.toLowerCase() === area.toLowerCase() &&
          loc.asset.toLowerCase() === oldName.toLowerCase()
        ) {
          recordOutboxLocation({
            ...loc,
            asset: cleanNew,
            lastVerified: now,
            verifiedBy: actorLabel,
          });
        }
      });
    }

    logAction(
      'Asset Renamed',
      `Renamed "${oldName}" to "${cleanNew}" in ${area} (${updatedLocations} mapped items updated)`
    );
    recordLocationAudit(
      'asset_renamed',
      'Storage Unit Renamed',
      `Renamed "${oldName}" to "${cleanNew}" in ${area} (${updatedLocations} mapped item(s) updated)`,
      {
        area,
        asset: cleanNew,
        beforeSummary: `${area} > ${oldName}`,
        afterSummary: `${area} > ${cleanNew}`,
      }
    );
    return { success: true, updatedLocations };
  };

  const moveAsset = (fromArea: string, assetName: string, toArea: string): number => {
    if (fromArea.toLowerCase() === toArea.toLowerCase()) return 0;

    const affectedLocations = locations.filter(
      (loc) =>
        loc.active &&
        loc.area.toLowerCase() === fromArea.toLowerCase() &&
        loc.asset.toLowerCase() === assetName.toLowerCase()
    ).length;

    setAssets((prev) => {
      const filtered = prev.filter(
        (a) =>
          !(
            a.area.toLowerCase() === toArea.toLowerCase() &&
            a.asset.toLowerCase() === assetName.toLowerCase()
          )
      );
      return filtered.map((a) =>
        a.area.toLowerCase() === fromArea.toLowerCase() &&
        a.asset.toLowerCase() === assetName.toLowerCase()
          ? { ...a, area: toArea }
          : a
      );
    });

    const now = new Date().toISOString();
    setLocations((prev) =>
      prev.map((loc) =>
        loc.active &&
        loc.area.toLowerCase() === fromArea.toLowerCase() &&
        loc.asset.toLowerCase() === assetName.toLowerCase()
          ? {
              ...loc,
              area: toArea,
              lastVerified: now,
              verifiedBy: actorLabel,
            }
          : loc
      )
    );

    // Unlink any blueprint fixture in the source area that still pointed to the moved asset
    setFloorMapLayout((prev) => {
      const fromLower = fromArea.trim().toLowerCase();
      const assetLower = assetName.trim().toLowerCase();
      let changed = false;
      const next: FloorMapLayoutConfig = { ...prev };

      for (const [zoneKey, zone] of Object.entries(prev)) {
        if (!zone || !Array.isArray(zone.fixtures) || zone.fixtures.length === 0) continue;
        const zoneMatchesFrom =
          zoneKey.trim().toLowerCase() === fromLower ||
          (zone.parentArea || '').trim().toLowerCase() === fromLower;
        if (!zoneMatchesFrom) continue;

        let zoneChanged = false;
        const nextFixtures = zone.fixtures.map((fix) => {
          if ((fix.assetName || '').trim().toLowerCase() === assetLower) {
            zoneChanged = true;
            const { assetName: _cleared, ...rest } = fix;
            return rest;
          }
          return fix;
        });

        if (zoneChanged) {
          changed = true;
          next[zoneKey] = { ...zone, fixtures: nextFixtures };
        }
      }

      return changed ? next : prev;
    });

    if (isManagerActor) {
      const targetAsset = assets.find(
        (a) =>
          a.area.toLowerCase() === fromArea.toLowerCase() &&
          a.asset.toLowerCase() === assetName.toLowerCase()
      );
      if (targetAsset) {
        recordOutboxAsset({ ...targetAsset, area: toArea });
      }
      locations.forEach((loc) => {
        if (
          loc.active &&
          loc.area.toLowerCase() === fromArea.toLowerCase() &&
          loc.asset.toLowerCase() === assetName.toLowerCase()
        ) {
          recordOutboxLocation({
            ...loc,
            area: toArea,
            lastVerified: now,
            verifiedBy: actorLabel,
          });
        }
      });
    }

    logAction(
      'Asset Moved',
      `Moved ${assetName} from ${fromArea} to ${toArea} (${affectedLocations} mapped items updated)`
    );
    recordLocationAudit(
      'asset_moved',
      'Storage Unit Moved',
      `Moved "${assetName}" from ${fromArea} to ${toArea} (${affectedLocations} mapped item(s) updated)`,
      {
        area: toArea,
        asset: assetName,
        beforeSummary: `${fromArea} > ${assetName}`,
        afterSummary: `${toArea} > ${assetName}`,
      }
    );
    return affectedLocations;
  };

  const deleteAsset = (area: string, assetName: string): number => {
    const deactivatedCount = locations.filter(
      (loc) =>
        loc.active &&
        loc.area.toLowerCase() === area.toLowerCase() &&
        loc.asset.toLowerCase() === assetName.toLowerCase()
    ).length;

    setAssets((prev) =>
      prev.filter(
        (a) =>
          !(
            a.area.toLowerCase() === area.toLowerCase() &&
            a.asset.toLowerCase() === assetName.toLowerCase()
          )
      )
    );

    setLocations((prev) =>
      prev.map((loc) =>
        loc.active &&
        loc.area.toLowerCase() === area.toLowerCase() &&
        loc.asset.toLowerCase() === assetName.toLowerCase()
          ? { ...loc, active: false }
          : loc
      )
    );

    logAction(
      'Asset Deleted',
      `Deleted ${assetName} from ${area} (${deactivatedCount} location mappings unassigned)`
    );
    recordLocationAudit(
      'asset_deleted',
      'Storage Unit Deleted',
      `Deleted "${assetName}" from ${area} (${deactivatedCount} location mapping(s) deactivated)`,
      {
        area,
        asset: assetName,
        beforeSummary: `${area} > ${assetName}`,
        afterSummary: 'Deleted',
      }
    );
    return deactivatedCount;
  };

  const sortAssetsAlphabetically = (
    direction: 'asc' | 'desc' = 'asc',
    zoneFilter: string = 'All'
  ) => {
    setAssets((prev) => {
      if (zoneFilter === 'All') {
        return sortAssetListAlpha(prev, direction);
      }
      const inZone = prev.filter((a) => a.area.toLowerCase() === zoneFilter.toLowerCase());
      const sortedZone = sortAssetListAlpha(inZone, direction);
      let zoneIdx = 0;
      return prev.map((item) =>
        item.area.toLowerCase() === zoneFilter.toLowerCase() ? sortedZone[zoneIdx++] : item
      );
    });
    logAction(
      'Assets Sorted',
      `Sorted storage registry ${direction === 'asc' ? 'A–Z' : 'Z–A'} (${zoneFilter})`
    );
  };

  const moveAssetOrder = (
    area: string,
    assetName: string,
    direction: 'up' | 'down',
    zoneFilter: string = 'All'
  ) => {
    setAssets((prev) => {
      const matchingIndices: number[] = [];
      prev.forEach((item, idx) => {
        if (
          zoneFilter === 'All' ||
          item.area.toLowerCase() === zoneFilter.toLowerCase()
        ) {
          matchingIndices.push(idx);
        }
      });

      const targetMatchPos = matchingIndices.findIndex(
        (idx) =>
          prev[idx].area.toLowerCase() === area.toLowerCase() &&
          prev[idx].asset.toLowerCase() === assetName.toLowerCase()
      );

      if (targetMatchPos === -1) return prev;
      const swapMatchPos = direction === 'up' ? targetMatchPos - 1 : targetMatchPos + 1;
      if (swapMatchPos < 0 || swapMatchPos >= matchingIndices.length) return prev;

      const idxA = matchingIndices[targetMatchPos];
      const idxB = matchingIndices[swapMatchPos];

      const next = [...prev];
      const temp = next[idxA];
      next[idxA] = next[idxB];
      next[idxB] = temp;
      return next;
    });
  };

  const getCategoryList = (category: HierarchyCategory): string[] => {
    if (category === 'areas') return areas;
    if (category === 'sections') return sections;
    return storageTypes;
  };

  const setCategoryList = (category: HierarchyCategory, next: string[]) => {
    if (category === 'areas') setAreas(next);
    else if (category === 'sections') setSections(next);
    else setStorageTypes(next);
  };

  const addHierarchyOption = (
    category: HierarchyCategory,
    value: string
  ): { success: boolean; error?: string } => {
    const clean = value.trim();
    if (!clean) return { success: false, error: 'Value cannot be empty.' };
    const list = getCategoryList(category);
    if (list.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      return { success: false, error: `"${clean}" already exists.` };
    }
    setCategoryList(category, [...list, clean]);
    logAction('Hierarchy Option Added', `Added "${clean}" to ${category}`);
    return { success: true };
  };

  const renameHierarchyOption = (
    category: HierarchyCategory,
    oldValue: string,
    newValue: string
  ): { success: boolean; error?: string } => {
    const cleanNew = newValue.trim();
    if (!cleanNew) return { success: false, error: 'Value cannot be empty.' };
    if (oldValue === cleanNew) return { success: true };

    const list = getCategoryList(category);
    if (
      list.some(
        (item) =>
          item.toLowerCase() === cleanNew.toLowerCase() &&
          item.toLowerCase() !== oldValue.toLowerCase()
      )
    ) {
      return { success: false, error: `"${cleanNew}" already exists.` };
    }

    setCategoryList(
      category,
      list.map((item) => (item === oldValue ? cleanNew : item))
    );

    if (category === 'areas') {
      setAssets((prev) =>
        prev.map((a) =>
          a.area.toLowerCase() === oldValue.toLowerCase() ? { ...a, area: cleanNew } : a
        )
      );
      setLocations((prev) =>
        prev.map((loc) =>
          loc.area.toLowerCase() === oldValue.toLowerCase() ? { ...loc, area: cleanNew } : loc
        )
      );
      setFloorMapLayout((prev) => {
        if (!prev[oldValue]) return prev;
        const copy = { ...prev };
        copy[cleanNew] = {
          ...copy[oldValue],
          shortLabel: copy[oldValue].shortLabel === oldValue.slice(0, 18) ? cleanNew.slice(0, 18) : copy[oldValue].shortLabel,
        };
        delete copy[oldValue];
        return copy;
      });
    } else if (category === 'sections') {
      setLocations((prev) =>
        prev.map((loc) =>
          (loc.section || '').toLowerCase() === oldValue.toLowerCase()
            ? { ...loc, section: cleanNew }
            : loc
        )
      );
    }

    logAction('Hierarchy Option Renamed', `Renamed "${oldValue}" to "${cleanNew}" in ${category}`);
    return { success: true };
  };

  const removeHierarchyOption = (category: HierarchyCategory, value: string) => {
    const list = getCategoryList(category);
    setCategoryList(
      category,
      list.filter((item) => item !== value)
    );
    logAction('Hierarchy Option Removed', `Removed "${value}" from ${category}`);
  };

  const moveHierarchyOptionOrder = (
    category: HierarchyCategory,
    value: string,
    direction: 'up' | 'down'
  ) => {
    const list = getCategoryList(category);
    const idx = list.indexOf(value);
    if (idx === -1) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= list.length) return;
    const next = [...list];
    const tmp = next[idx];
    next[idx] = next[swapIdx];
    next[swapIdx] = tmp;
    setCategoryList(category, next);
  };

  const wipeDatabase = () => {
    setSupplies([]);
    setLocations([]);
    setSubstituteLinks([]);
    markAnalyticsDirty('analytics', 'monthlyUsage', 'txFingerprints', 'usagePacing');
    setAnalyticsState(EMPTY_ANALYTICS_STATE);
    logAction('Database Wiped', 'Active inventory database wiped by Administrator');
  };

  const resetToDefaults = () => {
    setSupplies(INITIAL_SUPPLIES);
    setLocations(INITIAL_LOCATIONS);
    setAssets(sortAssetListAlpha(INITIAL_ASSETS, 'asc'));
    setAreas(DEFAULT_AREAS);
    setSections(INITIAL_SUB_ZONES);
    setStorageTypes(DEFAULT_POSITION_PREFIXES);
    setFloorMapLayout({});
    setFlaggedItems([]);
    setSubstituteLinks([]);
    markAnalyticsDirty('analytics', 'monthlyUsage', 'txFingerprints', 'usagePacing');
    setAnalyticsState(EMPTY_ANALYTICS_STATE);
    logAction('Defaults Restored', 'Restored initial clinical catalog, assets, and mappings');
  };

  const applyMainInventoryCSV = (
    baseSupplies: Supply[],
    csvText: string,
    mode: 'replace' | 'merge'
  ): {
    nextSupplies: Supply[];
    added: number;
    updated: number;
    errors: string[];
    diffs: AuditItemDiff[];
    categoryBreakdown: Record<string, number>;
  } => {
    const { supplies: parsed, errors } = parseQSightCSV(csvText);
    const diffs: AuditItemDiff[] = [];
    const categoryBreakdown: Record<string, number> = {};

    if (errors.length > 0 && parsed.length === 0) {
      return {
        nextSupplies: baseSupplies,
        added: 0,
        updated: 0,
        errors,
        diffs,
        categoryBreakdown,
      };
    }

    parsed.forEach((item) => {
      const key = item.category || item.department || 'Uncategorized';
      categoryBreakdown[key] = (categoryBreakdown[key] || 0) + 1;
    });

    let addedCount = 0;
    let updatedCount = 0;

    const activeMappedCatalogs = buildActiveMappedCatalogSet(locations);

    if (mode === 'replace') {
      const prevMetaByBaseCat = new Map<string, Supply>();
      baseSupplies.forEach((p) => {
        prevMetaByBaseCat.set(normalizeCatalogBase(p.catalogNo).toLowerCase(), p);
      });

      const incomingBaseSet = new Set<string>();
      const mappedReplace = parsed.map((s) => {
        const baseKey = normalizeCatalogBase(s.catalogNo).toLowerCase();
        incomingBaseSet.add(baseKey);
        const prior = prevMetaByBaseCat.get(baseKey);
        const isMapped =
          activeMappedCatalogs.has(s.catalogNo.trim().toLowerCase()) ||
          activeMappedCatalogs.has(baseKey) ||
          (prior ? activeMappedCatalogs.has(prior.catalogNo.trim().toLowerCase()) : false);

        if (prior) {
          diffs.push({
            catalogNo: prior.catalogNo,
            description: s.description,
            changeType: 'updated',
            summary: `Replaced in catalog • Qty ${prior.quantityOnHand} → ${s.quantityOnHand}`,
            category: s.category || prior.category,
            manufacturer: s.manufacturer || prior.manufacturer,
          });
        } else {
          diffs.push({
            catalogNo: s.catalogNo,
            description: s.description,
            changeType: 'added',
            summary: `Added in replace sync • Qty ${s.quantityOnHand}`,
            category: s.category,
            manufacturer: s.manufacturer,
          });
        }

        return {
          ...s,
          // Preserve exact prior catalogNo for mapped items so location links never detach on formatting changes
          catalogNo: prior && isMapped ? prior.catalogNo : s.catalogNo,
          alias: mergeAliasStrings(prior?.alias, s.alias),
          category: s.category || prior?.category,
          criticalityTier: prior?.criticalityTier ?? s.criticalityTier,
          rgCritical: prior?.rgCritical ?? s.rgCritical,
          isTrunkStock: prior?.isTrunkStock ?? s.isTrunkStock,
          isResearch: prior?.isResearch ?? s.isResearch,
          hasNoLocation: prior?.hasNoLocation ?? s.hasNoLocation,
          nonBillable: prior?.nonBillable ?? s.nonBillable,
          ifuUrl: prior?.ifuUrl ?? s.ifuUrl,
          lastUsedDate: prior?.lastUsedDate ?? s.lastUsedDate,
          lastOrderDate: prior?.lastOrderDate ?? s.lastOrderDate,
          lastReceiptDate: prior?.lastReceiptDate ?? s.lastReceiptDate,
          dateFirstAdded: prior?.dateFirstAdded ?? s.dateFirstAdded,
          isArchived: isMapped ? false : (prior?.isArchived ?? s.isArchived),
          archivedReason: isMapped ? undefined : (prior?.archivedReason ?? s.archivedReason),
          archivedAt: isMapped ? undefined : (prior?.archivedAt ?? s.archivedAt),
          lifecycleStatus: prior?.lifecycleStatus ?? s.lifecycleStatus,
          backorderEta: prior?.backorderEta ?? s.backorderEta,
          backorderNote: prior?.backorderNote ?? s.backorderNote,
          replacedByCatalogNo: prior?.replacedByCatalogNo ?? s.replacedByCatalogNo,
        };
      });

      // CRITICAL PROTECTION: Never drop a previously mapped item during a Replace-mode CSV upload
      const preservedMappedSupplies: Supply[] = [];
      for (const prior of baseSupplies) {
        const baseKey = normalizeCatalogBase(prior.catalogNo).toLowerCase();
        if (incomingBaseSet.has(baseKey)) continue;
        if (
          activeMappedCatalogs.has(prior.catalogNo.trim().toLowerCase()) ||
          activeMappedCatalogs.has(baseKey)
        ) {
          preservedMappedSupplies.push({
            ...prior,
            quantityOnHand: 0,
            isArchived: false,
            archivedReason: undefined,
            archivedAt: undefined,
          });
        }
      }

      const mergedReplace = deduplicateSupplies([...mappedReplace, ...preservedMappedSupplies]);

      addedCount = mergedReplace.length;
      return {
        nextSupplies: mergedReplace,
        added: addedCount,
        updated: 0,
        errors,
        diffs: diffs.slice(0, 120),
        categoryBreakdown,
      };
    }

    const next = [...baseSupplies];
    parsed.forEach((s) => {
      const incomingBase = normalizeCatalogBase(s.catalogNo).toLowerCase();
      const idx = next.findIndex(
        (existing) =>
          existing.catalogNo.toLowerCase() === s.catalogNo.toLowerCase() ||
          normalizeCatalogBase(existing.catalogNo).toLowerCase() === incomingBase
      );

      if (idx !== -1) {
        const existing = next[idx];
        const isMapped =
          activeMappedCatalogs.has(existing.catalogNo.trim().toLowerCase()) ||
          activeMappedCatalogs.has(incomingBase);
        diffs.push({
          catalogNo: existing.catalogNo,
          description: s.description,
          changeType: 'updated',
          summary: `Qty ${existing.quantityOnHand} → ${s.quantityOnHand}`,
          category: s.category || existing.category,
          manufacturer: s.manufacturer || existing.manufacturer,
        });
        next[idx] = {
          ...existing,
          ...s,
          // Keep existing catalogNo on mapped items so location links stay exact
          catalogNo: isMapped ? existing.catalogNo : s.catalogNo,
          category: s.category || existing.category,
          productId: mergeProductIdStrings(existing.productId, s.productId),
          alias: mergeAliasStrings(existing.alias, s.alias),
          criticalityTier: existing.criticalityTier,
          rgCritical: existing.rgCritical,
          isTrunkStock: existing.isTrunkStock,
          isResearch: existing.isResearch,
          hasNoLocation: existing.hasNoLocation,
          nonBillable: existing.nonBillable,
          ifuUrl: existing.ifuUrl,
          lastUsedDate: existing.lastUsedDate,
          lastOrderDate: existing.lastOrderDate,
          lastReceiptDate: existing.lastReceiptDate,
          dateFirstAdded: existing.dateFirstAdded,
          isArchived: existing.isArchived,
          archivedReason: existing.archivedReason,
          archivedAt: existing.archivedAt,
          lifecycleStatus: existing.lifecycleStatus,
          backorderEta: existing.backorderEta,
          backorderNote: existing.backorderNote,
          replacedByCatalogNo: existing.replacedByCatalogNo,
        };
        updatedCount++;
      } else {
        diffs.push({
          catalogNo: s.catalogNo,
          description: s.description,
          changeType: 'added',
          summary: `New item • Qty ${s.quantityOnHand}`,
          category: s.category,
          manufacturer: s.manufacturer,
        });
        next.push(s);
        addedCount++;
      }
    });

    return {
      nextSupplies: deduplicateSupplies(next),
      added: addedCount,
      updated: updatedCount,
      errors,
      diffs: diffs.slice(0, 120),
      categoryBreakdown,
    };
  };

  const applyAliasesCSV = (baseSupplies: Supply[], csvText: string) => {
    const { entries, skippedRows, errors } = parseAliasCSV(csvText);
    if (errors.length > 0 && entries.length === 0) {
      return {
        nextSupplies: baseSupplies,
        matchedAndUpdated: 0,
        createdNewItems: 0,
        skippedRows,
        errors,
      };
    }

    const next = [...baseSupplies];
    let matchedAndUpdated = 0;
    let createdNewItems = 0;

    for (const entry of entries) {
      const cleanCat = entry.catalogNo.trim();
      const baseCatLower = normalizeCatalogBase(cleanCat).toLowerCase();

      const existingIdx = next.findIndex(
        (s) =>
          s.catalogNo.toLowerCase() === cleanCat.toLowerCase() ||
          normalizeCatalogBase(s.catalogNo).toLowerCase() === baseCatLower
      );

      if (existingIdx !== -1) {
        const current = next[existingIdx];
        const mergedAlias = mergeAliasStrings(current.alias, entry.alias);
        if (mergedAlias !== current.alias) {
          matchedAndUpdated++;
          next[existingIdx] = { ...current, alias: mergedAlias };
        }
      } else {
        createdNewItems++;
        next.push({
          catalogNo: cleanCat,
          description: entry.alias,
          alias: entry.alias,
          quantityOnHand: 0,
          department: guessDepartment(entry.alias, entry.alias),
        });
      }
    }

    return {
      nextSupplies: deduplicateSupplies(next),
      matchedAndUpdated,
      createdNewItems,
      skippedRows,
      errors,
    };
  };

  const importAliasesCSV = (csvText: string, fileName?: string) => {
    const res = applyAliasesCSV(supplies, csvText);
    if (res.matchedAndUpdated > 0 || res.createdNewItems > 0) {
      setSupplies(res.nextSupplies);
      logAction(
        'Standard Names / Aliases Synced',
        `Merged ${res.matchedAndUpdated} existing items and added ${res.createdNewItems} new catalog items.`,
        undefined,
        {
          fileNames: fileName ? [fileName] : undefined,
          uploadKinds: ['alias_sheet'],
          addedCount: res.createdNewItems,
          updatedCount: res.matchedAndUpdated,
        }
      );
    }
    return {
      matchedAndUpdated: res.matchedAndUpdated,
      createdNewItems: res.createdNewItems,
      skippedRows: res.skippedRows,
      errors: res.errors,
    };
  };

  const importCSV = (csvText: string, mode: 'replace' | 'merge', fileName?: string) => {
    const firstLine = (csvText.split(/\r?\n/)[0] || '').toLowerCase();
    const isAliasOnlySheet =
      (firstLine.includes('standard supply name') || firstLine.includes('cat/ref')) &&
      !firstLine.includes('quantity') &&
      !firstLine.includes('par level');

    if (isAliasOnlySheet && mode === 'merge') {
      const res = importAliasesCSV(csvText, fileName);
      return {
        added: res.createdNewItems,
        updated: res.matchedAndUpdated,
        errors: [...res.errors, ...res.skippedRows],
      };
    }

    const res = applyMainInventoryCSV(supplies, csvText, mode);
    if (res.errors.length === 0 || res.added > 0 || res.updated > 0) {
      const mappedSet = buildActiveMappedCatalogSet(locations);
      const swept = applyAutoArchiveRule(res.nextSupplies, Date.now(), mappedSet);
      setSupplies(swept.nextSupplies);
      const todaySnap = buildDailySnapshot(swept.nextSupplies, getTodayDateString());
      markAnalyticsDirty('analytics');
      setAnalyticsState((prev) => ({
        ...prev,
        snapshots: mergeInventorySnapshots(prev.snapshots, todaySnap),
      }));
      const span = extractDateSpanFromCSV(csvText);
      logAction(
        'CSV Sync Completed',
        `Imported ${res.added + res.updated} products (${mode} mode) & saved daily snapshot`,
        undefined,
        {
          fileNames: fileName ? [fileName] : undefined,
          uploadKinds: ['main_inventory'],
          dateSpanMin: span.min,
          dateSpanMax: span.max,
          totalRows: span.rowCount,
          addedCount: res.added,
          updatedCount: res.updated,
          autoArchivedCount: swept.newlyArchivedCount,
          categoryBreakdown: res.categoryBreakdown,
          itemDiffs: res.diffs,
        }
      );
    }

    return { added: res.added, updated: res.updated, errors: res.errors };
  };

  const commitSmartFiles = async (
    previews: SmartFilePreview[],
    mainInventoryMode: 'merge' | 'replace'
  ): Promise<SmartSyncResult> => {
    let workingSupplies = [...supplies];
    let workingAnalytics: AnalyticsState = { ...analyticsState };
    const result: SmartSyncResult = { errors: [] };
    const touchedSlices = new Set<AnalyticsSliceKey>();

    const hasTransactionFile = previews.some(
      (f) => f.kind === 'transaction_detail' && Boolean(f.csvText)
    );
    if (hasTransactionFile) {
      const loadedFingerprints = await ensureTxFingerprintsLoaded();
      workingAnalytics = {
        ...workingAnalytics,
        seenTxFingerprints: loadedFingerprints,
      };
    }

    const allDiffs: AuditItemDiff[] = [];
    const combinedCategoryBreakdown: Record<string, number> = {};
    const pendingCloudArchiveRows: Record<string, ArchivedTxRow[]> = {};
    let overallMinDate: string | undefined;
    let overallMaxDate: string | undefined;
    let totalRowsCount = 0;

    for (const file of previews) {
      if (file.kind === 'unknown' || !file.csvText) continue;

      const span = extractDateSpanFromCSV(file.csvText);
      totalRowsCount += span.rowCount;
      if (span.min && (!overallMinDate || span.min < overallMinDate)) overallMinDate = span.min;
      if (span.max && (!overallMaxDate || span.max > overallMaxDate)) overallMaxDate = span.max;

      if (file.kind === 'main_inventory') {
        const res = applyMainInventoryCSV(workingSupplies, file.csvText, mainInventoryMode);
        workingSupplies = res.nextSupplies;
        result.errors.push(...res.errors);
        allDiffs.push(...res.diffs);
        Object.entries(res.categoryBreakdown).forEach(([k, v]) => {
          combinedCategoryBreakdown[k] = (combinedCategoryBreakdown[k] || 0) + v;
        });
        const today = getTodayDateString();
        const snap = buildDailySnapshot(workingSupplies, today);
        workingAnalytics = {
          ...workingAnalytics,
          snapshots: mergeInventorySnapshots(workingAnalytics.snapshots, snap),
        };
        touchedSlices.add('analytics');
        result.mainInventory = {
          added: res.added,
          updated: res.updated,
          snapshotDate: today,
        };
      } else if (file.kind === 'lot_expiration') {
        const lotRes = parseLotExpirationCSV(file.csvText);
        result.errors.push(...lotRes.errors);
        if (Object.keys(lotRes.lotSummaries).length > 0) {
          workingSupplies = workingSupplies.map((s) => {
            const lotInfo = lotRes.lotSummaries[s.catalogNo.trim().toUpperCase()];
            if (lotInfo?.unitPrice && s.unitCost === undefined) {
              return { ...s, unitCost: lotInfo.unitPrice };
            }
            return s;
          });
          workingAnalytics = {
            ...workingAnalytics,
            lotSummaries: lotRes.lotSummaries,
            lotLastSyncedAt: new Date().toISOString(),
          };
          touchedSlices.add('analytics');
          result.lotExpiration = {
            skusUpdated: Object.keys(lotRes.lotSummaries).length,
            expiring60dUnits: lotRes.expiring60dUnits,
            missingLotAlerts: lotRes.missingLotAlerts,
          };
        }
      } else if (file.kind === 'transaction_detail') {
        const txRes = parseTransactionDetailCSV(
          file.csvText,
          workingSupplies,
          locations,
          workingAnalytics.lotSummaries,
          workingAnalytics.transactionRollups,
          workingAnalytics.seenTxFingerprints,
          workingAnalytics.monthlyUsageRollups || {}
        );
        result.errors.push(...txRes.errors);
        workingAnalytics = {
          ...workingAnalytics,
          transactionRollups: txRes.rollups,
          monthlyUsageRollups: txRes.monthlyRollups,
          seenTxFingerprints: txRes.seenFingerprints,
          txLastSyncedAt: new Date().toISOString(),
        };
        touchedSlices.add('analytics');
        touchedSlices.add('monthlyUsage');
        touchedSlices.add('txFingerprints');
        Object.entries(txRes.monthlyArchiveRows || {}).forEach(([mk, rows]) => {
          if (!pendingCloudArchiveRows[mk]) pendingCloudArchiveRows[mk] = [];
          pendingCloudArchiveRows[mk].push(...rows);
        });
        result.transactionDetail = {
          daysUpdated: txRes.daysUpdated,
          newRowsProcessed: txRes.newRowsProcessed,
          duplicatesSkipped: txRes.duplicatesSkipped,
          stockedInstantAdds: txRes.stockedInstantAddsCount,
          wasteEvents: txRes.wasteEventsCount,
        };
      } else if (file.kind === 'usage_pacing') {
        const pacingRes = parseUsagePacingCSV(file.csvText);
        result.errors.push(...pacingRes.errors);
        const skuCount = Object.keys(pacingRes.records).length;
        if (skuCount > 0) {
          workingSupplies = workingSupplies.map((s) => {
            const rec = pacingRes.records[s.catalogNo.trim().toUpperCase()];
            if (!rec) return s;

            const bestUsed =
              rec.lastDateUsed && s.lastUsedDate
                ? s.lastUsedDate > rec.lastDateUsed
                  ? s.lastUsedDate
                  : rec.lastDateUsed
                : rec.lastDateUsed || s.lastUsedDate;

            const bestOrder =
              rec.lastOrderDate && s.lastOrderDate
                ? s.lastOrderDate > rec.lastOrderDate
                  ? s.lastOrderDate
                  : rec.lastOrderDate
                : rec.lastOrderDate || s.lastOrderDate;

            const bestReceipt =
              rec.lastReceiptDate && s.lastReceiptDate
                ? s.lastReceiptDate > rec.lastReceiptDate
                  ? s.lastReceiptDate
                  : rec.lastReceiptDate
                : rec.lastReceiptDate || s.lastReceiptDate;

            const earliestAdded =
              rec.dateFirstAdded && s.dateFirstAdded
                ? s.dateFirstAdded < rec.dateFirstAdded
                  ? s.dateFirstAdded
                  : rec.dateFirstAdded
                : rec.dateFirstAdded || s.dateFirstAdded;

            return {
              ...s,
              category: rec.productType || s.category,
              unitCost: s.unitCost ?? rec.unitPrice,
              lastUsedDate: bestUsed,
              lastOrderDate: bestOrder,
              lastReceiptDate: bestReceipt,
              dateFirstAdded: earliestAdded,
            };
          });
          workingAnalytics = {
            ...workingAnalytics,
            usagePacing: {
              ...(workingAnalytics.usagePacing || {}),
              ...pacingRes.records,
            },
            usagePacingLastSyncedAt: new Date().toISOString(),
          };
          touchedSlices.add('usagePacing');
          result.usagePacing = {
            skusUpdated: skuCount,
            withLastUsedDate: pacingRes.withLastUsedDate,
          };
        }
      } else if (file.kind === 'alias_sheet') {
        const aliasRes = applyAliasesCSV(workingSupplies, file.csvText);
        workingSupplies = aliasRes.nextSupplies;
        result.errors.push(...aliasRes.errors);
        result.aliasSheet = {
          matchedAndUpdated: aliasRes.matchedAndUpdated,
          createdNewItems: aliasRes.createdNewItems,
        };
      }
    }

    const mappedSet = buildActiveMappedCatalogSet(locations);
    const swept = applyAutoArchiveRule(workingSupplies, Date.now(), mappedSet);
    setSupplies(swept.nextSupplies);
    if (touchedSlices.size > 0) {
      markAnalyticsDirty(...Array.from(touchedSlices));
      setAnalyticsState(workingAnalytics);
    }

    if (Object.keys(pendingCloudArchiveRows).length > 0) {
      archiveMonthlyTransactionsToCloud(pendingCloudArchiveRows).catch((err) => {
        console.warn('Background Cloud Storage archive skipped:', err);
      });
    }

    const summaryParts: string[] = [];
    if (result.mainInventory) {
      summaryParts.push(
        `Main (${result.mainInventory.added} added, ${result.mainInventory.updated} updated)`
      );
    }
    if (result.lotExpiration) {
      summaryParts.push(`Lots (${result.lotExpiration.skusUpdated} SKUs)`);
    }
    if (result.transactionDetail) {
      summaryParts.push(
        `Tx (${result.transactionDetail.newRowsProcessed} new rows, ${result.transactionDetail.duplicatesSkipped} dupes skipped)`
      );
    }
    if (result.usagePacing) {
      summaryParts.push(
        `Usage Pacing (${result.usagePacing.skusUpdated} SKUs, ${result.usagePacing.withLastUsedDate} with Last Used)`
      );
    }
    if (result.aliasSheet) {
      summaryParts.push(`Aliases (${result.aliasSheet.matchedAndUpdated} updated)`);
    }
    if (swept.newlyArchivedCount > 0) {
      summaryParts.push(`Auto-Archived (${swept.newlyArchivedCount} >365d inactive)`);
    }

    if (summaryParts.length > 0) {
      logAction('Smart Dropzone Sync', summaryParts.join(' • '), undefined, {
        fileNames: previews.filter((p) => p.kind !== 'unknown').map((p) => p.fileName),
        uploadKinds: previews.filter((p) => p.kind !== 'unknown').map((p) => p.kind),
        dateSpanMin: overallMinDate,
        dateSpanMax: overallMaxDate,
        totalRows: totalRowsCount,
        addedCount: result.mainInventory?.added || 0,
        updatedCount: result.mainInventory?.updated || 0,
        autoArchivedCount: swept.newlyArchivedCount,
        categoryBreakdown:
          Object.keys(combinedCategoryBreakdown).length > 0
            ? combinedCategoryBreakdown
            : undefined,
        itemDiffs: allDiffs.slice(0, 120),
      });
    }

    return result;
  };

  const exportCSV = () => {
    return exportSuppliesToCSV(supplies);
  };

  const exportFullSnapshotJSON = (): string => {
    const snapshot: FullSystemSnapshot = {
      version: 3,
      exportedAt: new Date().toISOString(),
      supplies,
      locations,
      assets,
      areas,
      sections,
      storageTypes,
      floorMapLayout,
      flaggedItems,
      substituteLinks,
      analyticsState,
    };
    return JSON.stringify(snapshot, null, 2);
  };

  const importFullSnapshotJSON = (
    jsonText: string
  ): { success: boolean; error?: string } => {
    try {
      const parsed = JSON.parse(jsonText) as Partial<FullSystemSnapshot>;
      if (
        !Array.isArray(parsed.supplies) ||
        !Array.isArray(parsed.locations) ||
        !Array.isArray(parsed.assets)
      ) {
        return {
          success: false,
          error: 'Invalid snapshot file: missing supplies, locations, or assets arrays.',
        };
      }
      const dedupedSupplies = deduplicateSupplies(parsed.supplies);
      setSupplies(dedupedSupplies);
      setLocations(parsed.locations);
      setAssets(parsed.assets);
      if (Array.isArray(parsed.areas) && parsed.areas.length > 0) setAreas(parsed.areas);
      if (Array.isArray(parsed.sections) && parsed.sections.length > 0) {
        setSections(parsed.sections);
      }
      if (Array.isArray(parsed.storageTypes) && parsed.storageTypes.length > 0) {
        setStorageTypes(parsed.storageTypes);
      }
      if (parsed.floorMapLayout && typeof parsed.floorMapLayout === 'object') {
        setFloorMapLayout(sanitizeFloorMapLayout(parsed.floorMapLayout));
      }
      if (Array.isArray(parsed.flaggedItems)) {
        setFlaggedItems(parsed.flaggedItems);
      }
      if (Array.isArray(parsed.substituteLinks)) {
        setSubstituteLinks(parsed.substituteLinks);
      }
      if (parsed.analyticsState) {
        const nextAnalytics = {
          ...EMPTY_ANALYTICS_STATE,
          ...parsed.analyticsState,
        };
        const restoreSlices: AnalyticsSliceKey[] = ['analytics'];
        if (
          nextAnalytics.monthlyUsageRollups &&
          Object.keys(nextAnalytics.monthlyUsageRollups).length > 0
        ) {
          restoreSlices.push('monthlyUsage');
        }
        if (
          Array.isArray(nextAnalytics.seenTxFingerprints) &&
          nextAnalytics.seenTxFingerprints.length > 0
        ) {
          restoreSlices.push('txFingerprints');
        }
        if (
          nextAnalytics.usagePacing &&
          Object.keys(nextAnalytics.usagePacing).length > 0
        ) {
          restoreSlices.push('usagePacing');
        }
        markAnalyticsDirty(...restoreSlices);
        setAnalyticsState(nextAnalytics);
      }
      logAction(
        'Full Backup Restored',
        `Restored ${dedupedSupplies.length} products, ${parsed.locations.length} location mappings, and ${parsed.assets.length} storage units.`
      );
      return { success: true };
    } catch {
      return { success: false, error: 'Unable to parse JSON backup file.' };
    }
  };

  const bulkEnrichFromGudid = async (): Promise<{
    success: boolean;
    enrichedItems: number;
    newGtinsAdded: number;
    error?: string;
  }> => {
    try {
      setIsSyncing(true);
      const res = await fetch('/api/udi-bulk-enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ supplies }),
      });

      if (!res.ok) {
        return {
          success: false,
          enrichedItems: 0,
          newGtinsAdded: 0,
          error: 'Bulk FDA GUDID sync failed on server.',
        };
      }

      const data = await res.json();
      if (Array.isArray(data.supplies)) {
        setSupplies(deduplicateSupplies(data.supplies));
      }

      logAction(
        'FDA GUDID Bulk Sync',
        `Pre-linked ${data.newGtinsAdded || 0} inner-pouch GTINs across ${
          data.enrichedItems || 0
        } products.`
      );

      return {
        success: true,
        enrichedItems: data.enrichedItems || 0,
        newGtinsAdded: data.newGtinsAdded || 0,
      };
    } catch {
      return {
        success: false,
        enrichedItems: 0,
        newGtinsAdded: 0,
        error: 'Unable to reach server for FDA GUDID sync.',
      };
    } finally {
      setIsSyncing(false);
    }
  };

  const getLocationsForSupply = (catalogNo: string) => {
    return locations.filter(
      (l) => l.catalogNo.toLowerCase() === catalogNo.toLowerCase() && l.active
    );
  };

  const getSuppliesForAsset = (area: string, asset: string) => {
    const locs = locations.filter(
      (l) =>
        l.area.toLowerCase() === area.toLowerCase() &&
        l.asset.toLowerCase() === asset.toLowerCase() &&
        l.active
    );
    const results: { supply: Supply; location: SupplyLocation }[] = [];
    locs.forEach((loc) => {
      const match = supplies.find(
        (s) => s.catalogNo.toLowerCase() === loc.catalogNo.toLowerCase()
      );
      if (match) {
        results.push({ supply: match, location: loc });
      }
    });
    return results;
  };

  const value = useMemo(
    () => ({
      supplies,
      locations,
      assets,
      areas,
      sections,
      storageTypes,
      floorMapLayout,
      updateFloorMapZone,
      setFloorMapLayout,
      activeRole,
      setActiveRole,
      flaggedItems,
      auditLogs,
      substituteLinks,
      analyticsState,
      isSyncing,
      cloudConnected,
      cloudWriteError,
      hasPendingCloudWrite,
      retryCloudSync,
      dismissCloudWriteError,
      locationAuditEvents,
      localRecoveryItems,
      syncLocalRecoveryToCloud,
      dismissLocalRecovery,
      reactivateLocation,
      restoreAllMappedArchivedSupplies,
      exportLocationAuditCSV,
      quickAdjustQuantity,
      updateSupply,
      setSupplyArchived,
      batchUpdateSupplies,
      runAutoArchiveSweep,
      reassignGtin,
      setSupplyCriticality,
      toggleSupplyRgCritical,
      setSupplyLifecycle,
      addSupply,
      flagSupply,
      resolveFlag,
      logFailedScan,
      addSubstituteLink,
      removeSubstituteLink,
      addLocation,
      modifyLocation,
      deactivateLocation,
      verifyLocation,
      setPrimaryLocation,
      moveLocationOrder,
      addAsset,
      toggleAssetActive,
      renameAsset,
      moveAsset,
      deleteAsset,
      sortAssetsAlphabetically,
      moveAssetOrder,
      addHierarchyOption,
      renameHierarchyOption,
      removeHierarchyOption,
      moveHierarchyOptionOrder,
      wipeDatabase,
      resetToDefaults,
      importCSV,
      importAliasesCSV,
      commitSmartFiles,
      exportCSV,
      exportFullSnapshotJSON,
      importFullSnapshotJSON,
      bulkEnrichFromGudid,
      getLocationsForSupply,
      getSuppliesForAsset,
    }),
    [
      supplies,
      locations,
      assets,
      areas,
      sections,
      storageTypes,
      floorMapLayout,
      activeRole,
      flaggedItems,
      auditLogs,
      substituteLinks,
      analyticsState,
      isSyncing,
      cloudConnected,
      cloudWriteError,
      hasPendingCloudWrite,
      locationAuditEvents,
      localRecoveryItems,
    ]
  );

  return <InventoryContext.Provider value={value}>{children}</InventoryContext.Provider>;
};

export const useInventory = () => {
  const context = useContext(InventoryContext);
  if (!context) {
    throw new Error('useInventory must be used within an InventoryProvider');
  }
  return context;
};