import React, { useState, useMemo, useEffect } from 'react';
import {
  Settings,
  Shield,
  Upload,
  Download,
  Trash2,
  RotateCcw,
  Boxes,
  Plus,
  CheckCircle2,
  AlertTriangle,
  History,
  Flag,
  FileJson,
  Sparkles,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  Edit2,
  ArrowRightLeft,
  Check,
  X,
  Layers,
  Database,
  Users,
  Barcode,
  Archive,
  ChevronRight,
  RefreshCw,
} from 'lucide-react';
import { useInventory, HierarchyCategory } from '../../context/InventoryContext';
import { useAuth } from '../../context/AuthContext';
import { UserRoleManager } from '../admin/UserRoleManager';
import { LocationAuditRecoveryPanel } from '../admin/LocationAuditRecoveryPanel';
import { ActivityDetailModal } from '../common/ActivityDetailModal';
import { DEFAULT_ASSET_TYPES } from '../../utils/inventoryLogic';
import { inspectSmartFiles } from '../../utils/qsightAnalyticsParsers';
import { resetAppCacheAndReload } from '../../utils/pwaCache';
import {
  UserRole,
  SmartFilePreview,
  SmartSyncResult,
  QSightFileKind,
  AuditLogEntry,
} from '../../types/inventory';

type AdminSectionPill = 'dropzone' | 'reviews' | 'hierarchy' | 'audit' | 'staff';

interface AdminSettingsViewProps {
  onOpenProduct?: (catalogNo: string) => void;
}

const FILE_KIND_BADGES: Record<QSightFileKind, { label: string; cls: string }> = {
  main_inventory: {
    label: 'Main Inventory',
    cls: 'bg-blue-100 text-[#0078D4] border-blue-200',
  },
  lot_expiration: {
    label: 'Lot & Expiration',
    cls: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  },
  transaction_detail: {
    label: 'Transaction Detail',
    cls: 'bg-purple-100 text-purple-800 border-purple-200',
  },
  usage_pacing: {
    label: 'Usage Pacing',
    cls: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  },
  alias_sheet: {
    label: 'Alias Sheet',
    cls: 'bg-amber-100 text-amber-800 border-amber-200',
  },
  unknown: {
    label: 'Unrecognized',
    cls: 'bg-red-100 text-red-700 border-red-200',
  },
};

