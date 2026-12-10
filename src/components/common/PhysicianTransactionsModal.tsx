import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Users,
  Clock,
  Layers,
  AlertTriangle,
  ArrowRight,
  ChevronLeft,
  Calendar,
  MapPin,
  UserCheck,
  Filter,
  Info,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import {
  buildPhysicianEncounters,
  formatClockTime,
  getAnchorClassLabel,
  isUsedPatientProcedure,
} from '../../utils/physicianEncounterEngine';

interface PhysicianTransactionsModalProps {
  physicianName: string;
  initialCatalogNo?: string;
  initialEncounterId?: string;
  isOpen: boolean;
  onClose: () => void;
  onOpenProduct: (catalogNo: string) => void;
  onFilterAllItemsInInventory?: (physicianName: string) => void;
}

function getTxBadgeStyle(txType: string): string {
  const lower = txType.trim().toLowerCase();
  if (lower === 'used - patient procedure') {
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
  if (lower === 'discarded - damaged') {
    return 'bg-red-50 text-red-700 border-red-200';
  }
  if (lower === 'opened - attempted to use') {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

export const PhysicianTransactionsModal: React.FC<PhysicianTransactionsModalProps> = ({
  physicianName,
  initialCatalogNo,
  initialEncounterId,
  isOpen,
  onClose,
  onOpenProduct,
  onFilterAllItemsInInventory,
}) => {
  const { supplies, analyticsState } = useInventory();
  const [activeTab, setActiveTab] = useState<'transactions' | 'encounters'>(
    initialEncounterId ? 'encounters' : 'transactions'
  );
  const [scopeToCatalog, setScopeToCatalog] = useState<boolean>(Boolean(initialCatalogNo));
  const [selectedEncounterId, setSelectedEncounterId] = useState<string | null>(
    initialEncounterId || null
  );
  const [highlightedEventId, setHighlightedEventId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setScopeToCatalog(Boolean(initialCatalogNo));
    setHighlightedEventId(null);
    if (initialEncounterId) {
      setSelectedEncounterId(initialEncounterId);
      setActiveTab('encounters');
    } else {
      setSelectedEncounterId(null);
      setActiveTab('transactions');
    }
  }, [isOpen, physicianName, initialCatalogNo, initialEncounterId]);

  const encounterData = useMemo(
    () =>
      buildPhysicianEncounters(
        physicianName,
        analyticsState.transactionRollups || [],
        supplies
      ),
    [physicianName, analyticsState.transactionRollups, supplies]
  );

  const visibleEvents = useMemo(() => {
    if (!scopeToCatalog || !initialCatalogNo) return encounterData.allEvents;
    const target = initialCatalogNo.trim().toUpperCase();
    return encounterData.allEvents.filter((e) => e.catalogNo.trim().toUpperCase() === target);
  }, [encounterData.allEvents, scopeToCatalog, initialCatalogNo]);

  const visibleEncounters = useMemo(() => {
    if (!scopeToCatalog || !initialCatalogNo) return encounterData.encounters;
    const target = initialCatalogNo.trim().toUpperCase();
    return encounterData.encounters.filter((enc) =>
      enc.events.some((e) => e.catalogNo.trim().toUpperCase() === target)
    );
  }, [encounterData.encounters, scopeToCatalog, initialCatalogNo]);

  const selectedEncounter = useMemo(
    () => encounterData.encounters.find((e) => e.id === selectedEncounterId) || null,
    [encounterData.encounters, selectedEncounterId]
  );

  if (!isOpen) return null;

  const totalUnitsVisible = visibleEvents.reduce((sum, e) => sum + (e.qty || 1), 0);
  const reviewCount = encounterData.encounters.filter((e) => e.needsReview).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Physician Transactions for ${physicianName}`}
    >
      <div className="bg-white w-full max-w-3xl max-h-[90vh] rounded-t-3xl sm:rounded-2xl shadow-2xl border border-gray-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-blue-300">
              <Users className="w-3.5 h-3.5" />
              <span>Physician Transactions &amp; Clinical Encounters</span>
            </div>
            <h2 className="text-base sm:text-lg font-extrabold truncate mt-0.5">
              {physicianName}
            </h2>
            <p className="text-xs text-slate-300 mt-0.5 tabular-nums">
              {visibleEvents.length} transaction{visibleEvents.length === 1 ? '' : 's'} ({totalUnitsVisible}{' '}
              ea) · {visibleEncounters.length} encounter{visibleEncounters.length === 1 ? '' : 's'}
              {reviewCount > 0 && (
                <span className="ml-2 text-amber-300 font-bold">
                  · {reviewCount} flagged for anchor verification
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close physician transactions modal"
            className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-white/15 transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-Toolbar: Item Scope Toggle + Tabs + Inventory All-Time Shortcut */}
        <div className="px-5 py-3 bg-slate-50 border-b border-gray-200 flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            {!selectedEncounter && (
              <div className="inline-flex rounded-xl bg-gray-200/80 p-0.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setActiveTab('transactions')}
                  className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 ${
                    activeTab === 'transactions'
                      ? 'bg-white text-[#0078D4] shadow-2xs'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>Transactions ({visibleEvents.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('encounters')}
                  className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 ${
                    activeTab === 'encounters'
                      ? 'bg-white text-[#0078D4] shadow-2xs'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Encounters ({visibleEncounters.length})</span>
                </button>
              </div>
            )}

            {selectedEncounter && (
              <button
                type="button"
                onClick={() => {
                  setSelectedEncounterId(null);
                  setHighlightedEventId(null);
                }}
                className="px-3 py-1.5 rounded-xl bg-white border border-gray-200 hover:bg-blue-50 text-xs font-bold text-gray-700 hover:text-[#0078D4] flex items-center gap-1 transition"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Back to List</span>
              </button>
            )}

            {initialCatalogNo && !selectedEncounter && (
              <div className="inline-flex rounded-xl border border-blue-200 bg-white overflow-hidden text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setScopeToCatalog(true)}
                  className={`px-2.5 py-1.5 transition ${
                    scopeToCatalog
                      ? 'bg-[#0078D4] text-white'
                      : 'text-gray-600 hover:bg-blue-50'
                  }`}
                >
                  Item: {initialCatalogNo}
                </button>
                <button
                  type="button"
                  onClick={() => setScopeToCatalog(false)}
                  className={`px-2.5 py-1.5 transition ${
                    !scopeToCatalog
                      ? 'bg-[#0078D4] text-white'
                      : 'text-gray-600 hover:bg-blue-50'
                  }`}
                >
                  All Items
                </button>
              </div>
            )}
          </div>

          {onFilterAllItemsInInventory && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onFilterAllItemsInInventory(physicianName);
              }}
              className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#0078D4] border border-blue-200 text-xs font-bold flex items-center gap-1.5 transition"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Filter Master Inventory</span>
            </button>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3">
          {!encounterData.hasExactTimestamps && encounterData.allEvents.length > 0 && (
            <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 text-[11px] text-blue-900 flex items-start gap-2">
              <Info className="w-4 h-4 text-[#0078D4] shrink-0 mt-0.5" />
              <span>
                Showing day-level summaries for previously imported history. Re-upload your QSight{' '}
                <strong>Transaction Detail</strong> CSV anytime to backfill exact scan timestamps,
                scanning techs, and room/flip-lab encounter splits without duplicating counts.
              </span>
            </div>
          )}

          {/* DRILL-DOWN: SINGLE ENCOUNTER VIEW */}
          {selectedEncounter ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 border border-gray-200 space-y-2.5">
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-extrabold text-gray-900 flex items-center gap-1.5 tabular-nums">
                        <Calendar className="w-4 h-4 text-[#0078D4]" />
                        {selectedEncounter.date}
                      </span>
                      {selectedEncounter.startTime && (
                        <span className="font-mono text-xs font-bold text-[#0078D4] tabular-nums">
                          {formatClockTime(selectedEncounter.startTime)}
                          {selectedEncounter.endTime &&
                          selectedEncounter.endTime !== selectedEncounter.startTime
                            ? ` – ${formatClockTime(selectedEncounter.endTime)}`
                            : ''}
                        </span>
                      )}
                      {selectedEncounter.isDayFallback && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-200 text-slate-700">
                          Day Summary
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 flex-wrap text-xs text-gray-600 mt-1">
                      <span className="font-semibold text-gray-800">
                        {selectedEncounter.leadPhysician}
                      </span>
                      {selectedEncounter.rooms.length > 0 && (
                        <span className="flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                          {selectedEncounter.rooms.join(', ')}
                        </span>
                      )}
                      {selectedEncounter.techNames.length > 0 && (
                        <span className="flex items-center gap-1">
                          <UserCheck className="w-3.5 h-3.5 text-indigo-600" />
                          Tech: {selectedEncounter.techNames.join(', ')}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="text-xs font-bold text-gray-700 bg-white border border-gray-200 px-2.5 py-1 rounded-lg tabular-nums">
                    {selectedEncounter.events.length} scan
                    {selectedEncounter.events.length === 1 ? '' : 's'}
                  </span>
                </div>

                {selectedEncounter.needsReview && selectedEncounter.reviewReason && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-extrabold block text-amber-900">
                        20–30 Min Dual-Anchor Verification Flag
                      </span>
                      <span>{selectedEncounter.reviewReason}</span>
                    </div>
                  </div>
                )}

                {selectedEncounter.anchorItems.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                    <span className="font-bold text-gray-500">Clinical Anchor(s):</span>
                    {selectedEncounter.anchorItems.map((anc) => (
                      <span
                        key={anc.id}
                        className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-900 border border-blue-200 font-semibold"
                      >
                        {getAnchorClassLabel(anc.anchorClass)}: {anc.catalogNo}
                      </span>
                    ))}
                  </div>
                )}

                {selectedEncounter.groupingSignals.length > 0 && (
                  <p className="text-[11px] text-gray-500">
                    <strong className="text-gray-700">Grouping signals:</strong>{' '}
                    {selectedEncounter.groupingSignals.join(' · ')}
                  </p>
                )}
              </div>

              {/* All Items Scanned in This Encounter */}
              <div className="divide-y divide-gray-100 border border-gray-200 rounded-2xl overflow-hidden bg-white">
                {selectedEncounter.events.map((ev) => {
                  const isHighlighted = ev.id === highlightedEventId;
                  return (
                    <div
                      key={ev.id}
                      className={`p-3.5 flex items-start justify-between gap-3 text-xs ${
                        isHighlighted ? 'bg-blue-50/70' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-[11px] font-bold text-gray-700 tabular-nums">
                            {ev.date}
                            {ev.time ? ` · ${formatClockTime(ev.time)}` : ''}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${getTxBadgeStyle(
                              ev.txType
                            )}`}
                          >
                            {ev.txType}
                          </span>
                          <span className="font-bold text-gray-800 tabular-nums">
                            Qty: {ev.qty}
                          </span>
                          {ev.room && (
                            <span className="text-[11px] text-gray-500">· {ev.room}</span>
                          )}
                          {ev.techName && (
                            <span className="text-[11px] text-gray-500">· {ev.techName}</span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenProduct(ev.catalogNo);
                          }}
                          className="text-left group flex items-center gap-1.5 flex-wrap"
                        >
                          <span className="font-mono font-bold text-[#0078D4] group-hover:underline">
                            {ev.catalogNo}
                          </span>
                          <span className="font-semibold text-gray-900 group-hover:text-[#0078D4]">
                            {ev.description}
                          </span>
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenProduct(ev.catalogNo);
                        }}
                        className="p-1 text-gray-400 hover:text-[#0078D4] shrink-0"
                        title="Open Product Details"
                      >
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : activeTab === 'transactions' ? (
            /* CHRONOLOGICAL TRANSACTION DETAILS LIST */
            visibleEvents.length === 0 ? (
              <div className="py-10 text-center text-xs text-gray-500">
                No Transaction Detail scans found for {physicianName}
                {scopeToCatalog && initialCatalogNo ? ` on item ${initialCatalogNo}` : ''}.
              </div>
            ) : (
              <div className="divide-y divide-gray-100 border border-gray-200 rounded-2xl overflow-hidden bg-white">
                {visibleEvents.map((ev) => {
                  const encId = encounterData.eventToEncounterId.get(ev.id);
                  const enc = encId
                    ? encounterData.encounters.find((e) => e.id === encId)
                    : undefined;
                  return (
                    <div
                      key={ev.id}
                      className="p-3.5 hover:bg-slate-50/70 transition flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-[11px] font-bold text-gray-700 tabular-nums">
                            {ev.date}
                            {ev.time ? ` · ${formatClockTime(ev.time)}` : ''}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${getTxBadgeStyle(
                              ev.txType
                            )}`}
                          >
                            {ev.txType}
                          </span>
                          <span className="font-bold text-gray-900 tabular-nums">
                            Qty: {ev.qty}
                          </span>
                          {enc?.needsReview && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md">
                              <AlertTriangle className="w-3 h-3" />
                              Review
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenProduct(ev.catalogNo);
                            }}
                            className="font-mono font-bold text-[#0078D4] hover:underline"
                          >
                            {ev.catalogNo}
                          </button>
                          <span className="font-semibold text-gray-900">{ev.description}</span>
                        </div>

                        {(ev.room || ev.techName || ev.lotNo) && (
                          <div className="text-[11px] text-gray-500 flex items-center gap-2 flex-wrap">
                            {ev.room && <span>Room: {ev.room}</span>}
                            {ev.techName && <span>· Scanned by: {ev.techName}</span>}
                            {ev.lotNo && <span className="font-mono">· Lot: {ev.lotNo}</span>}
                          </div>
                        )}
                      </div>

                      {encId && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedEncounterId(encId);
                            setHighlightedEventId(ev.id);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#0078D4] border border-blue-200 font-bold text-[11px] flex items-center gap-1 shrink-0 transition"
                        >
                          <Layers className="w-3.5 h-3.5" />
                          <span>
                            View Encounter
                            {enc ? ` (${enc.events.length})` : ''}
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : /* GROUPED ENCOUNTERS LIST */
          visibleEncounters.length === 0 ? (
            <div className="py-10 text-center text-xs text-gray-500">
              No grouped encounters found for {physicianName}.
            </div>
          ) : (
            <div className="space-y-2.5">
              {visibleEncounters.map((enc) => {
                const usedCount = enc.events.filter((e) => isUsedPatientProcedure(e.txType)).length;
                const wasteCount = enc.events.length - usedCount;
                return (
                  <button
                    key={enc.id}
                    type="button"
                    onClick={() => {
                      setSelectedEncounterId(enc.id);
                      setHighlightedEventId(null);
                    }}
                    className="w-full text-left p-4 rounded-2xl bg-white hover:bg-blue-50/40 border border-gray-200 hover:border-blue-300 transition space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-extrabold text-gray-900 tabular-nums">
                            {enc.date}
                          </span>
                          {enc.startTime && (
                            <span className="font-mono text-xs font-bold text-[#0078D4] tabular-nums">
                              {formatClockTime(enc.startTime)}
                              {enc.endTime && enc.endTime !== enc.startTime
                                ? ` – ${formatClockTime(enc.endTime)}`
                                : ''}
                            </span>
                          )}
                          {enc.needsReview && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900">
                              <AlertTriangle className="w-3 h-3" />
                              Verify Dual Anchor
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-gray-500 flex items-center gap-2 flex-wrap mt-0.5 tabular-nums">
                          <span>
                            {usedCount} used
                            {wasteCount > 0 ? ` · ${wasteCount} waste/opened` : ''}
                          </span>
                          {enc.rooms.length > 0 && <span>· {enc.rooms.join(', ')}</span>}
                          {enc.techNames.length > 0 && (
                            <span>· Tech: {enc.techNames.join(', ')}</span>
                          )}
                        </div>
                      </div>
                      <span className="text-xs font-bold text-[#0078D4] flex items-center gap-1 shrink-0">
                        <span>Inspect ({enc.events.length})</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </div>

                    {enc.anchorItems.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                        {enc.anchorItems.map((anc) => (
                          <span
                            key={anc.id}
                            className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 font-semibold"
                          >
                            {getAnchorClassLabel(anc.anchorClass)}: {anc.catalogNo}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
