import React, { createContext, useContext, useState, useEffect, useMemo, useRef } from 'react';
import { doc, onSnapshot, setDoc, getDoc } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { useAuth } from './AuthContext';
import {
  Supply,
  Asset,
  SupplyLocation,
  UserRole,
  FlagReviewItem,
  AuditLogEntry,
  CriticalityTier,
  LifecycleStatus,
  SubstituteLink,
  AnalyticsState,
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
  getTodayDateString,
} from '../utils/qsightAnalyticsParsers';

export type HierarchyCategory = 'areas' | 'sections' | 'storageTypes';

export interface FullSystemSnapshot {
  version: number;
  exportedAt: string;
  supplies: Supply[];
  locations: SupplyLocation[];
  assets: Asset[];
  areas?: string[];
  sections?: string[];
  storageTypes?: string[];
  flaggedItems?: FlagReviewItem[];
  substituteLinks?: SubstituteLink[];
  analyticsState?: AnalyticsState;
}

const EMPTY_ANALYTICS_STATE: AnalyticsState = {
  snapshots: [],
  lotSummaries: {},
  transactionRollups: [],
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
    mode: 'replace' | 'merge'
  ) => { added: number; updated: number; errors: string[] };
  importAliasesCSV: (csvText: string) => {
    matchedAndUpdated: number;
    createdNewItems: number;
    skippedRows: string[];
    errors: string[];
  };
  commitSmartFiles: (
    previews: SmartFilePreview[],
    mainInventoryMode: 'merge' | 'replace'
  ) => SmartSyncResult;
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
  FLAGS: 'ep_portal_flags_v1',
  LOGS: 'ep_portal_logs_v1',
  SUBSTITUTES: 'ep_portal_substitutes_v1',
  ANALYTICS: 'ep_portal_analytics_v1',
};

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
  const skipNextAnalyticsWriteRef = useRef(false);
  const clientInstanceIdRef = useRef(
    `client-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  );

  useEffect(() => {
    let unsubscribeMaster: (() => void) | null = null;
    let unsubscribeAnalytics: (() => void) | null = null;
    let unsubscribeUsagePacing: (() => void) | null = null;
    let isCancelled = false;

    const initCloudSync = async () => {
      if (isFirebaseConfigured && db) {
        const masterDocRef = doc(db, 'portalState', 'master');
        const analyticsDocRef = doc(db, 'portalState', 'analytics');
        const usagePacingDocRef = doc(db, 'portalState', 'usagePacing');

        try {
          setIsSyncing(true);
          const snap = await getDoc(masterDocRef);

          if (!snap.exists() && !isCancelled) {
            await setDoc(
              masterDocRef,
              stripUndefined({
                supplies,
                locations,
                assets,
                areas,
                sections,
                storageTypes,
                flaggedItems,
                auditLogs,
                substituteLinks,
                updatedAt: new Date().toISOString(),
                updatedByClient: clientInstanceIdRef.current,
              })
            );
          }

          if (isCancelled) return;

          unsubscribeMaster = onSnapshot(
            masterDocRef,
            (docSnap) => {
              setCloudConnected(true);
              initialHydrationDoneRef.current = true;
              setIsSyncing(false);

              if (!docSnap.exists()) return;
              const data = docSnap.data();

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
              setIsSyncing(false);
            }
          );

          unsubscribeAnalytics = onSnapshot(
            analyticsDocRef,
            (docSnap) => {
              analyticsHydratedRef.current = true;
              if (!docSnap.exists()) return;
              const data = docSnap.data();
              if (data.updatedByClient === clientInstanceIdRef.current) {
                return;
              }

              let parsedCore: Partial<AnalyticsState> = data;
              if (typeof data.payloadJson === 'string') {
                try {
                  parsedCore = JSON.parse(data.payloadJson);
                } catch {
                  parsedCore = {};
                }
              }

              skipNextAnalyticsWriteRef.current = true;
              setAnalyticsState((prev) => ({
                ...prev,
                snapshots: Array.isArray(parsedCore.snapshots) ? parsedCore.snapshots : [],
                lotSummaries: parsedCore.lotSummaries || {},
                lotLastSyncedAt: parsedCore.lotLastSyncedAt,
                transactionRollups: Array.isArray(parsedCore.transactionRollups)
                  ? parsedCore.transactionRollups
                  : [],
                seenTxFingerprints: Array.isArray(parsedCore.seenTxFingerprints)
                  ? parsedCore.seenTxFingerprints
                  : [],
                txLastSyncedAt: parsedCore.txLastSyncedAt,
                failedScans: Array.isArray(parsedCore.failedScans) ? parsedCore.failedScans : [],
                epHubMetadata: parsedCore.epHubMetadata || {},
                updatedAt: data.updatedAt || parsedCore.updatedAt,
              }));
            },
            (err) => {
              console.warn('Firestore analytics listener error:', err);
              analyticsHydratedRef.current = true;
            }
          );

          unsubscribeUsagePacing = onSnapshot(
            usagePacingDocRef,
            (docSnap) => {
              if (!docSnap.exists()) return;
              const data = docSnap.data();
              if (data.updatedByClient === clientInstanceIdRef.current) {
                return;
              }

              let parsedPacing: Record<string, UsagePacingRecord> = {};
              if (typeof data.payloadJson === 'string') {
                try {
                  parsedPacing = JSON.parse(data.payloadJson);
                } catch {
                  parsedPacing = {};
                }
              }

              skipNextAnalyticsWriteRef.current = true;
              setAnalyticsState((prev) => ({
                ...prev,
                usagePacing: parsedPacing,
                usagePacingLastSyncedAt: data.updatedAt,
              }));
            },
            (err) => {
              console.warn('Firestore usagePacing listener error:', err);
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
      if (unsubscribeAnalytics) unsubscribeAnalytics();
      if (unsubscribeUsagePacing) unsubscribeUsagePacing();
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

    const timer = window.setTimeout(async () => {
      const payload = stripUndefined({
        supplies,
        locations,
        assets,
        areas,
        sections,
        storageTypes,
        flaggedItems,
        auditLogs,
        substituteLinks,
        updatedAt: new Date().toISOString(),
        updatedByClient: clientInstanceIdRef.current,
      });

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
    }, 200);

    return () => window.clearTimeout(timer);
  }, [
    supplies,
    locations,
    assets,
    areas,
    sections,
    storageTypes,
    flaggedItems,
    auditLogs,
    substituteLinks,
  ]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.ANALYTICS, JSON.stringify(analyticsState));
    } catch (e) {
      console.warn('Local analytics storage error', e);
    }

    if (!analyticsHydratedRef.current) return;
    if (skipNextAnalyticsWriteRef.current) {
      skipNextAnalyticsWriteRef.current = false;
      return;
    }

    const timer = window.setTimeout(async () => {
      if (isFirebaseConfigured && db) {
        const now = new Date().toISOString();
        const { usagePacing, usagePacingLastSyncedAt, ...coreAnalytics } = analyticsState;

        try {
          await setDoc(doc(db, 'portalState', 'analytics'), {
            payloadJson: JSON.stringify(coreAnalytics),
            updatedAt: now,
            updatedByClient: clientInstanceIdRef.current,
          });

          if (usagePacing && Object.keys(usagePacing).length > 0) {
            await setDoc(doc(db, 'portalState', 'usagePacing'), {
              payloadJson: JSON.stringify(usagePacing),
              updatedAt: usagePacingLastSyncedAt || now,
              updatedByClient: clientInstanceIdRef.current,
            });
          }
        } catch (err) {
          console.error('Failed to write analytics to Firestore:', err);
        }
      }
    }, 300);

    return () => window.clearTimeout(timer);
  }, [analyticsState]);

  const actorLabel = user?.displayName || user?.email || activeRole;

  const logAction = (action: string, details: string, catalogNo?: string) => {
    const newLog: AuditLogEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
      action,
      userRole: activeRole,
      details: user ? `${details} (${actorLabel})` : details,
      catalogNo,
    };
    setAuditLogs((prev) => [newLog, ...prev.slice(0, 99)]);
  };

  const setActiveRole = (targetRole: UserRole) => {
    if (authRole === 'Administrator') {
      setRoleOverride(targetRole === authRole ? null : targetRole);
    }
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

  /**
   * Strips a GTIN from any wrong supply record currently holding it, attaches it
   * to targetCatalogNo, and optionally marks the associated discrepancy flag resolved.
   */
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
    setFlaggedItems([]);
    setSubstituteLinks([]);
    setAnalyticsState(EMPTY_ANALYTICS_STATE);
    logAction('Defaults Restored', 'Restored initial clinical catalog, assets, and mappings');
  };

  const applyMainInventoryCSV = (
    baseSupplies: Supply[],
    csvText: string,
    mode: 'replace' | 'merge'
  ): { nextSupplies: Supply[]; added: number; updated: number; errors: string[] } => {
    const { supplies: parsed, errors } = parseQSightCSV(csvText);
    if (errors.length > 0 && parsed.length === 0) {
      return { nextSupplies: baseSupplies, added: 0, updated: 0, errors };
    }

    let addedCount = 0;
    let updatedCount = 0;

    if (mode === 'replace') {
      const prevMetaByBaseCat = new Map<
        string,
        {
          alias?: string;
          category?: string;
          criticalityTier?: CriticalityTier;
          rgCritical?: boolean;
          isTrunkStock?: boolean;
          hasNoLocation?: boolean;
          nonBillable?: boolean;
          ifuUrl?: string;
          lastUsedDate?: string;
          lifecycleStatus?: LifecycleStatus;
          backorderEta?: string;
          backorderNote?: string;
          replacedByCatalogNo?: string;
        }
      >();
      baseSupplies.forEach((p) => {
        prevMetaByBaseCat.set(normalizeCatalogBase(p.catalogNo).toLowerCase(), {
          alias: p.alias,
          category: p.category,
          criticalityTier: p.criticalityTier,
          rgCritical: p.rgCritical,
          isTrunkStock: p.isTrunkStock,
          hasNoLocation: p.hasNoLocation,
          nonBillable: p.nonBillable,
          ifuUrl: p.ifuUrl,
          lastUsedDate: p.lastUsedDate,
          lifecycleStatus: p.lifecycleStatus,
          backorderEta: p.backorderEta,
          backorderNote: p.backorderNote,
          replacedByCatalogNo: p.replacedByCatalogNo,
        });
      });

      const mergedReplace = deduplicateSupplies(
        parsed.map((s) => {
          const prior = prevMetaByBaseCat.get(normalizeCatalogBase(s.catalogNo).toLowerCase());
          return {
            ...s,
            alias: mergeAliasStrings(prior?.alias, s.alias),
            category: s.category || prior?.category,
            criticalityTier: prior?.criticalityTier ?? s.criticalityTier,
            rgCritical: prior?.rgCritical ?? s.rgCritical,
            isTrunkStock: prior?.isTrunkStock ?? s.isTrunkStock,
            hasNoLocation: prior?.hasNoLocation ?? s.hasNoLocation,
            nonBillable: prior?.nonBillable ?? s.nonBillable,
            ifuUrl: prior?.ifuUrl ?? s.ifuUrl,
            lastUsedDate: prior?.lastUsedDate ?? s.lastUsedDate,
            lifecycleStatus: prior?.lifecycleStatus ?? s.lifecycleStatus,
            backorderEta: prior?.backorderEta ?? s.backorderEta,
            backorderNote: prior?.backorderNote ?? s.backorderNote,
            replacedByCatalogNo: prior?.replacedByCatalogNo ?? s.replacedByCatalogNo,
          };
        })
      );

      addedCount = mergedReplace.length;
      return { nextSupplies: mergedReplace, added: addedCount, updated: 0, errors };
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
        next[idx] = {
          ...existing,
          ...s,
          category: s.category || existing.category,
          productId: mergeProductIdStrings(existing.productId, s.productId),
          alias: mergeAliasStrings(existing.alias, s.alias),
          criticalityTier: existing.criticalityTier,
          rgCritical: existing.rgCritical,
          isTrunkStock: existing.isTrunkStock,
          hasNoLocation: existing.hasNoLocation,
          nonBillable: existing.nonBillable,
          ifuUrl: existing.ifuUrl,
          lastUsedDate: existing.lastUsedDate,
          lifecycleStatus: existing.lifecycleStatus,
          backorderEta: existing.backorderEta,
          backorderNote: existing.backorderNote,
          replacedByCatalogNo: existing.replacedByCatalogNo,
        };
        updatedCount++;
      } else {
        next.push(s);
        addedCount++;
      }
    });

    return {
      nextSupplies: deduplicateSupplies(next),
      added: addedCount,
      updated: updatedCount,
      errors,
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

  const importAliasesCSV = (csvText: string) => {
    const res = applyAliasesCSV(supplies, csvText);
    if (res.matchedAndUpdated > 0 || res.createdNewItems > 0) {
      setSupplies(res.nextSupplies);
      logAction(
        'Standard Names / Aliases Synced',
        `Merged ${res.matchedAndUpdated} existing items and added ${res.createdNewItems} new catalog items.`
      );
    }
    return {
      matchedAndUpdated: res.matchedAndUpdated,
      createdNewItems: res.createdNewItems,
      skippedRows: res.skippedRows,
      errors: res.errors,
    };
  };

  const importCSV = (csvText: string, mode: 'replace' | 'merge') => {
    const firstLine = (csvText.split(/\r?\n/)[0] || '').toLowerCase();
    const isAliasOnlySheet =
      (firstLine.includes('standard supply name') || firstLine.includes('cat/ref')) &&
      !firstLine.includes('quantity') &&
      !firstLine.includes('par level');

    if (isAliasOnlySheet && mode === 'merge') {
      const res = importAliasesCSV(csvText);
      return {
        added: res.createdNewItems,
        updated: res.matchedAndUpdated,
        errors: [...res.errors, ...res.skippedRows],
      };
    }

    const res = applyMainInventoryCSV(supplies, csvText, mode);
    if (res.errors.length === 0 || res.added > 0 || res.updated > 0) {
      setSupplies(res.nextSupplies);
      const todaySnap = buildDailySnapshot(res.nextSupplies, getTodayDateString());
      setAnalyticsState((prev) => ({
        ...prev,
        snapshots: mergeInventorySnapshots(prev.snapshots, todaySnap),
      }));
      logAction(
        'CSV Sync Completed',
        `Imported ${res.added + res.updated} products (${mode} mode) & saved daily snapshot`
      );
    }

    return { added: res.added, updated: res.updated, errors: res.errors };
  };

  const commitSmartFiles = (
    previews: SmartFilePreview[],
    mainInventoryMode: 'merge' | 'replace'
  ): SmartSyncResult => {
    let workingSupplies = [...supplies];
    let workingAnalytics: AnalyticsState = { ...analyticsState };
    const result: SmartSyncResult = { errors: [] };

    for (const file of previews) {
      if (file.kind === 'unknown' || !file.csvText) continue;

      if (file.kind === 'main_inventory') {
        const res = applyMainInventoryCSV(workingSupplies, file.csvText, mainInventoryMode);
        workingSupplies = res.nextSupplies;
        result.errors.push(...res.errors);
        const today = getTodayDateString();
        const snap = buildDailySnapshot(workingSupplies, today);
        workingAnalytics = {
          ...workingAnalytics,
          snapshots: mergeInventorySnapshots(workingAnalytics.snapshots, snap),
        };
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
          workingAnalytics.seenTxFingerprints
        );
        result.errors.push(...txRes.errors);
        workingAnalytics = {
          ...workingAnalytics,
          transactionRollups: txRes.rollups,
          seenTxFingerprints: txRes.seenFingerprints,
          txLastSyncedAt: new Date().toISOString(),
        };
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
            const bestDate =
              rec.lastDateUsed && s.lastUsedDate
                ? s.lastUsedDate > rec.lastDateUsed
                  ? s.lastUsedDate
                  : rec.lastDateUsed
                : rec.lastDateUsed || s.lastUsedDate;

            return {
              ...s,
              category: rec.productType || s.category,
              unitCost: s.unitCost ?? rec.unitPrice,
              lastUsedDate: bestDate,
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

    setSupplies(workingSupplies);
    setAnalyticsState(workingAnalytics);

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

    if (summaryParts.length > 0) {
      logAction('Smart Dropzone Sync', summaryParts.join(' • '));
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
      if (Array.isArray(parsed.flaggedItems)) {
        setFlaggedItems(parsed.flaggedItems);
      }
      if (Array.isArray(parsed.substituteLinks)) {
        setSubstituteLinks(parsed.substituteLinks);
      }
      if (parsed.analyticsState) {
        setAnalyticsState({
          ...EMPTY_ANALYTICS_STATE,
          ...parsed.analyticsState,
        });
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