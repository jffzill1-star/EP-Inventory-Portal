import React, { createContext, useContext, useState, useEffect, useMemo, useRef } from 'react';
import { doc, onSnapshot, setDoc, getDoc, updateDoc } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { useAuth } from './AuthContext';
import {
  Supply,
  Asset,
  SupplyLocation,
  UserRole,
  FlagReviewItem,
  AuditLogEntry,
  AuditLogMeta,
  AuditItemDiff,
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

const MASTER_WRITE_DEBOUNCE_MS = 1200;
const ANALYTICS_WRITE_DEBOUNCE_MS = 450;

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

  const initialHydrationDoneRef = useRef(false);
  const skipNextCloudWriteRef = useRef(false);
  const analyticsHydratedRef = useRef(false);
  const seededMasterRef = useRef(false);
  const legacyAnalyticsCheckedRef = useRef(false);
  const txFingerprintsLoadedRef = useRef(false);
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
  const pendingMasterPayloadRef = useRef<Record<string, unknown> | null>(null);
  const masterWriteTimerRef = useRef<number | null>(null);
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
              setCloudConnected(true);
              initialHydrationDoneRef.current = true;
              analyticsHydratedRef.current = true;
              setIsSyncing(false);

              if (!docSnap.exists()) {
                if (!seededMasterRef.current && !isCancelled) {
                  seededMasterRef.current = true;
                  void setDoc(
                    masterDocRef,
                    stripUndefined({
                      supplies,
                      locations,
                      assets,
                      areas,
                      sections,
                      storageTypes,
                      floorMapLayout: sanitizeFloorMapLayout(floorMapLayout),
                      flaggedItems,
                      auditLogs,
                      substituteLinks,
                      analyticsVersions: analyticsVersionsStateRef.current,
                      updatedAt: new Date().toISOString(),
                      updatedByClient: clientInstanceIdRef.current,
                    })
                  ).catch((err) => {
                    console.warn('Failed to seed initial master doc:', err);
                  });
                }
                return;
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

              const hasUpdates =
                Array.isArray(data.supplies) ||
                Array.isArray(data.locations) ||
                Array.isArray(data.assets) ||
                Array.isArray(data.areas) ||
                Array.isArray(data.sections) ||
                Array.isArray(data.storageTypes) ||
                Boolean(data.floorMapLayout && typeof data.floorMapLayout === 'object') ||
                Array.isArray(data.flaggedItems) ||
                Array.isArray(data.substituteLinks) ||
                (Array.isArray(data.auditLogs) && data.auditLogs.length > 0);

              if (!hasUpdates) return;

              skipNextCloudWriteRef.current = true;
              if (Array.isArray(data.supplies)) setSupplies(deduplicateSupplies(data.supplies));
              if (Array.isArray(data.locations)) setLocations(data.locations);
              if (Array.isArray(data.assets)) setAssets(data.assets);
              if (Array.isArray(data.areas) && data.areas.length > 0) setAreas(data.areas);
              if (Array.isArray(data.sections) && data.sections.length > 0) {
                setSections(data.sections);
              }
              if (Array.isArray(data.storageTypes) && data.storageTypes.length > 0) {
                setStorageTypes(data.storageTypes);
              }
              if (data.floorMapLayout && typeof data.floorMapLayout === 'object') {
                setFloorMapLayout(sanitizeFloorMapLayout(data.floorMapLayout as FloorMapLayoutConfig));
              }
              if (Array.isArray(data.flaggedItems)) setFlaggedItems(data.flaggedItems);
              if (Array.isArray(data.substituteLinks)) setSubstituteLinks(data.substituteLinks);
              if (Array.isArray(data.auditLogs) && data.auditLogs.length > 0) {
                setAuditLogs(data.auditLogs);
              }
            },
            (err) => {
              console.warn('Firestore snapshot listener error:', err);
              setCloudConnected(false);
              initialHydrationDoneRef.current = true;
              analyticsHydratedRef.current = true;
              setIsSyncing(false);
            }
          );
        } catch (err) {
          console.warn('Firestore initialization error:', err);
          setCloudConnected(false);
          initialHydrationDoneRef.current = true;
          analyticsHydratedRef.current = true;
          setIsSyncing(false);
        }
        return;
      }

      try {
        const res = await fetch('/api/state');
        if (res.ok) {
          const data = await res.json();
          if (data?.initialized && data?.state && !isCancelled) {
            skipNextCloudWriteRef.current = true;
            setSupplies(deduplicateSupplies(data.state.supplies || []));
            setLocations(data.state.locations || []);
            setAssets(data.state.assets || sortAssetListAlpha(INITIAL_ASSETS, 'asc'));
            if (Array.isArray(data.state.areas) && data.state.areas.length > 0) {
              setAreas(data.state.areas);
            }
            if (Array.isArray(data.state.sections) && data.state.sections.length > 0) {
              setSections(data.state.sections);
            }
            if (Array.isArray(data.state.storageTypes) && data.state.storageTypes.length > 0) {
              setStorageTypes(data.state.storageTypes);
            }
            if (data.state.floorMapLayout && typeof data.state.floorMapLayout === 'object') {
              setFloorMapLayout(data.state.floorMapLayout as FloorMapLayoutConfig);
            }
            setFlaggedItems(data.state.flaggedItems || []);
            if (Array.isArray(data.state.substituteLinks)) {
              setSubstituteLinks(data.state.substituteLinks);
            }
            if (Array.isArray(data.state.auditLogs) && data.state.auditLogs.length > 0) {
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

  const flushPendingMasterWrite = async () => {
    if (masterWriteTimerRef.current !== null) {
      window.clearTimeout(masterWriteTimerRef.current);
      masterWriteTimerRef.current = null;
    }

    const payload = pendingMasterPayloadRef.current;
    if (!payload) return;
    pendingMasterPayloadRef.current = null;

    if (isFirebaseConfigured && db) {
      try {
        setIsSyncing(true);
        await setDoc(doc(db, 'portalState', 'master'), payload);
        setCloudConnected(true);
      } catch (err) {
        console.error('Failed to write to Firestore:', err);
        setCloudConnected(false);
      } finally {
        setIsSyncing(false);
      }
      return;
    }

    try {
      await fetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch {
      // Offline
    }
  };

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && pendingMasterPayloadRef.current) {
        void flushPendingMasterWrite();
      }
    };
    const handlePageHide = () => {
      if (pendingMasterPayloadRef.current) {
        void flushPendingMasterWrite();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      if (masterWriteTimerRef.current !== null) {
        window.clearTimeout(masterWriteTimerRef.current);
        masterWriteTimerRef.current = null;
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

    if (!initialHydrationDoneRef.current) return;
    if (skipNextCloudWriteRef.current) {
      skipNextCloudWriteRef.current = false;
      return;
    }

    pendingMasterPayloadRef.current = stripUndefined({
      supplies,
      locations,
      assets,
      areas,
      sections,
      storageTypes,
      floorMapLayout: sanitizeFloorMapLayout(floorMapLayout),
      flaggedItems,
      auditLogs,
      substituteLinks,
      analyticsVersions: analyticsVersionsStateRef.current,
      updatedAt: new Date().toISOString(),
      updatedByClient: clientInstanceIdRef.current,
    });

    if (masterWriteTimerRef.current !== null) {
      window.clearTimeout(masterWriteTimerRef.current);
    }

    masterWriteTimerRef.current = window.setTimeout(() => {
      void flushPendingMasterWrite();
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

            if (pendingMasterPayloadRef.current && masterWriteTimerRef.current !== null) {
              pendingMasterPayloadRef.current = {
                ...pendingMasterPayloadRef.current,
                analyticsVersions: nextVersions,
              };
            } else {
              await updateDoc(doc(db!, 'portalState', 'master'), {
                analyticsVersions: nextVersions,
                updatedAt: now,
                updatedByClient: clientId,
              }).catch(() => {
                // Ignore if master document has not been created yet
              });
            }
          }
        } catch (err) {
          console.error('Failed to write compressed analytics to Firestore:', err);
        }
      }
    }, ANALYTICS_WRITE_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [analyticsState]);

  const actorLabel = user?.displayName || user?.email || activeRole;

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
    const { nextSupplies, newlyArchivedCount } = applyAutoArchiveRule(supplies);
    if (newlyArchivedCount > 0) {
      setSupplies(nextSupplies);
      logAction(
        '365-Day Auto-Archive',
        `Auto-archived ${newlyArchivedCount} item(s) with no activity in >365 days`,
        undefined,
        { autoArchivedCount: newlyArchivedCount }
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
    setLocations((prev) => [...prev, newLoc]);
    logAction(
      'Location Assigned',
      `Assigned ${loc.catalogNo} to ${loc.area} > ${loc.asset}`,
      loc.catalogNo
    );
    return newLoc;
  };

  const modifyLocation = (id: string, updates: Partial<SupplyLocation>) => {
    setLocations((prev) =>
      prev.map((l) =>
        l.id === id ? { ...l, ...updates, lastVerified: new Date().toISOString() } : l
      )
    );
    logAction('Location Modified', `Modified location ID ${id}`);
  };

  const deactivateLocation = (id: string) => {
    setLocations((prev) => prev.map((l) => (l.id === id ? { ...l, active: false } : l)));
    logAction('Location Deactivated', `Deactivated location ID ${id}`);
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

    setAssets((prev) => sortAssetListAlpha([...prev, { ...asset, asset: cleanName }], 'asc'));
    logAction('Asset Created', `Created asset ${cleanName} in ${asset.area}`);
    return { success: true };
  };

  const toggleAssetActive = (area: string, assetName: string) => {
    setAssets((prev) =>
      prev.map((a) =>
        a.area.toLowerCase() === area.toLowerCase() &&
        a.asset.toLowerCase() === assetName.toLowerCase()
          ? { ...a, active: !a.active }
          : a
      )
    );
    logAction('Asset Status Toggled', `Toggled active state for ${assetName} in ${area}`);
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

    logAction(
      'Asset Renamed',
      `Renamed "${oldName}" to "${cleanNew}" in ${area} (${updatedLocations} mapped items updated)`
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

    logAction(
      'Asset Moved',
      `Moved ${assetName} from ${fromArea} to ${toArea} (${affectedLocations} mapped items updated)`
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

    if (mode === 'replace') {
      const prevMetaByBaseCat = new Map<string, Supply>();
      baseSupplies.forEach((p) => {
        prevMetaByBaseCat.set(normalizeCatalogBase(p.catalogNo).toLowerCase(), p);
      });

      const mergedReplace = deduplicateSupplies(
        parsed.map((s) => {
          const prior = prevMetaByBaseCat.get(normalizeCatalogBase(s.catalogNo).toLowerCase());
          if (prior) {
            diffs.push({
              catalogNo: s.catalogNo,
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
            isArchived: prior?.isArchived ?? s.isArchived,
            archivedReason: prior?.archivedReason ?? s.archivedReason,
            archivedAt: prior?.archivedAt ?? s.archivedAt,
            lifecycleStatus: prior?.lifecycleStatus ?? s.lifecycleStatus,
            backorderEta: prior?.backorderEta ?? s.backorderEta,
            backorderNote: prior?.backorderNote ?? s.backorderNote,
            replacedByCatalogNo: prior?.replacedByCatalogNo ?? s.replacedByCatalogNo,
          };
        })
      );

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
        diffs.push({
          catalogNo: s.catalogNo,
          description: s.description,
          changeType: 'updated',
          summary: `Qty ${existing.quantityOnHand} → ${s.quantityOnHand}`,
          category: s.category || existing.category,
          manufacturer: s.manufacturer || existing.manufacturer,
        });
        next[idx] = {
          ...existing,
          ...s,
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
      const swept = applyAutoArchiveRule(res.nextSupplies);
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

    const swept = applyAutoArchiveRule(workingSupplies);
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