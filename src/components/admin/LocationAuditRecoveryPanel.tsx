import React, { useMemo, useState } from 'react';
import {
  Archive,
  Boxes,
  CheckCircle2,
  CloudUpload,
  Download,
  History,
  MapPinOff,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { formatDynamicAddress } from '../../utils/locationFormatter';
import { normalizeCatalogBase } from '../../utils/inventoryLogic';
import { LocationAuditAction } from '../../types/inventory';

interface LocationAuditRecoveryPanelProps {
  onOpenProduct?: (catalogNo: string) => void;
}

type RecoveryTab = 'archived' | 'deactivated' | 'units' | 'local';

const ACTION_LABELS: Record<LocationAuditAction, { label: string; cls: string }> = {
  location_added: { label: 'Assigned', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  location_modified: { label: 'Modified', cls: 'bg-blue-50 text-[#0078D4] border-blue-200' },
  location_deactivated: { label: 'Removed', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  location_reactivated: { label: 'Reactivated', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  asset_created: { label: 'Unit Created', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  asset_renamed: { label: 'Unit Renamed', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  asset_moved: { label: 'Unit Moved', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
  asset_toggled: { label: 'Unit Toggled', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  asset_deleted: { label: 'Unit Deleted', cls: 'bg-red-50 text-red-700 border-red-200' },
  item_archived: { label: 'Item Archived', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  item_restored: { label: 'Item Restored', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  csv_sync_protected: { label: 'CSV Protected', cls: 'bg-teal-50 text-teal-700 border-teal-200' },
  local_recovery_synced: { label: 'Device Synced', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
};

export const LocationAuditRecoveryPanel: React.FC<LocationAuditRecoveryPanelProps> = ({
  onOpenProduct,
}) => {
  const {
    supplies,
    locations,
    assets,
    locationAuditEvents,
    localRecoveryItems,
    updateSupply,
    restoreAllMappedArchivedSupplies,
    reactivateLocation,
    addAsset,
    toggleAssetActive,
    syncLocalRecoveryToCloud,
    dismissLocalRecovery,
    exportLocationAuditCSV,
  } = useInventory();

  const [activeTab, setActiveTab] = useState<RecoveryTab>('archived');
  const [auditQuery, setAuditQuery] = useState('');
  const [actionFilter, setActionFilter] = useState<'all' | LocationAuditAction>('all');
  const [feedback, setFeedback] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 5000);
  };

  // 1. Auto-archived supplies that still have active mapped locations
  const archivedMappedItems = useMemo(() => {
    const activeLocsByNorm = new Map<string, typeof locations>();
    locations.forEach((loc) => {
      if (!loc.active) return;
      const exact = loc.catalogNo.trim().toLowerCase();
      const base = normalizeCatalogBase(loc.catalogNo);
      const list = activeLocsByNorm.get(exact) || [];
      list.push(loc);
      activeLocsByNorm.set(exact, list);
      if (base && base !== exact) {
        const baseList = activeLocsByNorm.get(base) || [];
        baseList.push(loc);
        activeLocsByNorm.set(base, baseList);
      }
    });

    return supplies
      .filter((s) => Boolean(s.isArchived))
      .map((s) => {
        const exact = s.catalogNo.trim().toLowerCase();
        const base = normalizeCatalogBase(s.catalogNo);
        const matched = activeLocsByNorm.get(exact) || activeLocsByNorm.get(base) || [];
        const uniqueLocs = Array.from(new Map(matched.map((l) => [l.id, l])).values());
        return { supply: s, locs: uniqueLocs };
      })
      .filter((row) => row.locs.length > 0);
  }, [supplies, locations]);

  // 2. Deactivated locations (active === false)
  const deactivatedLocations = useMemo(() => {
    const supplyByLower = new Map<string, string>();
    supplies.forEach((s) => {
      supplyByLower.set(s.catalogNo.trim().toLowerCase(), s.description);
    });
    return locations
      .filter((l) => !l.active)
      .slice()
      .sort((a, b) => (b.lastVerified || '').localeCompare(a.lastVerified || ''))
      .map((loc) => ({
        loc,
        description: supplyByLower.get(loc.catalogNo.trim().toLowerCase()) || 'Catalog Item',
      }));
  }, [locations, supplies]);

  // 3. Unregistered or inactive storage units that still have active mapped items
  const problematicUnits = useMemo(() => {
    const assetLookup = new Map<string, (typeof assets)[number]>();
    assets.forEach((a) => {
      assetLookup.set(
        `${a.area.trim().toLowerCase()}::${a.asset.trim().toLowerCase()}`,
        a
      );
    });

    const grouped = new Map<
      string,
      { area: string; asset: string; count: number; status: 'unregistered' | 'inactive' }
    >();

    locations.forEach((loc) => {
      if (!loc.active) return;
      const area = (loc.area || '').trim();
      const asset = (loc.asset || '').trim();
      if (!area || !asset) return;
      const key = `${area.toLowerCase()}::${asset.toLowerCase()}`;
      const reg = assetLookup.get(key);
      if (reg && reg.active) return;
      const status: 'unregistered' | 'inactive' = reg ? 'inactive' : 'unregistered';
      const existing = grouped.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        grouped.set(key, { area, asset, count: 1, status });
      }
    });

    return Array.from(grouped.values()).sort((a, b) => b.count - a.count);
  }, [locations, assets]);

  // 4. Local device recovery items
  const localRecoveryCount =
    (localRecoveryItems?.locations.length || 0) + (localRecoveryItems?.assets.length || 0);

  // Filtered audit events
  const filteredAuditEvents = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    return locationAuditEvents.filter((ev) => {
      if (actionFilter !== 'all' && ev.action !== actionFilter) return false;
      if (!q) return true;
      const haystack = [
        ev.actionLabel,
        ev.details,
        ev.actor,
        ev.userRole,
        ev.catalogNo || '',
        ev.area || '',
        ev.asset || '',
        ev.beforeSummary || '',
        ev.afterSummary || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [locationAuditEvents, auditQuery, actionFilter]);

  const handleExportAuditCsv = () => {
    exportLocationAuditCSV();
    showToast(`Exported ${locationAuditEvents.length} audit trail events to CSV.`);
  };

  return (
    <div className="space-y-5">
      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {feedback}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-emerald-700 hover:text-emerald-900"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Hidden-Location & Device Recovery Inspector */}
      <div className="bg-white rounded-2xl p-5 border border-gray-200/80 shadow-xs space-y-4">
        <div className="flex items-start justify-between flex-wrap gap-2">
          <div>
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 mb-1">
              <ShieldCheck className="w-3 h-3" /> Live Cloud &amp; Device Inspector
            </span>
            <h2 className="text-sm font-bold text-gray-900">
              Hidden-Location &amp; Local Storage Recovery
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Inspect mapped items hidden by archiving, deactivated locations, unregistered storage
              units, or unsynced edits recovered from local browser storage.
            </p>
          </div>
          {archivedMappedItems.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const count = restoreAllMappedArchivedSupplies();
                showToast(
                  count > 0
                    ? `Restored ${count} mapped archived supply item(s) to active status.`
                    : 'No archived mapped supplies needed restoration.'
                );
              }}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore All Mapped ({archivedMappedItems.length})</span>
            </button>
          )}
        </div>

        {/* Inspector Sub-Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {(
            [
              {
                id: 'archived',
                label: 'Archived Mapped',
                count: archivedMappedItems.length,
                icon: Archive,
              },
              {
                id: 'deactivated',
                label: 'Deactivated Locs',
                count: deactivatedLocations.length,
                icon: MapPinOff,
              },
              {
                id: 'units',
                label: 'Unregistered Units',
                count: problematicUnits.length,
                icon: Boxes,
              },
              {
                id: 'local',
                label: 'Local Device Sync',
                count: localRecoveryCount,
                icon: CloudUpload,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`p-2.5 rounded-xl border text-left transition flex items-center justify-between gap-2 ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-gray-50 hover:bg-gray-100 text-gray-800 border-gray-200'
                }`}
              >
                <span className="flex items-center gap-1.5 text-xs font-bold truncate">
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{tab.label}</span>
                </span>
                <span
                  className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-full shrink-0 ${
                    active
                      ? 'bg-white/20 text-white'
                      : tab.count > 0
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-gray-200 text-gray-600'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Tab 1: Auto-Archived Mapped Supplies */}
        {activeTab === 'archived' && (
          <div className="space-y-2">
            {archivedMappedItems.length === 0 ? (
              <div className="p-5 rounded-xl bg-emerald-50/50 border border-emerald-100 text-center text-xs text-emerald-800 font-medium">
                No mapped items are currently hidden in Archives. Mapped items are also protected
                from future auto-archiving and CSV replace drops.
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                {archivedMappedItems.map(({ supply, locs }) => (
                  <div
                    key={supply.catalogNo}
                    className="p-3 rounded-xl border border-amber-200/80 bg-amber-50/40 flex items-center justify-between gap-3 flex-wrap"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => onOpenProduct?.(supply.catalogNo)}
                          className="font-mono text-xs font-extrabold text-[#0078D4] hover:underline"
                        >
                          {supply.catalogNo}
                        </button>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                          Archived
                        </span>
                      </div>
                      <p className="text-xs text-gray-800 font-semibold truncate mt-0.5">
                        {supply.description}
                      </p>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {locs.map((loc) => (
                          <span
                            key={loc.id}
                            className="text-[10px] px-2 py-0.5 rounded-md bg-white border border-gray-200 text-gray-700 font-medium"
                          >
                            {formatDynamicAddress(loc)}
                          </span>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        updateSupply(supply.catalogNo, { isArchived: false });
                        showToast(`Restored ${supply.catalogNo} from archive.`);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#0078D4] hover:bg-[#106EBE] text-white text-xs font-bold flex items-center gap-1 shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Deactivated Locations */}
        {activeTab === 'deactivated' && (
          <div className="space-y-2">
            {deactivatedLocations.length === 0 ? (
              <div className="p-5 rounded-xl bg-gray-50 border border-gray-200 text-center text-xs text-gray-500">
                No deactivated location records found.
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                {deactivatedLocations.map(({ loc, description }) => (
                  <div
                    key={loc.id}
                    className="p-3 rounded-xl border border-gray-200 bg-gray-50/70 flex items-center justify-between gap-3 flex-wrap"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => onOpenProduct?.(loc.catalogNo)}
                          className="font-mono text-xs font-extrabold text-[#0078D4] hover:underline"
                        >
                          {loc.catalogNo}
                        </button>
                        <span className="text-[11px] text-gray-500 truncate">{description}</span>
                      </div>
                      <p className="text-xs font-semibold text-gray-800 mt-0.5">
                        {formatDynamicAddress(loc)}
                      </p>
                      <p className="text-[10px] text-gray-400 mt-0.5">
                        Last verified by {loc.verifiedBy || 'Unknown'}{' '}
                        {loc.lastVerified ? `• ${new Date(loc.lastVerified).toLocaleString()}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        reactivateLocation(loc.id);
                        showToast(`Reactivated location for ${loc.catalogNo}.`);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reactivate
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Unregistered / Inactive Storage Units */}
        {activeTab === 'units' && (
          <div className="space-y-2">
            {problematicUnits.length === 0 ? (
              <div className="p-5 rounded-xl bg-emerald-50/50 border border-emerald-100 text-center text-xs text-emerald-800 font-medium">
                All active mapped storage units are properly registered and active in the hierarchy.
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                {problematicUnits.map((unit) => (
                  <div
                    key={`${unit.area}::${unit.asset}`}
                    className="p-3 rounded-xl border border-indigo-200/80 bg-indigo-50/30 flex items-center justify-between gap-3 flex-wrap"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-extrabold text-gray-900">
                          {unit.area} &rsaquo; {unit.asset}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            unit.status === 'unregistered'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-gray-200 text-gray-700'
                          }`}
                        >
                          {unit.status === 'unregistered' ? 'Unregistered' : 'Inactive'}
                        </span>
                      </div>
                      <p className="text-[11px] text-gray-600 mt-0.5">
                        {unit.count} active mapped item{unit.count === 1 ? '' : 's'} assigned to
                        this unit.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (unit.status === 'unregistered') {
                          addAsset({
                            area: unit.area,
                            asset: unit.asset,
                            assetType: 'Cart',
                            active: true,
                          });
                          showToast(`Registered "${unit.asset}" in ${unit.area}.`);
                        } else {
                          toggleAssetActive(unit.area, unit.asset);
                          showToast(`Reactivated "${unit.asset}" in ${unit.area}.`);
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#0078D4] hover:bg-[#106EBE] text-white text-xs font-bold flex items-center gap-1 shrink-0"
                    >
                      <Sparkles className="w-3 h-3" />
                      {unit.status === 'unregistered' ? 'Register Unit' : 'Reactivate Unit'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 4: Local Storage Recovery */}
        {activeTab === 'local' && (
          <div className="space-y-3">
            {!localRecoveryItems || localRecoveryCount === 0 ? (
              <div className="p-5 rounded-xl bg-emerald-50/50 border border-emerald-100 text-center text-xs text-emerald-800 font-medium">
                This device has no unsynced local storage locations or storage units pending cloud
                recovery. All local edits are synced to Firestore.
              </div>
            ) : (
              <>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-3 flex-wrap">
                  <div className="text-xs text-amber-950">
                    <strong>{localRecoveryItems.locations.length}</strong> location(s) and{' '}
                    <strong>{localRecoveryItems.assets.length}</strong> storage unit(s) captured
                    from local storage before cloud sync on{' '}
                    {new Date(localRecoveryItems.capturedAt).toLocaleString()}.
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const res = syncLocalRecoveryToCloud();
                        showToast(
                          `Synced ${res.locationsRestored} location(s) and ${res.assetsRestored} unit(s) to cloud.`
                        );
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1"
                    >
                      <CloudUpload className="w-3.5 h-3.5" />
                      Sync All to Cloud
                    </button>
                    <button
                      type="button"
                      onClick={dismissLocalRecovery}
                      className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-bold hover:bg-amber-100"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>

                <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
                  {localRecoveryItems.assets.map((a) => (
                    <div
                      key={`${a.area}::${a.asset}`}
                      className="p-2.5 rounded-xl bg-gray-50 border border-gray-200 text-xs flex items-center justify-between"
                    >
                      <span className="font-bold text-gray-800">
                        Unit: {a.area} &rsaquo; {a.asset} ({a.assetType})
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                        Local Unit
                      </span>
                    </div>
                  ))}
                  {localRecoveryItems.locations.map((l) => (
                    <div
                      key={l.id}
                      className="p-2.5 rounded-xl bg-gray-50 border border-gray-200 text-xs flex items-center justify-between gap-2"
                    >
                      <span className="truncate">
                        <strong className="font-mono text-[#0078D4]">{l.catalogNo}</strong> —{' '}
                        {formatDynamicAddress(l)}
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 shrink-0">
                        Local Location
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Dedicated Location & Asset Audit Trail */}
      <div className="bg-white rounded-2xl p-5 border border-gray-200/80 shadow-xs space-y-4">
        <div className="flex items-start justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
              <History className="w-4 h-4 text-[#0078D4]" />
              Location &amp; Asset Audit Trail ({locationAuditEvents.length})
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Permanent cloud log (up to 1,000 events) tracking every location change, storage unit
              edit, archive restore, CSV protection, and device recovery sync.
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportAuditCsv}
            disabled={locationAuditEvents.length === 0}
            className="px-3 py-1.5 rounded-xl bg-gray-100 hover:bg-gray-200 disabled:opacity-40 text-gray-800 text-xs font-bold flex items-center gap-1.5 transition"
          >
            <Download className="w-3.5 h-3.5" />
            Export Audit CSV
          </button>
        </div>

        {/* Search & Filter */}
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={auditQuery}
              onChange={(e) => setAuditQuery(e.target.value)}
              placeholder="Search by catalog #, room, cart, user, or before/after..."
              className="w-full pl-8 pr-3 py-2 text-xs bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0078D4]/20 focus:border-[#0078D4]"
            />
          </div>
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value as 'all' | LocationAuditAction)}
            className="px-3 py-2 text-xs font-semibold bg-gray-50 border border-gray-200 rounded-xl text-gray-700"
          >
            <option value="all">All Event Types</option>
            {Object.entries(ACTION_LABELS).map(([key, meta]) => (
              <option key={key} value={key}>
                {meta.label}
              </option>
            ))}
          </select>
        </div>

        {/* Event List */}
        {filteredAuditEvents.length === 0 ? (
          <div className="p-6 rounded-xl bg-gray-50 border border-gray-200 text-center text-xs text-gray-500">
            No matching audit events recorded yet. All future location and storage unit actions will
            appear here automatically.
          </div>
        ) : (
          <div className="max-h-96 overflow-y-auto divide-y divide-gray-100 border border-gray-200/80 rounded-xl">
            {filteredAuditEvents.slice(0, 200).map((ev) => {
              const badge = ACTION_LABELS[ev.action] || {
                label: ev.action,
                cls: 'bg-gray-100 text-gray-700 border-gray-200',
              };
              return (
                <div key={ev.id} className="p-3 hover:bg-slate-50/70 transition text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      {ev.catalogNo && (
                        <button
                          type="button"
                          onClick={() => onOpenProduct?.(ev.catalogNo!)}
                          className="font-mono font-extrabold text-[#0078D4] hover:underline"
                        >
                          {ev.catalogNo}
                        </button>
                      )}
                      <span className="font-bold text-gray-900">{ev.actionLabel}</span>
                    </div>
                    <span className="text-[10px] text-gray-400 shrink-0">
                      {new Date(ev.timestamp).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-600">{ev.details}</p>
                  {(ev.beforeSummary || ev.afterSummary) && (
                    <div className="flex items-center gap-1.5 flex-wrap text-[10px] pt-0.5">
                      {ev.beforeSummary && (
                        <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-600 font-medium">
                          Before: {ev.beforeSummary}
                        </span>
                      )}
                      {ev.afterSummary && (
                        <span className="px-2 py-0.5 rounded bg-blue-50 text-[#0078D4] font-semibold">
                          After: {ev.afterSummary}
                        </span>
                      )}
                      <span className="text-gray-400 ml-auto">
                        {ev.actor} ({ev.userRole})
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