export const AdminSettingsView: React.FC<AdminSettingsViewProps> = ({
  onOpenProduct,
}) => {
  const { role: assignedRole } = useAuth();
  const {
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
    analyticsState,
    resolveFlag,
    reassignGtin,
    updateSupply,
    setSupplyLifecycle,
    runAutoArchiveSweep,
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
    commitSmartFiles,
    exportCSV,
    exportFullSnapshotJSON,
    importFullSnapshotJSON,
    bulkEnrichFromGudid,
    localRecoveryItems,
    isSyncing,
  } = useInventory();

  const canManage =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';
  const isAdmin = activeRole === 'Administrator';
  const canPreviewRoles = assignedRole === 'Administrator';

  const [activePill, setActivePill] = useState<AdminSectionPill>(
    isAdmin ? 'dropzone' : 'reviews'
  );
  const [selectedLog, setSelectedLog] = useState<AuditLogEntry | null>(null);
  const [autoArchiveMsg, setAutoArchiveMsg] = useState<string | null>(null);

  const [flagTab, setFlagTab] = useState<'pending' | 'resolved'>('pending');
  const [resolvingFlagId, setResolvingFlagId] = useState<string | null>(null);
  const [resolutionDraft, setResolutionDraft] = useState('');
  const [reassigningFlagId, setReassigningFlagId] = useState<string | null>(null);
  const [reassignGtinDraft, setReassignGtinDraft] = useState('');
  const [reassignFeedback, setReassignFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [newAssetArea, setNewAssetArea] = useState(areas[0] || 'Sterile Core');
  const [newAssetName, setNewAssetName] = useState('');
  const [newAssetType, setNewAssetType] = useState(DEFAULT_ASSET_TYPES[0]);
  const [assetError, setAssetError] = useState<string | null>(null);

  useEffect(() => {
    if (areas.length > 0 && !areas.includes(newAssetArea)) {
      setNewAssetArea(areas[0]);
    }
  }, [areas, newAssetArea]);

  const [activeTierTab, setActiveTierTab] = useState<HierarchyCategory>('areas');
  const [newTierItemValue, setNewTierItemValue] = useState('');
  const [tierError, setTierError] = useState<string | null>(null);
  const [editingTierItem, setEditingTierItem] = useState<string | null>(null);
  const [editingTierDraft, setEditingTierDraft] = useState('');

  const [zoneFilter, setZoneFilter] = useState<string>('All');
  const [editingAssetKey, setEditingAssetKey] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [movingAssetKey, setMovingAssetKey] = useState<string | null>(null);
  const [moveTargetArea, setMoveTargetArea] = useState(areas[0] || 'Sterile Core');

  const [csvMode, setCsvMode] = useState<'merge' | 'replace'>('merge');
  const [isDragging, setIsDragging] = useState(false);
  const [stagedPreviews, setStagedPreviews] = useState<SmartFilePreview[]>([]);
  const [smartSyncResult, setSmartSyncResult] = useState<SmartSyncResult | null>(null);
  const [inspectingFiles, setInspectingFiles] = useState(false);

  const [snapshotStatus, setSnapshotStatus] = useState<string | null>(null);
  const [gudidSyncResult, setGudidSyncResult] = useState<string | null>(null);
  const [isResettingCache, setIsResettingCache] = useState(false);
  const [cacheResetStatus, setCacheResetStatus] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);

  const availableZones = useMemo(() => {
    const zones = new Set<string>(areas);
    assets.forEach((a) => zones.add(a.area));
    return ['All', ...Array.from(zones)];
  }, [areas, assets]);

  const filteredAssets = useMemo(() => {
    if (zoneFilter === 'All') return assets;
    return assets.filter((a) => a.area.toLowerCase() === zoneFilter.toLowerCase());
  }, [assets, zoneFilter]);

  const activeTierItems = useMemo(() => {
    if (activeTierTab === 'areas') return areas;
    if (activeTierTab === 'sections') return sections;
    return storageTypes;
  }, [activeTierTab, areas, sections, storageTypes]);

  const noLocationReviewItems = useMemo(
    () => supplies.filter((s) => Boolean(s.hasNoLocation) && !s.isArchived),
    [supplies]
  );

  if (!canManage) {
    return null;
  }

  const handleStageSmartFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;
    setInspectingFiles(true);
    setSmartSyncResult(null);
    try {
      const previews = await inspectSmartFiles(arr);
      setStagedPreviews(previews);
    } finally {
      setInspectingFiles(false);
    }
  };

  const handleSmartInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      await handleStageSmartFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await handleStageSmartFiles(e.dataTransfer.files);
    }
  };

  const handleConfirmSmartSync = async () => {
    const valid = stagedPreviews.filter((p) => p.kind !== 'unknown');
    if (valid.length === 0) return;
    const res = await commitSmartFiles(valid, csvMode);
    setSmartSyncResult(res);
    setStagedPreviews([]);
  };

  const handleRunAutoArchive = () => {
    const archivedCount = runAutoArchiveSweep();
    setAutoArchiveMsg(
      archivedCount > 0
        ? `Auto-archived ${archivedCount} inactive item(s) (>365 days without activity).`
        : 'All active items have activity within the last 365 days — 0 newly archived.'
    );
    setTimeout(() => setAutoArchiveMsg(null), 5000);
  };

  const handleConfirmReassignGtin = (flagId: string, targetCatalogNo: string) => {
    const res = reassignGtin(targetCatalogNo, reassignGtinDraft, flagId);
    if (!res.success) {
      setReassignFeedback({
        type: 'error',
        text: res.error || 'Could not reassign GTIN.',
      });
      return;
    }
    setReassignFeedback({
      type: 'success',
      text:
        res.strippedFrom.length > 0
          ? `Assigned GTIN ${res.normalizedGtin} to ${targetCatalogNo} & stripped from ${res.strippedFrom.join(', ')}. Flag resolved.`
          : `Assigned GTIN ${res.normalizedGtin} to ${targetCatalogNo}. Flag resolved.`,
    });
    setReassigningFlagId(null);
    setReassignGtinDraft('');
    setTimeout(() => setReassignFeedback(null), 5000);
  };

  const handleAddTierOption = (e: React.FormEvent) => {
    e.preventDefault();
    setTierError(null);
    if (!newTierItemValue.trim()) return;
    const res = addHierarchyOption(activeTierTab, newTierItemValue);
    if (!res.success) {
      setTierError(res.error || 'Could not add option.');
    } else {
      setNewTierItemValue('');
    }
  };

  const handleCreateAsset = (e: React.FormEvent) => {
    e.preventDefault();
    setAssetError(null);
    if (!newAssetName.trim()) return;
    const res = addAsset({
      area: newAssetArea,
      asset: newAssetName.trim(),
      assetType: newAssetType,
      active: true,
    });
    if (!res.success) {
      setAssetError(res.error || 'Could not create asset.');
    } else {
      setNewAssetName('');
    }
  };

  const handleExportCSV = () => {
    const csv = exportCSV();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ep-inventory-export-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportSnapshot = () => {
    const json = exportFullSnapshotJSON();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ep-portal-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportSnapshot = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const res = importFullSnapshotJSON(text);
    setSnapshotStatus(
      res.success ? 'Full system backup restored successfully!' : res.error || 'Restore failed'
    );
    e.target.value = '';
  };

  const handleGudidSync = async () => {
    setGudidSyncResult('Syncing packaging hierarchies from US FDA GUDID...');
    const res = await bulkEnrichFromGudid();
    if (res.success) {
      setGudidSyncResult(
        `Success! Enriched ${res.enrichedItems} items with ${res.newGtinsAdded} additional pouch/box GTINs.`
      );
    } else {
      setGudidSyncResult(res.error || 'FDA GUDID sync failed.');
    }
  };

  const handleResetAppCache = async () => {
    if (isResettingCache) return;
    setIsResettingCache(true);
    setCacheResetStatus(
      'Clearing browser UI cache and service workers (cloud & local inventory data remain safe)...'
    );
    try {
      await resetAppCacheAndReload();
    } catch {
      setIsResettingCache(false);
      setCacheResetStatus('Unable to clear cache automatically. Please refresh the browser tab.');
    }
  };

  const pendingFlags = flaggedItems.filter((f) => f.status === 'pending');
  const resolvedFlags = flaggedItems.filter((f) => f.status === 'resolved');
  const validStagedCount = stagedPreviews.filter((p) => p.kind !== 'unknown').length;
  const usagePacingSkuCount = Object.keys(analyticsState.usagePacing || {}).length;

  const activeMappedCatalogSet = new Set(
    locations.filter((l) => l.active).map((l) => l.catalogNo.trim().toLowerCase())
  );
  const archivedMappedCount = supplies.filter(
    (s) => Boolean(s.isArchived) && activeMappedCatalogSet.has(s.catalogNo.trim().toLowerCase())
  ).length;
  const localRecoveryBadgeCount =
    (localRecoveryItems?.locations.length || 0) + (localRecoveryItems?.assets.length || 0);
  const auditAttentionCount = archivedMappedCount + localRecoveryBadgeCount;

  const menuPills: {
    id: AdminSectionPill;
    label: string;
    icon: typeof Database;
    badge?: number;
    adminOnly?: boolean;
  }[] = [
    {
      id: 'dropzone',
      label: 'Dropzone & Data',
      icon: Database,
      adminOnly: true,
    },
    {
      id: 'reviews',
      label: 'Reviews & Logs',
      icon: Flag,
      badge: pendingFlags.length + noLocationReviewItems.length,
    },
    {
      id: 'hierarchy',
      label: 'Location Hierarchy',
      icon: Layers,
    },
    {
      id: 'audit',
      label: 'Audit & Recovery',
      icon: History,
      badge: auditAttentionCount,
    },
    {
      id: 'staff',
      label: 'Staff Access',
      icon: Users,
      adminOnly: true,
    },
  ];

  const visiblePills = menuPills.filter((p) => !p.adminOnly || isAdmin);

  return (
    <div className="max-w-4xl mx-auto px-4 py-5 space-y-5">
      {/* Header + Selectable Admin Menu Pills */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h1 className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <Settings className="w-5 h-5 text-[#0078D4]" />
              {isAdmin ? 'Administration & Governance' : 'Coordinator Operations'}
            </h1>
            <p className="text-xs text-gray-500">
              Select a workspace pill below to manage syncs, reviews, storage hierarchy, or staff access.
            </p>
          </div>
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-[#0078D4] border border-blue-200 flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5" />
            {assignedRole}
            {activeRole !== assignedRole ? ` (Viewing as ${activeRole})` : ''}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {visiblePills.map((pill) => {
            const Icon = pill.icon;
            const active = activePill === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setActivePill(pill.id)}
                className={`p-2.5 rounded-xl border text-left transition flex items-center justify-between gap-2 ${
                  active
                    ? 'bg-[#0078D4] text-white border-[#0078D4] shadow-sm'
                    : 'bg-gray-50 hover:bg-gray-100 text-gray-800 border-gray-200'
                }`}
              >
                <span className="flex items-center gap-1.5 text-xs font-bold truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{pill.label}</span>
                </span>
                {pill.badge !== undefined && pill.badge > 0 && (
                  <span
                    className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-full shrink-0 ${
                      active ? 'bg-white/25 text-white' : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {pill.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* PILL 1: DROPZONE & DATA */}
      {activePill === 'dropzone' && isAdmin && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl p-5 border border-blue-200/90 shadow-xs space-y-4">
            <div className="flex items-start justify-between flex-wrap gap-2">
              <div>
                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-blue-50 text-[#0078D4] mb-1">
                  <Database className="w-3 h-3" /> Unified Auto-Detect Pipeline
                </span>
                <h2 className="text-sm font-bold text-gray-900">
                  QSight &amp; Alias Multi-File Smart Dropzone (.csv, .xlsx, .xls)
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Drop <strong>Main Inventory</strong>, <strong>Lot &amp; Expiration</strong>,{' '}
                  <strong>Transaction Detail</strong>, <strong>Usage Pacing</strong>, or{' '}
                  <strong>Standard Supply Alias</strong> sheets together. Headers are auto-detected automatically.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportCSV}
                  className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportSnapshot}
                  className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <FileJson className="w-3.5 h-3.5" />
                  <span>Backup JSON</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="p-2.5 rounded-xl bg-slate-50 border border-gray-200/80">
                <span className="text-gray-400 font-bold uppercase block text-[10px]">
                  Daily Snapshots
                </span>
                <span className="font-extrabold text-gray-800">
                  {analyticsState.snapshots.length} day{analyticsState.snapshots.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-gray-200/80">
                <span className="text-gray-400 font-bold uppercase block text-[10px]">
                  Lot &amp; Exp Index
                </span>
                <span className="font-extrabold text-gray-800">
                  {Object.keys(analyticsState.lotSummaries).length} SKUs
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-gray-200/80">
                <span className="text-gray-400 font-bold uppercase block text-[10px]">
                  Tx Rollups
                </span>
                <span className="font-extrabold text-gray-800">
                  {analyticsState.transactionRollups.length} day{analyticsState.transactionRollups.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-gray-200/80">
                <span className="text-gray-400 font-bold uppercase block text-[10px]">
                  Usage Pacing
                </span>
                <span className="font-extrabold text-gray-800">
                  {usagePacingSkuCount} SKUs
                </span>
              </div>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`rounded-2xl border-2 border-dashed p-6 text-center transition ${
                isDragging
                  ? 'border-[#0078D4] bg-blue-50/90'
                  : 'border-gray-300 bg-gray-50/70 hover:border-blue-300'
              }`}
            >
              <Upload className="w-7 h-7 text-[#0078D4] mx-auto mb-2" />
              <p className="text-xs sm:text-sm font-bold text-gray-800">
                {inspectingFiles
                  ? 'Inspecting spreadsheet headers...'
                  : 'Drag & drop QSight CSV / Alias Excel files here'}
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5 mb-3">
                Supports Main Inventory, Lot/Expiration, Transaction Detail, Usage Pacing &amp; Alias sheets
              </p>
              <div className="flex items-center justify-center gap-2 flex-wrap">
                <label className="px-4 py-2 bg-[#0078D4] hover:bg-[#106EBE] text-white font-bold text-xs rounded-xl cursor-pointer transition inline-flex items-center gap-1.5 shadow-xs">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Select Files</span>
                  <input
                    type="file"
                    multiple
                    accept=".csv,.xlsx,.xls"
                    onChange={handleSmartInputChange}
                    className="hidden"
                  />
                </label>

                <select
                  value={csvMode}
                  onChange={(e) => setCsvMode(e.target.value as 'merge' | 'replace')}
                  className="px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold text-gray-700"
                >
                  <option value="merge">Main Inv: Merge Mode</option>
                  <option value="replace">Main Inv: Replace Mode</option>
                </select>
              </div>
            </div>

            {stagedPreviews.length > 0 && (
              <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-extrabold text-blue-950">
                    Pre-Sync Validation ({validStagedCount} ready to sync)
                  </span>
                  <button
                    type="button"
                    onClick={() => setStagedPreviews([])}
                    className="text-xs font-bold text-gray-500 hover:text-gray-700"
                  >
                    Clear
                  </button>
                </div>

                <div className="space-y-2">
                  {stagedPreviews.map((p) => {
                    const badge = FILE_KIND_BADGES[p.kind] || FILE_KIND_BADGES.unknown;
                    return (
                      <div
                        key={p.id}
                        className="p-3 rounded-xl bg-white border border-blue-100 flex items-start justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                            <span className="font-mono font-bold text-gray-900 truncate">
                              {p.fileName}
                            </span>
                          </div>
                          <p className="text-[11px] text-gray-600 mt-1">{p.summaryText}</p>
                          {p.warnings.length > 0 && (
                            <p className="text-[11px] text-red-600 font-semibold mt-0.5">
                              {p.warnings.join(' • ')}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setStagedPreviews((prev) => prev.filter((item) => item.id !== p.id))
                          }
                          className="p-1 text-gray-400 hover:text-red-500"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setStagedPreviews([])}
                    className="px-3.5 py-2 rounded-xl bg-white border border-gray-200 text-gray-700 text-xs font-bold"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={validStagedCount === 0}
                    onClick={handleConfirmSmartSync}
                    className="px-5 py-2 rounded-xl bg-[#0078D4] hover:bg-[#106EBE] disabled:opacity-40 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Confirm &amp; Sync All ({validStagedCount})</span>
                  </button>
                </div>
              </div>
            )}

            {smartSyncResult && (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-1.5">
                <div className="font-extrabold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Smart Sync Complete</span>
                </div>
                {smartSyncResult.mainInventory && (
                  <div>
                    <strong>Main Inventory:</strong> {smartSyncResult.mainInventory.added} added,{' '}
                    {smartSyncResult.mainInventory.updated} updated (snapshot saved for{' '}
                    {smartSyncResult.mainInventory.snapshotDate}).
                  </div>
                )}
                {smartSyncResult.lotExpiration && (
                  <div>
                    <strong>Lot &amp; Expiration:</strong> {smartSyncResult.lotExpiration.skusUpdated}{' '}
                    SKUs indexed • {smartSyncResult.lotExpiration.expiring60dUnits} units expiring within 60d.
                  </div>
                )}
                {smartSyncResult.transactionDetail && (
                  <div>
                    <strong>Transaction Detail:</strong> {smartSyncResult.transactionDetail.newRowsProcessed}{' '}
                    new rows across {smartSyncResult.transactionDetail.daysUpdated} day(s) (
                    {smartSyncResult.transactionDetail.duplicatesSkipped} duplicates skipped).
                  </div>
                )}
                {smartSyncResult.usagePacing && (
                  <div>
                    <strong>Usage Pacing:</strong> {smartSyncResult.usagePacing.skusUpdated} SKUs indexed •{' '}
                    {smartSyncResult.usagePacing.withLastUsedDate} with Last Date Used On Patient.
                  </div>
                )}
                {smartSyncResult.aliasSheet && (
                  <div>
                    <strong>Alias Sheet:</strong> {smartSyncResult.aliasSheet.matchedAndUpdated}{' '}
                    updated, {smartSyncResult.aliasSheet.createdNewItems} created.
                  </div>
                )}
                {smartSyncResult.errors.length > 0 && (
                  <div className="text-amber-800 font-semibold pt-1">
                    Warnings: {smartSyncResult.errors.slice(0, 4).join(' • ')}
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center gap-2.5 flex-wrap pt-2 border-t border-gray-100">
              <label className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer transition flex items-center gap-1.5">
                <FileJson className="w-3.5 h-3.5" />
                <span>Restore JSON Backup</span>
                <input
                  type="file"
                  accept=".json"
                  onChange={handleImportSnapshot}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={handleGudidSync}
                disabled={isSyncing}
                className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-xs rounded-xl flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Bulk FDA GUDID Sync</span>
              </button>

              <button
                type="button"
                onClick={handleRunAutoArchive}
                className="px-3 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl flex items-center gap-1.5"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Run 365-Day Auto-Archive Sweep</span>
              </button>

              <button
                type="button"
                onClick={handleResetAppCache}
                disabled={isResettingCache}
                title="Clears cached app UI bundles and service workers without deleting inventory data"
                className="px-3 py-2 bg-sky-50 hover:bg-sky-100 text-[#0078D4] border border-sky-200 font-bold text-xs rounded-xl flex items-center gap-1.5 disabled:opacity-60 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isResettingCache ? 'animate-spin' : ''}`} />
                <span>{isResettingCache ? 'Clearing Cache...' : 'Reset App Cache & Reload'}</span>
              </button>
            </div>

            {cacheResetStatus && (
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs font-bold text-sky-900">
                {cacheResetStatus}
              </div>
            )}

            {autoArchiveMsg && (
              <div className="p-3 rounded-xl bg-slate-100 border border-slate-300 text-xs font-bold text-slate-900">
                {autoArchiveMsg}
              </div>
            )}

            {snapshotStatus && (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-900">
                {snapshotStatus}
              </div>
            )}

            {gudidSyncResult && (
              <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-xs font-bold text-indigo-900">
                {gudidSyncResult}
              </div>
            )}
          </div>

          <div className="bg-red-50/60 rounded-2xl p-5 border border-red-200 space-y-3">
            <h2 className="text-sm font-bold text-red-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600" />
              Database Reset &amp; Wipe Controls
            </h2>
            <div className="flex items-center gap-3 flex-wrap">
              <button
                type="button"
                onClick={resetToDefaults}
                className="px-3.5 py-2 bg-white hover:bg-gray-50 text-gray-800 border border-gray-300 rounded-xl text-xs font-bold flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restore Demo Catalog</span>
              </button>

              {!confirmWipe ? (
                <button
                  type="button"
                  onClick={() => setConfirmWipe(true)}
                  className="px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Wipe All Supplies &amp; Locations</span>
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      wipeDatabase();
                      setConfirmWipe(false);
                    }}
                    className="px-3.5 py-2 bg-red-700 text-white rounded-xl text-xs font-extrabold"
                  >
                    Confirm Permanent Wipe
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmWipe(false)}
                    className="px-3.5 py-2 bg-white text-gray-600 rounded-xl text-xs font-bold"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PILL 2: REVIEWS & LOGS */}
      {activePill === 'reviews' && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl p-5 border border-gray-200/80 shadow-xs space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <Flag className="w-4 h-4 text-amber-600" />
                Flagged Discrepancies Queue
              </h2>

              <div className="inline-flex rounded-xl bg-gray-100 p-0.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setFlagTab('pending')}
                  className={`px-3 py-1 rounded-lg transition ${
                    flagTab === 'pending'
                      ? 'bg-amber-600 text-white shadow-2xs'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  Pending ({pendingFlags.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFlagTab('resolved')}
                  className={`px-3 py-1 rounded-lg transition ${
                    flagTab === 'resolved'
                      ? 'bg-emerald-600 text-white shadow-2xs'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  Resolved ({resolvedFlags.length})
                </button>
              </div>
            </div>

            {reassignFeedback && (
              <div
                className={`p-3 rounded-xl text-xs font-bold border ${
                  reassignFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                {reassignFeedback.text}
              </div>
            )}

            {flagTab === 'pending' ? (
              pendingFlags.length === 0 ? (
                <p className="text-xs text-gray-500 italic">
                  No pending inventory or location flags to review.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {pendingFlags.map((flag) => {
                    const isResolving = resolvingFlagId === flag.id;
                    const isReassigning = reassigningFlagId === flag.id;

                    return (
                      <div
                        key={flag.id}
                        className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-3 flex-wrap">
                          <div>
                            <div className="font-bold text-gray-900">
                              <span className="font-mono text-[#0078D4] mr-2">{flag.catalogNo}</span>
                              {flag.productName}
                            </div>
                            <p className="text-amber-900 mt-0.5">
                              <strong>{flag.flagType}:</strong> {flag.note}
                            </p>
                            <p className="text-[10px] text-gray-500 mt-0.5">
                              Submitted by {flag.submittedBy} •{' '}
                              {new Date(flag.submittedAt).toLocaleDateString()}
                            </p>
                          </div>

                          {!isResolving && !isReassigning && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setReassigningFlagId(flag.id);
                                  setResolvingFlagId(null);
                                  setReassignGtinDraft('');
                                  setReassignFeedback(null);
                                }}
                                className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-[#0078D4] border border-blue-200 font-bold rounded-lg flex items-center gap-1"
                              >
                                <Barcode className="w-3.5 h-3.5" />
                                <span>Reassign GTIN</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setResolvingFlagId(flag.id);
                                  setReassigningFlagId(null);
                                  setResolutionDraft('');
                                }}
                                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg flex items-center gap-1"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Resolve</span>
                              </button>
                            </div>
                          )}
                        </div>

                        {isReassigning && (
                          <div className="flex items-center gap-2 pt-2 border-t border-amber-200/70 flex-wrap">
                            <input
                              type="text"
                              autoFocus
                              value={reassignGtinDraft}
                              onChange={(e) => setReassignGtinDraft(e.target.value)}
                              placeholder="Scan or paste 14-digit GTIN / UDI string..."
                              className="flex-1 min-w-[210px] px-3 py-1.5 bg-white border border-blue-300 rounded-lg font-mono text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => handleConfirmReassignGtin(flag.id, flag.catalogNo)}
                              className="px-3 py-1.5 bg-[#0078D4] hover:bg-[#106EBE] text-white font-bold rounded-lg"
                            >
                              Reassign &amp; Resolve
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setReassigningFlagId(null);
                                setReassignGtinDraft('');
                              }}
                              className="px-2.5 py-1.5 bg-white text-gray-600 font-semibold rounded-lg border border-gray-200"
                            >
                              Cancel
                            </button>
                          </div>
                        )}

                        {isResolving && (
                          <div className="flex items-center gap-2 pt-2 border-t border-amber-200/70 flex-wrap">
                            <input
                              type="text"
                              autoFocus
                              value={resolutionDraft}
                              onChange={(e) => setResolutionDraft(e.target.value)}
                              placeholder="What was done to fix this? (optional note)..."
                              className="flex-1 min-w-[200px] px-3 py-1.5 bg-white border border-amber-300 rounded-lg text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                resolveFlag(flag.id, resolutionDraft);
                                setResolvingFlagId(null);
                                setResolutionDraft('');
                              }}
                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg"
                            >
                              Confirm Resolved
                            </button>
                            <button
                              type="button"
                              onClick={() => setResolvingFlagId(null)}
                              className="px-2.5 py-1.5 bg-white text-gray-600 font-semibold rounded-lg border border-gray-200"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )
            ) : resolvedFlags.length === 0 ? (
              <p className="text-xs text-gray-500 italic">No resolved flags in history yet.</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {resolvedFlags.map((flag) => (
                  <div
                    key={flag.id}
                    className="p-3 rounded-xl bg-emerald-50/50 border border-emerald-200/80 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-bold text-gray-900">
                        <span className="font-mono text-[#0078D4] mr-2">{flag.catalogNo}</span>
                        {flag.productName}
                      </span>
                      <span className="text-[10px] font-bold text-emerald-700">
                        Resolved {flag.resolvedAt ? new Date(flag.resolvedAt).toLocaleDateString() : ''}
                        {flag.resolvedBy ? ` by ${flag.resolvedBy}` : ''}
                      </span>
                    </div>
                    <p className="text-gray-600">
                      <strong>Issue ({flag.flagType}):</strong> {flag.note}
                    </p>
                    {flag.resolutionNote && (
                      <p className="text-emerald-900 font-semibold">
                        <strong>Resolution:</strong> {flag.resolutionNote}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl p-5 border border-gray-200/80 shadow-xs space-y-3">
            <div>
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-slate-600" />
                No Location — Usage &amp; Storage Review Queue ({noLocationReviewItems.length})
              </h2>
              <p className="text-xs text-gray-500">
                Items marked as having no permanent location. Review usage to retire or allocate new space.
              </p>
            </div>

            {noLocationReviewItems.length === 0 ? (
              <p className="text-xs text-gray-500 italic">
                No items currently queued for storage review.
              </p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {noLocationReviewItems.map((item) => (
                  <div
                    key={item.catalogNo}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 flex-wrap text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-gray-900">
                        <span className="font-mono text-[#0078D4] mr-2">{item.catalogNo}</span>
                        {item.description}
                      </div>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        On Hand: <strong>{item.quantityOnHand}</strong>
                        {item.parLevel !== undefined ? ` • Par: ${item.parLevel}` : ''}
                        {item.lastUsedDate ? ` • Last Used: ${item.lastUsedDate}` : ''}
                        {item.manufacturer ? ` • ${item.manufacturer}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateSupply(item.catalogNo, { hasNoLocation: false })}
                        className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-[#0078D4] border border-blue-200 font-bold rounded-lg"
                      >
                        Return to Needs Location
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSupplyLifecycle(item.catalogNo, 'discontinued_replaced');
                          updateSupply(item.catalogNo, { hasNoLocation: false });
                        }}
                        className="px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold rounded-lg"
                      >
                        Retire Item
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Selectable Drill-Down Activity Log */}
          <div className="bg-white rounded-2xl p-5 border border-gray-200/80 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <History className="w-4 h-4 text-gray-500" />
                Recent Activity Log ({supplies.filter((s) => !s.isArchived).length} active SKUs •{' '}
                {locations.filter((l) => l.active).length} active mappings)
              </h2>
              <span className="text-[11px] text-gray-400">Tap any entry for details</span>
            </div>
            <div className="divide-y divide-gray-100 max-h-72 overflow-y-auto text-xs">
              {auditLogs.slice(0, 40).map((log) => (
                <button
                  key={log.id}
                  type="button"
                  onClick={() => setSelectedLog(log)}
                  className="w-full py-2.5 px-2 -mx-2 rounded-xl hover:bg-blue-50/70 transition text-left flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-gray-900">{log.action}</span>
                      {log.meta?.dateSpanMin && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold">
                          {log.meta.dateSpanMin} → {log.meta.dateSpanMax}
                        </span>
                      )}
                    </div>
                    <p className="text-gray-600 truncate mt-0.5">{log.details}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 text-[10px] text-gray-400">
                    <span>
                      {new Date(log.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-gray-300" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* PILL 3: LOCATION HIERARCHY */}
      {activePill === 'hierarchy' && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl p-5 border border-gray-200/80 shadow-xs space-y-4">
            <div>
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#0078D4]" />
                Location Hierarchy &amp; Position Pill Options
              </h2>
              <p className="text-xs text-gray-500">
                Customize Clinical Zones, Sub-Zones/Doors, and 1-tap Position Prefix pills (e.g. P, H, Slot, Hook) across the app.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {[
                { id: 'areas' as HierarchyCategory, label: `Clinical Zones (${areas.length})` },
                { id: 'sections' as HierarchyCategory, label: `Sub-Zones / Doors (${sections.length})` },
                {
                  id: 'storageTypes' as HierarchyCategory,
                  label: `Position Prefixes (${storageTypes.length})`,
                },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTierTab(tab.id);
                    setTierError(null);
                    setEditingTierItem(null);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                    activeTierTab === tab.id
                      ? 'bg-[#0078D4] text-white shadow-xs'
                      : 'bg-gray-100 hover:bg-gray-200 text-gray-700'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleAddTierOption} className="flex items-center gap-2">
              <input
                type="text"
                value={newTierItemValue}
                onChange={(e) => setNewTierItemValue(e.target.value)}
                placeholder={
                  activeTierTab === 'areas'
                    ? 'New Clinical Zone (e.g. Hybrid OR 2)...'
                    : activeTierTab === 'sections'
                    ? 'New Sub-Zone / Door (e.g. Left, Right Door)...'
                    : 'New Position Prefix pill (e.g. P, H, Slot, Hook)...'
                }
                className="flex-1 px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-medium"
              />
              <button
                type="submit"
                className="px-4 py-2 bg-[#0078D4] hover:bg-[#106EBE] text-white font-bold rounded-xl text-xs flex items-center gap-1 shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Add Option</span>
              </button>
            </form>

            {tierError && <p className="text-xs text-red-600 font-semibold">{tierError}</p>}

            <div className="divide-y divide-gray-100 max-h-64 overflow-y-auto border border-gray-100 rounded-xl px-3">
              {activeTierItems.map((item, idx) => {
                const isEditing = editingTierItem === item;
                return (
                  <div
                    key={item}
                    className="py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    {isEditing ? (
                      <div className="flex items-center gap-1.5 flex-1">
                        <input
                          type="text"
                          value={editingTierDraft}
                          onChange={(e) => setEditingTierDraft(e.target.value)}
                          className="flex-1 px-2.5 py-1 border border-blue-300 rounded-lg text-xs font-semibold"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const res = renameHierarchyOption(
                              activeTierTab,
                              item,
                              editingTierDraft
                            );
                            if (!res.success) {
                              setTierError(res.error || 'Rename failed.');
                            } else {
                              setEditingTierItem(null);
                              setTierError(null);
                            }
                          }}
                          className="p-1 text-emerald-600 hover:bg-emerald-50 rounded"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingTierItem(null)}
                          className="p-1 text-gray-400 hover:bg-gray-100 rounded"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <span className="font-bold text-gray-800">{item}</span>
                    )}

                    {!isEditing && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveHierarchyOptionOrder(activeTierTab, item, 'up')}
                          className="p-1 text-gray-400 hover:text-gray-700 disabled:opacity-30"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === activeTierItems.length - 1}
                          onClick={() => moveHierarchyOptionOrder(activeTierTab, item, 'down')}
                          className="p-1 text-gray-400 hover:text-gray-700 disabled:opacity-30"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTierItem(item);
                            setEditingTierDraft(item);
                          }}
                          className="p-1 text-gray-500 hover:text-blue-600"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeHierarchyOption(activeTierTab, item)}
                          className="p-1 text-red-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-white rounded-2xl p-5 border border-gray-200/80 shadow-xs space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <Boxes className="w-4 h-4 text-emerald-600" />
                Storage Units &amp; Carts Registry ({assets.length})
              </h2>

              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={zoneFilter}
                  onChange={(e) => setZoneFilter(e.target.value)}
                  className="px-2.5 py-1.5 bg-gray-50 border border-gray-200 rounded-lg text-xs font-semibold"
                >
                  {availableZones.map((z) => (
                    <option key={z} value={z}>
                      {z === 'All' ? 'All Zones' : z}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => sortAssetsAlphabetically('asc', zoneFilter)}
                  className="px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 rounded-lg text-xs font-bold flex items-center gap-1"
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                  <span>Sort A–Z</span>
                </button>
              </div>
            </div>

            <form onSubmit={handleCreateAsset} className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
              <select
                value={newAssetArea}
                onChange={(e) => setNewAssetArea(e.target.value)}
                className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold"
              >
                {areas.map((area) => (
                  <option key={area} value={area}>
                    {area}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={newAssetName}
                onChange={(e) => setNewAssetName(e.target.value)}
                placeholder="New cart/rack name (e.g. Cart 4)..."
                className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs"
              />

              <select
                value={newAssetType}
                onChange={(e) => setNewAssetType(e.target.value)}
                className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold"
              >
                {DEFAULT_ASSET_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>

              <button
                type="submit"
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-1"
              >
                <Plus className="w-4 h-4" />
                <span>Add Storage Unit</span>
              </button>
            </form>

            {assetError && <p className="text-xs text-red-600 font-semibold">{assetError}</p>}

            <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
              {filteredAssets.map((a) => {
                const key = `${a.area}::${a.asset}`;
                const isEditing = editingAssetKey === key;
                const isMoving = movingAssetKey === key;

                return (
                  <div
                    key={key}
                    className="py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-bold text-gray-500 bg-gray-100 px-2 py-0.5 rounded">
                        {a.area}
                      </span>
                      {isEditing ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            className="px-2 py-1 border border-blue-300 rounded text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              renameAsset(a.area, a.asset, renameDraft);
                              setEditingAssetKey(null);
                            }}
                            className="p-1 text-emerald-600"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingAssetKey(null)}
                            className="p-1 text-gray-400"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <span className="font-bold text-gray-900">{a.asset}</span>
                      )}
                      <span className="text-[11px] text-gray-400">({a.assetType})</span>
                    </div>

                    <div className="flex items-center gap-1">
                      {isMoving ? (
                        <div className="flex items-center gap-1">
                          <select
                            value={moveTargetArea}
                            onChange={(e) => setMoveTargetArea(e.target.value)}
                            className="px-2 py-1 border border-gray-200 rounded text-xs"
                          >
                            {areas.map((area) => (
                              <option key={area} value={area}>
                                {area}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              moveAsset(a.area, a.asset, moveTargetArea);
                              setMovingAssetKey(null);
                            }}
                            className="px-2 py-1 bg-blue-600 text-white rounded text-[11px] font-bold"
                          >
                            Move
                          </button>
                          <button
                            type="button"
                            onClick={() => setMovingAssetKey(null)}
                            className="p-1 text-gray-400"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => moveAssetOrder(a.area, a.asset, 'up', zoneFilter)}
                            className="p-1 text-gray-400 hover:text-gray-700"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveAssetOrder(a.area, a.asset, 'down', zoneFilter)}
                            className="p-1 text-gray-400 hover:text-gray-700"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenameDraft(a.asset);
                              setEditingAssetKey(key);
                            }}
                            className="p-1 text-gray-500 hover:text-blue-600"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMoveTargetArea(a.area);
                              setMovingAssetKey(key);
                            }}
                            className="p-1 text-gray-500 hover:text-indigo-600"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleAssetActive(a.area, a.asset)}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              a.active
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-gray-100 text-gray-500'
                            }`}
                          >
                            {a.active ? 'Active' : 'Inactive'}
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteAsset(a.area, a.asset)}
                            className="p-1 text-red-400 hover:text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* PILL 4: AUDIT & RECOVERY */}
      {activePill === 'audit' && (
        <LocationAuditRecoveryPanel onOpenProduct={onOpenProduct} />
      )}

      {/* PILL 5: STAFF ACCESS */}
      {activePill === 'staff' && isAdmin && (
        <div className="space-y-5">
          {canPreviewRoles && (
            <div className="bg-white rounded-2xl p-5 border border-gray-200/80 shadow-xs space-y-3">
              <div>
                <h2 className="text-sm font-bold text-gray-900">Preview Permission Roles</h2>
                <p className="text-xs text-gray-500">
                  Temporarily view the portal as Staff or Inventory Coordinator without changing your assigned role.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {(['Staff', 'Inventory Coordinator', 'Administrator'] as UserRole[]).map((role) => (
                  <button
                    key={role}
                    type="button"
                    onClick={() => setActiveRole(role)}
                    className={`p-3 rounded-xl border text-left transition ${
                      activeRole === role
                        ? 'bg-[#0078D4] text-white border-[#0078D4] shadow-sm'
                        : 'bg-gray-50 hover:bg-gray-100 text-gray-800 border-gray-200'
                    }`}
                  >
                    <div className="font-bold text-xs">{role}</div>
                    <div
                      className={`text-[11px] mt-0.5 ${
                        activeRole === role ? 'text-blue-100' : 'text-gray-500'
                      }`}
                    >
                      {role === 'Staff' && 'Search, scan, view & flag issues'}
                      {role === 'Inventory Coordinator' && 'Assign/verify locations, tiers & aliases'}
                      {role === 'Administrator' && 'Full hierarchy tiers, Excel/CSV sync & wipe'}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <UserRoleManager />
        </div>
      )}

      {/* Activity Log Detail Modal */}
      <ActivityDetailModal
        log={selectedLog}
        onClose={() => setSelectedLog(null)}
        onOpenProduct={onOpenProduct}
      />
    </div>
  );
};