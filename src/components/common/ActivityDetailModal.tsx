import React, { useState, useMemo } from 'react';
import {
  X,
  History,
  FileSpreadsheet,
  Calendar,
  Search,
  ArrowRight,
  Layers,
  Archive,
  PlusCircle,
  Edit2,
} from 'lucide-react';
import { AuditLogEntry } from '../../types/inventory';

interface ActivityDetailModalProps {
  log: AuditLogEntry | null;
  onClose: () => void;
  onOpenProduct?: (catalogNo: string) => void;
}

export const ActivityDetailModal: React.FC<ActivityDetailModalProps> = ({
  log,
  onClose,
  onOpenProduct,
}) => {
  const [diffSearch, setDiffSearch] = useState('');
  const [diffFilter, setDiffFilter] = useState<
    'all' | 'added' | 'updated' | 'archived'
  >('all');

  const meta = log?.meta;
  const itemDiffs = meta?.itemDiffs || [];

  const filteredDiffs = useMemo(() => {
    const q = diffSearch.trim().toLowerCase();
    return itemDiffs.filter((d) => {
      if (diffFilter !== 'all' && d.changeType !== diffFilter) return false;
      if (!q) return true;
      return (
        d.catalogNo.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        d.summary.toLowerCase().includes(q) ||
        (d.category || '').toLowerCase().includes(q)
      );
    });
  }, [itemDiffs, diffSearch, diffFilter]);

  if (!log) return null;

  const categoryEntries = Object.entries(meta?.categoryBreakdown || {}).sort(
    (a, b) => b[1] - a[1]
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs sm:p-4">
      <div className="w-full max-w-2xl bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-gray-200 overflow-hidden max-h-[88vh] flex flex-col">
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-4 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-blue-300">
              <History className="w-3.5 h-3.5" />
              <span>Activity Audit Detail</span>
            </div>
            <h2 className="text-base font-bold truncate mt-0.5">{log.action}</h2>
            <p className="text-xs text-slate-300 mt-0.5">
              {new Date(log.timestamp).toLocaleString()} • Role: {log.userRole}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-white/15 transition shrink-0"
            aria-label="Close Activity Detail"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-gray-200 text-gray-800">
            <span className="block text-[10px] font-extrabold uppercase tracking-wider text-gray-400 mb-1">
              Event Summary
            </span>
            <p className="font-semibold leading-relaxed">{log.details}</p>
          </div>

          {log.catalogNo && onOpenProduct && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenProduct(log.catalogNo!);
              }}
              className="w-full p-3 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[#0078D4] font-bold flex items-center justify-between transition"
            >
              <span>Open Affected Product: {log.catalogNo}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}

          {meta ? (
            <>
              {/* Source Metadata Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {meta.fileNames && meta.fileNames.length > 0 && (
                  <div className="p-3 rounded-xl bg-white border border-gray-200">
                    <span className="text-[10px] font-bold uppercase text-gray-400 flex items-center gap-1 mb-1">
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[#0078D4]" />
                      Uploaded File(s)
                    </span>
                    <div className="font-mono font-bold text-gray-900 break-all space-y-0.5">
                      {meta.fileNames.map((fn, idx) => (
                        <div key={idx}>{fn}</div>
                      ))}
                    </div>
                  </div>
                )}

                {(meta.dateSpanMin || meta.dateSpanMax) && (
                  <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                    <span className="text-[10px] font-bold uppercase text-amber-700 flex items-center gap-1 mb-1">
                      <Calendar className="w-3.5 h-3.5 text-amber-600" />
                      Detected Date Span in File
                    </span>
                    <div className="font-mono font-extrabold text-amber-950">
                      {meta.dateSpanMin || '—'} → {meta.dateSpanMax || '—'}
                    </div>
                    {meta.totalRows !== undefined && (
                      <div className="text-[11px] text-amber-800 mt-0.5">
                        Total rows scanned: {meta.totalRows.toLocaleString()}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Count Badges */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-center">
                  <div className="text-lg font-black text-emerald-700">
                    {meta.addedCount ?? 0}
                  </div>
                  <div className="text-[10px] font-bold uppercase text-emerald-800">
                    Added
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-center">
                  <div className="text-lg font-black text-[#0078D4]">
                    {meta.updatedCount ?? 0}
                  </div>
                  <div className="text-[10px] font-bold uppercase text-blue-900">
                    Updated
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-100 border border-slate-200 text-center">
                  <div className="text-lg font-black text-slate-800">
                    {meta.autoArchivedCount ?? 0}
                  </div>
                  <div className="text-[10px] font-bold uppercase text-slate-600">
                    Auto-Archived
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-gray-50 border border-gray-200 text-center">
                  <div className="text-lg font-black text-gray-800">
                    {meta.totalRows ?? itemDiffs.length}
                  </div>
                  <div className="text-[10px] font-bold uppercase text-gray-500">
                    Rows Logged
                  </div>
                </div>
              </div>

              {/* Category Breakdown */}
              {categoryEntries.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-white border border-gray-200 space-y-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-gray-500 flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5 text-[#0078D4]" />
                    Category / Dept Breakdown
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {categoryEntries.map(([cat, count]) => (
                      <span
                        key={cat}
                        className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-800 font-semibold text-[11px]"
                      >
                        {cat}: <strong>{count}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Item-Level Diffs */}
              {itemDiffs.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-gray-600">
                      Item-Level Changes ({filteredDiffs.length} of {itemDiffs.length})
                    </span>
                    <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-[11px] font-bold">
                      {(['all', 'added', 'updated', 'archived'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setDiffFilter(f)}
                          className={`px-2 py-0.5 rounded-md capitalize transition ${
                            diffFilter === f
                              ? 'bg-slate-900 text-white'
                              : 'text-gray-600 hover:text-gray-900'
                          }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="relative">
                    <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5 pointer-events-none" />
                    <input
                      type="text"
                      value={diffSearch}
                      onChange={(e) => setDiffSearch(e.target.value)}
                      placeholder="Filter changed SKUs by catalog #, description, or note..."
                      className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                    />
                  </div>

                  <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl max-h-60 overflow-y-auto">
                    {filteredDiffs.map((diff, idx) => (
                      <div
                        key={`${diff.catalogNo}-${idx}`}
                        onClick={() => {
                          if (!onOpenProduct) return;
                          onClose();
                          onOpenProduct(diff.catalogNo);
                        }}
                        className={`p-2.5 flex items-center justify-between gap-2 ${
                          onOpenProduct ? 'hover:bg-blue-50/60 cursor-pointer' : ''
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-[#0078D4]">
                              {diff.catalogNo}
                            </span>
                            <span
                              className={`inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full uppercase ${
                                diff.changeType === 'added'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : diff.changeType === 'archived'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-blue-100 text-[#0078D4]'
                              }`}
                            >
                              {diff.changeType === 'added' && <PlusCircle className="w-2.5 h-2.5" />}
                              {diff.changeType === 'archived' && <Archive className="w-2.5 h-2.5" />}
                              {diff.changeType === 'updated' && <Edit2 className="w-2.5 h-2.5" />}
                              {diff.changeType}
                            </span>
                          </div>
                          <p className="font-semibold text-gray-900 truncate mt-0.5">
                            {diff.description}
                          </p>
                          <p className="text-[11px] text-gray-500">{diff.summary}</p>
                        </div>
                        {onOpenProduct && (
                          <ArrowRight className="w-4 h-4 text-gray-300 shrink-0" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="text-gray-500 italic">
              No extended import or batch diff metadata was recorded for this event. Future CSV syncs and batch updates will automatically store full troubleshooting details here.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};