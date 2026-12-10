import React, { useState, useMemo } from 'react';
import {
  X,
  ArrowRightLeft,
  MapPin,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Globe,
  ExternalLink,
  Plus,
  Trash2,
  Flag,
  Loader2,
  ArrowRight,
  Search,
  ShieldCheck,
  Clock,
  Ban,
  Link2,
} from 'lucide-react';
import {
  Supply,
  SubstituteRelationType,
  WebSubstituteCandidate,
  WebSubstituteSearchResponse,
} from '../../types/inventory';
import { useInventory } from '../../context/InventoryContext';
import { findLocalSpecMatches } from '../../utils/specMatcher';
import { formatDynamicAddress } from '../../utils/locationFormatter';
import { searchSupplies } from '../../utils/inventoryLogic';

interface SubstituteDrawerProps {
  supply: Supply;
  isOpen: boolean;
  initialMode?: 'swap' | 'lifecycle';
  onClose: () => void;
  onOpenProduct: (catalogNo: string) => void;
}

export const SubstituteDrawer: React.FC<SubstituteDrawerProps> = ({
  supply,
  isOpen,
  initialMode = 'swap',
  onClose,
  onOpenProduct,
}) => {
  const {
    supplies,
    locations,
    substituteLinks,
    activeRole,
    addSubstituteLink,
    removeSubstituteLink,
    flagSupply,
  } = useInventory();

  const canManage =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';

  const [mode, setMode] = useState<'swap' | 'lifecycle'>(initialMode);
  const [showAddLinkForm, setShowAddLinkForm] = useState(false);

  // Add Link Form State
  const [linkSearch, setLinkSearch] = useState('');
  const [selectedTargetCat, setSelectedTargetCat] = useState('');
  const [manualExternalCat, setManualExternalCat] = useState('');
  const [manualExternalDesc, setManualExternalDesc] = useState('');
  const [manualExternalMfg, setManualExternalMfg] = useState('');
  const [relationType, setRelationType] = useState<SubstituteRelationType>('direct_equivalent');
  const [bidirectional, setBidirectional] = useState(true);
  const [clinicalNotes, setClinicalNotes] = useState('');
  const [linkStatusMsg, setLinkStatusMsg] = useState<string | null>(null);

  // Staff "Request Substitute Review" confirmation
  const [reviewRequested, setReviewRequested] = useState(false);

  // Scenario 2 Web Search State (Coordinator/Admin only)
  const [webLoading, setWebLoading] = useState(false);
  const [webError, setWebError] = useState<string | null>(null);
  const [webResult, setWebResult] = useState<WebSubstituteSearchResponse | null>(null);
  const [stagedCandidateIds, setStagedCandidateIds] = useState<Record<string, boolean>>({});

  const supplyByCat = useMemo(() => {
    const map = new Map<string, Supply>();
    supplies.forEach((s) => map.set(s.catalogNo.toLowerCase(), s));
    return map;
  }, [supplies]);

  const primaryLocationByCat = useMemo(() => {
    const map = new Map<string, string>();
    locations.forEach((loc) => {
      if (!loc.active) return;
      const key = loc.catalogNo.toLowerCase();
      if (!map.has(key)) {
        map.set(key, formatDynamicAddress(loc));
      }
    });
    return map;
  }, [locations]);

  // Tier 1: Verified links from Firestore
  const verifiedLinks = useMemo(() => {
    const catLower = supply.catalogNo.toLowerCase();
    return substituteLinks
      .filter(
        (link) =>
          link.sourceCatalogNo.toLowerCase() === catLower ||
          (link.bidirectional && link.targetCatalogNo.toLowerCase() === catLower)
      )
      .map((link) => {
        const isReverse = link.sourceCatalogNo.toLowerCase() !== catLower;
        const resolvedCatalogNo = isReverse ? link.sourceCatalogNo : link.targetCatalogNo;
        const resolvedSupply = supplyByCat.get(resolvedCatalogNo.toLowerCase());
        return {
          link,
          resolvedCatalogNo,
          resolvedSupply,
          locationText: primaryLocationByCat.get(resolvedCatalogNo.toLowerCase()),
        };
      });
  }, [substituteLinks, supply.catalogNo, supplyByCat, primaryLocationByCat]);

  const verifiedCatalogSet = useMemo(() => {
    const set = new Set<string>();
    verifiedLinks.forEach((v) => set.add(v.resolvedCatalogNo.toLowerCase()));
    return set;
  }, [verifiedLinks]);

  // Tier 2: Local Spec Auto-Matches (in-stock items not already linked)
  const specMatches = useMemo(
    () => findLocalSpecMatches(supply, supplies, verifiedCatalogSet, 5),
    [supply, supplies, verifiedCatalogSet]
  );

  // Search results for Coordinator Link Editor
  const linkPickerResults = useMemo(() => {
    if (!linkSearch.trim()) return [];
    return searchSupplies(supplies, linkSearch)
      .filter((s) => s.catalogNo.toLowerCase() !== supply.catalogNo.toLowerCase())
      .slice(0, 8);
  }, [supplies, linkSearch, supply.catalogNo]);

  if (!isOpen) return null;

  const handleRequestReview = () => {
    flagSupply({
      catalogNo: supply.catalogNo,
      productName: supply.description,
      flagType: 'substitute_needed',
      note: `Staff requested a verified clinical substitute for ${supply.catalogNo} (On Hand: ${supply.quantityOnHand}).`,
      submittedBy: activeRole,
    });
    setReviewRequested(true);
  };

  // Resolve target from dropdown selection, external field, OR directly typed search text
  const effectiveTargetCat = (
    selectedTargetCat ||
    manualExternalCat ||
    (linkPickerResults.length === 1 ? linkPickerResults[0].catalogNo : linkSearch.split('—')[0])
  ).trim();

  const handleSaveManualLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveTargetCat) return;
    if (effectiveTargetCat.toLowerCase() === supply.catalogNo.toLowerCase()) {
      setLinkStatusMsg('Cannot link an item to itself.');
      return;
    }

    const matchedSupply = supplyByCat.get(effectiveTargetCat.toLowerCase());
    const inCatalog = Boolean(matchedSupply);

    addSubstituteLink({
      sourceCatalogNo: supply.catalogNo,
      targetCatalogNo: matchedSupply ? matchedSupply.catalogNo : effectiveTargetCat,
      targetDescription: matchedSupply?.description || manualExternalDesc.trim() || undefined,
      targetManufacturer: matchedSupply?.manufacturer || manualExternalMfg.trim() || undefined,
      isTargetInCatalog: inCatalog,
      relationType,
      bidirectional:
        relationType === 'permanent_successor' || relationType === 'backup_only'
          ? false
          : bidirectional,
      clinicalNotes: clinicalNotes.trim() || undefined,
    });

    setLinkStatusMsg(
      `Linked ${matchedSupply ? matchedSupply.catalogNo : effectiveTargetCat} as substitute.`
    );
    setTimeout(() => setLinkStatusMsg(null), 3000);

    setShowAddLinkForm(false);
    setLinkSearch('');
    setSelectedTargetCat('');
    setManualExternalCat('');
    setManualExternalDesc('');
    setManualExternalMfg('');
    setClinicalNotes('');
  };

  const handleQuickLinkSpecMatch = (cand: Supply, specDifferences: string[]) => {
    if (!canManage) return;
    addSubstituteLink({
      sourceCatalogNo: supply.catalogNo,
      targetCatalogNo: cand.catalogNo,
      targetDescription: cand.description,
      targetManufacturer: cand.manufacturer,
      isTargetInCatalog: true,
      relationType: specDifferences.length > 0 ? 'conditional_swap' : 'direct_equivalent',
      bidirectional: true,
      specDifferences: specDifferences.length > 0 ? specDifferences : undefined,
    });
    setLinkStatusMsg(`Linked ${cand.catalogNo} as approved substitute.`);
    setTimeout(() => setLinkStatusMsg(null), 3000);
  };

  const handleRunWebSearch = async () => {
    if (!canManage) return;
    setWebLoading(true);
    setWebError(null);
    setWebResult(null);

    try {
      const res = await fetch('/api/substitutes/web-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          catalogNo: supply.catalogNo,
          description: supply.description,
          manufacturer: supply.manufacturer,
          category: supply.category,
          alias: supply.alias,
          department: supply.department,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setWebError(data.error || 'Web search failed.');
      } else {
        setWebResult(data as WebSubstituteSearchResponse);
      }
    } catch {
      setWebError('Unable to reach server for web substitute search.');
    } finally {
      setWebLoading(false);
    }
  };

  const handleStageWebCandidate = (candidate: WebSubstituteCandidate, idx: number) => {
    if (!canManage) return;
    const inCatalog = supplyByCat.has(candidate.catalogNo.toLowerCase());
    addSubstituteLink({
      sourceCatalogNo: supply.catalogNo,
      targetCatalogNo: candidate.catalogNo,
      targetDescription: candidate.description,
      targetManufacturer: candidate.vendor,
      isTargetInCatalog: inCatalog,
      relationType:
        candidate.matchType === 'direct_successor' ? 'permanent_successor' : 'conditional_swap',
      bidirectional: false,
      clinicalNotes: candidate.clinicalNotes,
      specDifferences: candidate.specDifferences,
    });
    setStagedCandidateIds((prev) => ({ ...prev, [`${candidate.catalogNo}-${idx}`]: true }));
  };

  const inStockVerified = verifiedLinks.filter(
    (v) => v.resolvedSupply && v.resolvedSupply.quantityOnHand > 0
  );
  const outOfStockOrPendingVerified = verifiedLinks.filter(
    (v) => !v.resolvedSupply || v.resolvedSupply.quantityOnHand <= 0
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs sm:p-4">
      <div className="w-full max-w-2xl bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-gray-200 overflow-hidden max-h-[90vh] flex flex-col animate-in fade-in slide-in-from-bottom-4 duration-150">
        {/* Header */}
        <div className="bg-[#0078D4] text-white px-5 py-4 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-blue-100">
              <ArrowRightLeft className="w-3.5 h-3.5" />
              <span>Clinical Substitute Finder</span>
            </div>
            <h2 className="text-base font-bold truncate mt-0.5">{supply.description}</h2>
            <p className="text-xs text-blue-100 font-mono">
              {supply.catalogNo} • On Hand: {supply.quantityOnHand}
              {supply.manufacturer ? ` • ${supply.manufacturer}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-white/80 hover:text-white hover:bg-white/20 transition shrink-0"
            aria-label="Close Substitute Finder"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Tabs: Scenario 1 vs Scenario 2 */}
        <div className="px-5 pt-3 pb-2 bg-slate-50 border-b border-gray-200 flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="grid grid-cols-2 p-1 bg-gray-200/70 rounded-xl text-xs font-bold flex-1 min-w-[240px]">
            <button
              type="button"
              onClick={() => setMode('swap')}
              className={`py-2 px-3 rounded-lg transition flex items-center justify-center gap-1.5 ${
                mode === 'swap'
                  ? 'bg-white text-[#0078D4] shadow-2xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Backorder / In-House Swap</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('lifecycle')}
              className={`py-2 px-3 rounded-lg transition flex items-center justify-center gap-1.5 ${
                mode === 'lifecycle'
                  ? 'bg-white text-indigo-700 shadow-2xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <Ban className="w-3.5 h-3.5" />
              <span>Discontinued / Web Search</span>
            </button>
          </div>

          {canManage && (
            <button
              type="button"
              onClick={() => setShowAddLinkForm((prev) => !prev)}
              className="px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#0078D4] border border-blue-200 text-xs font-bold flex items-center gap-1 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Link Substitute</span>
            </button>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {linkStatusMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{linkStatusMsg}</span>
            </div>
          )}

          {/* Coordinator/Admin Add Link Form */}
          {canManage && showAddLinkForm && (
            <form
              onSubmit={handleSaveManualLink}
              className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-blue-950">
                  Link Approved Substitute or Successor
                </span>
                <button
                  type="button"
                  onClick={() => setShowAddLinkForm(false)}
                  className="text-gray-500 hover:text-gray-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">
                  Search In-House Catalog
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={linkSearch}
                    onChange={(e) => {
                      setLinkSearch(e.target.value);
                      setSelectedTargetCat('');
                    }}
                    placeholder="Search catalog # or item name..."
                    className="w-full pl-9 pr-3 py-2 bg-white border border-gray-200 rounded-xl text-xs"
                  />
                </div>
                {linkPickerResults.length > 0 && !selectedTargetCat && (
                  <div className="mt-1.5 bg-white rounded-xl border border-gray-200 divide-y divide-gray-100 max-h-40 overflow-y-auto shadow-sm">
                    {linkPickerResults.map((cand) => (
                      <button
                        key={cand.catalogNo}
                        type="button"
                        onClick={() => {
                          setSelectedTargetCat(cand.catalogNo);
                          setLinkSearch(`${cand.catalogNo} — ${cand.description}`);
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-blue-50 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-mono font-bold text-[#0078D4] mr-1.5">
                            {cand.catalogNo}
                          </span>
                          <span className="text-gray-800">{cand.description}</span>
                        </div>
                        <span className="shrink-0 font-bold text-emerald-700">
                          Qty: {cand.quantityOnHand}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {!selectedTargetCat && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 border-t border-blue-200/60">
                  <input
                    type="text"
                    value={manualExternalCat}
                    onChange={(e) => setManualExternalCat(e.target.value)}
                    placeholder="Or External/Pending Cat #"
                    className="px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={manualExternalMfg}
                    onChange={(e) => setManualExternalMfg(e.target.value)}
                    placeholder="Vendor (optional)"
                    className="px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs"
                  />
                  <input
                    type="text"
                    value={manualExternalDesc}
                    onChange={(e) => setManualExternalDesc(e.target.value)}
                    placeholder="Description (optional)"
                    className="px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={relationType}
                  onChange={(e) => {
                    const nextType = e.target.value as SubstituteRelationType;
                    setRelationType(nextType);
                    if (nextType === 'backup_only' || nextType === 'permanent_successor') {
                      setBidirectional(false);
                    } else {
                      setBidirectional(true);
                    }
                  }}
                  className="px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold"
                >
                  <option value="direct_equivalent">
                    Type 1: Interchangeable (Regularly Stocked)
                  </option>
                  <option value="backup_only">
                    Type 2: Backup Sub (Backorder Only)
                  </option>
                  <option value="conditional_swap">
                    Type 1B: Conditional Swap (Verify Specs/MD)
                  </option>
                  <option value="permanent_successor">
                    Permanent Discontinued Successor
                  </option>
                </select>

                <input
                  type="text"
                  value={clinicalNotes}
                  onChange={(e) => setClinicalNotes(e.target.value)}
                  placeholder="Clinical note (e.g. Requires 8.5F sheath)..."
                  className="px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs"
                />
              </div>

              {relationType === 'backup_only' && (
                <div className="p-2.5 rounded-xl bg-slate-100 border border-slate-200 text-[11px] text-slate-700">
                  <strong>Backup Sub (Backorder Only):</strong> Not kept in regular stock. Stays
                  quiet in Huddle, burn, and forecast reports until{' '}
                  <span className="font-mono font-bold">{supply.catalogNo}</span> is marked{' '}
                  <strong>Backordered</strong>, automatically activating this backup until the
                  primary returns to stock.
                </div>
              )}

              {relationType !== 'permanent_successor' && relationType !== 'backup_only' && (
                <label className="flex items-center gap-2 text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bidirectional}
                    onChange={(e) => setBidirectional(e.target.checked)}
                    className="rounded border-gray-300 text-[#0078D4]"
                  />
                  <span>Bidirectional interchangeable swap (both regularly stocked)</span>
                </label>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddLinkForm(false)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-gray-200 text-gray-600 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!effectiveTargetCat}
                  className="px-4 py-1.5 rounded-lg bg-[#0078D4] hover:bg-[#106EBE] disabled:opacity-40 text-white font-bold"
                >
                  Save Link
                </button>
              </div>
            </form>
          )}

          {/* ===============================================================
              SCENARIO 1: BACKORDER / IN-HOUSE SWAP
          =============================================================== */}
          {mode === 'swap' && (
            <div className="space-y-5">
              {/* Tier 1: Verified In-Stock Swaps */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    Tier 1: Approved Clinical Substitutes ({verifiedLinks.length})
                  </h3>
                </div>

                {inStockVerified.length === 0 && outOfStockOrPendingVerified.length === 0 ? (
                  <div className="p-4 rounded-2xl bg-gray-50 border border-gray-200 text-xs text-gray-600 flex items-center justify-between gap-3 flex-wrap">
                    <span>No coordinator-approved substitutes linked yet.</span>
                    {!reviewRequested ? (
                      <button
                        type="button"
                        onClick={handleRequestReview}
                        className="px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold flex items-center gap-1.5 transition"
                      >
                        <Flag className="w-3.5 h-3.5" />
                        <span>Request Substitute Review</span>
                      </button>
                    ) : (
                      <span className="text-emerald-700 font-bold flex items-center gap-1">
                        <CheckCircle2 className="w-4 h-4" /> Sent to Coordinator Queue
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {[...inStockVerified, ...outOfStockOrPendingVerified].map(
                      ({ link, resolvedCatalogNo, resolvedSupply, locationText }) => {
                        const isInStock = (resolvedSupply?.quantityOnHand || 0) > 0;
                        return (
                          <div
                            key={link.id}
                            className={`p-3.5 rounded-2xl border space-y-2 ${
                              isInStock
                                ? 'bg-emerald-50/60 border-emerald-200'
                                : 'bg-gray-50 border-gray-200'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-mono text-xs font-extrabold text-[#0078D4]">
                                    {resolvedCatalogNo}
                                  </span>
                                  <span
                                    className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
                                      link.relationType === 'permanent_successor'
                                        ? 'bg-indigo-100 text-indigo-800'
                                        : link.relationType === 'backup_only'
                                        ? supply.lifecycleStatus === 'backorder'
                                          ? 'bg-amber-100 text-amber-900'
                                          : 'bg-slate-200 text-slate-700'
                                        : link.relationType === 'direct_equivalent'
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-amber-100 text-amber-800'
                                    }`}
                                  >
                                    {link.relationType === 'permanent_successor'
                                      ? 'Official Replacement'
                                      : link.relationType === 'backup_only'
                                      ? supply.lifecycleStatus === 'backorder'
                                        ? 'Backup Sub · Active (Primary Backordered)'
                                        : 'Backup Sub (Backorder Only)'
                                      : link.relationType === 'direct_equivalent'
                                      ? 'Interchangeable (Regular Stock)'
                                      : 'Conditional Swap'}
                                  </span>
                                  {!resolvedSupply && (
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                                      Pending / Not in QSight
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs font-bold text-gray-900 mt-1">
                                  {resolvedSupply?.description ||
                                    link.targetDescription ||
                                    'External Replacement Item'}
                                </p>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {resolvedSupply && (
                                  <span
                                    className={`text-xs font-extrabold px-2.5 py-1 rounded-lg ${
                                      isInStock
                                        ? 'bg-emerald-600 text-white'
                                        : 'bg-red-100 text-red-700'
                                    }`}
                                  >
                                    {resolvedSupply.quantityOnHand} on hand
                                  </span>
                                )}
                                {canManage && (
                                  <button
                                    type="button"
                                    onClick={() => removeSubstituteLink(link.id)}
                                    className="p-1.5 text-gray-400 hover:text-red-600"
                                    title="Remove link"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {locationText && (
                              <div className="text-xs font-semibold text-emerald-900 flex items-center gap-1.5">
                                <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>{locationText}</span>
                              </div>
                            )}

                            {link.clinicalNotes && (
                              <p className="text-[11px] text-gray-700 bg-white/80 px-2.5 py-1.5 rounded-lg border border-gray-200/70">
                                <strong>Note:</strong> {link.clinicalNotes}
                              </p>
                            )}

                            {resolvedSupply && (
                              <div className="pt-1 flex justify-end">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onOpenProduct(resolvedSupply.catalogNo);
                                  }}
                                  className="text-xs font-bold text-[#0078D4] hover:underline flex items-center gap-1"
                                >
                                  <span>Open Item</span>
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      }
                    )}
                  </div>
                )}
              </div>

              {/* Tier 2: Spec-Based Auto-Match (In-Stock Only) */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-amber-700 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4" />
                  Tier 2: In-Stock Spec Matches — Verify Before Use ({specMatches.length})
                </h3>

                {specMatches.length === 0 ? (
                  <p className="text-xs text-gray-500 italic">
                    No automatic in-stock spec matches found in your current catalog.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {specMatches.map((match) => {
                      const locText = primaryLocationByCat.get(
                        match.supply.catalogNo.toLowerCase()
                      );
                      return (
                        <div
                          key={match.supply.catalogNo}
                          className="p-3.5 rounded-2xl bg-white border border-amber-200/90 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-mono text-xs font-bold text-[#0078D4]">
                                  {match.supply.catalogNo}
                                </span>
                                {match.matchingSpecs.map((sp, i) => (
                                  <span
                                    key={i}
                                    className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  >
                                    Matches {sp}
                                  </span>
                                ))}
                                {match.specDifferences.map((diff, i) => (
                                  <span
                                    key={i}
                                    className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 flex items-center gap-1"
                                  >
                                    <AlertTriangle className="w-3 h-3" />
                                    {diff}
                                  </span>
                                ))}
                              </div>
                              <p className="text-xs font-bold text-gray-900 mt-1">
                                {match.supply.description}
                              </p>
                            </div>
                            <span className="shrink-0 text-xs font-extrabold px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                              {match.supply.quantityOnHand} on hand
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-gray-600 flex items-center gap-1 truncate">
                              <MapPin className="w-3.5 h-3.5 text-[#0078D4] shrink-0" />
                              <span className="truncate">{locText || 'Unassigned location'}</span>
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              {canManage && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleQuickLinkSpecMatch(match.supply, match.specDifferences)
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#0078D4] border border-blue-200 font-bold text-[11px] flex items-center gap-1 transition"
                                >
                                  <Link2 className="w-3 h-3" />
                                  <span>Link</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenProduct(match.supply.catalogNo);
                                }}
                                className="font-bold text-[#0078D4] hover:underline flex items-center gap-1"
                              >
                                <span>View</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ===============================================================
              SCENARIO 2: DISCONTINUED / WEB-GROUNDED REPLACEMENT SEARCH
          =============================================================== */}
          {mode === 'lifecycle' && (
            <div className="space-y-4">
              {!canManage ? (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2">
                  <p className="font-bold">Coordinator / Administrator Tool</p>
                  <p>
                    Live web replacement search is restricted to Inventory Coordinators and
                    Administrators so all external substitutes are verified against manufacturer
                    IFUs before clinical use.
                  </p>
                </div>
              ) : (
                <>
                  <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-3">
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div>
                        <h3 className="text-xs font-extrabold text-indigo-950 flex items-center gap-1.5">
                          <Globe className="w-4 h-4 text-indigo-600" />
                          Web-Grounded Replacement Search (Gemini + Google Search)
                        </h3>
                        <p className="text-[11px] text-indigo-900/80 mt-0.5">
                          Searches live manufacturer catalogs and discontinuation notices for an
                          official successor or cross-vendor equivalent when no in-house substitute
                          exists. Zero PHI is transmitted.
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={webLoading}
                        onClick={handleRunWebSearch}
                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs shrink-0"
                      >
                        {webLoading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Searching Web...</span>
                          </>
                        ) : (
                          <>
                            <Globe className="w-4 h-4" />
                            <span>Search Web for Replacement</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {webError && (
                    <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-semibold">
                      {webError}
                    </div>
                  )}

                  {webResult && (
                    <div className="space-y-3.5">
                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
                        <span className="font-extrabold uppercase text-[10px] tracking-wider block text-amber-800 mb-1">
                          Unverified Web Candidates — Confirm Manufacturer IFU Before Ordering
                        </span>
                        <p>{webResult.summary}</p>
                      </div>

                      {webResult.candidates.length === 0 ? (
                        <p className="text-xs text-gray-500 italic">
                          No structured replacement candidates were returned. Check the source links
                          below.
                        </p>
                      ) : (
                        <div className="space-y-2.5">
                          {webResult.candidates.map((cand, idx) => {
                            const key = `${cand.catalogNo}-${idx}`;
                            const isStaged = Boolean(stagedCandidateIds[key]);
                            return (
                              <div
                                key={key}
                                className="p-4 rounded-2xl bg-white border border-gray-200 shadow-2xs space-y-2 text-xs"
                              >
                                <div className="flex items-start justify-between gap-2 flex-wrap">
                                  <div>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-mono font-extrabold text-[#0078D4]">
                                        {cand.catalogNo}
                                      </span>
                                      <span className="text-[11px] font-bold text-gray-600">
                                        {cand.vendor}
                                      </span>
                                      <span
                                        className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
                                          cand.matchType === 'direct_successor'
                                            ? 'bg-indigo-100 text-indigo-800'
                                            : 'bg-slate-100 text-slate-700'
                                        }`}
                                      >
                                        {cand.matchType === 'direct_successor'
                                          ? 'Official Successor'
                                          : 'Cross-Vendor Option'}
                                      </span>
                                    </div>
                                    <p className="font-bold text-gray-900 mt-1">
                                      {cand.description}
                                    </p>
                                  </div>

                                  <button
                                    type="button"
                                    disabled={isStaged}
                                    onClick={() => handleStageWebCandidate(cand, idx)}
                                    className={`px-3 py-1.5 rounded-xl font-bold text-[11px] transition shrink-0 ${
                                      isStaged
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-[#0078D4] hover:bg-[#106EBE] text-white'
                                    }`}
                                  >
                                    {isStaged ? 'Staged as Replacement' : '+ Stage Replacement'}
                                  </button>
                                </div>

                                {cand.matchingSpecs?.length > 0 && (
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {cand.matchingSpecs.map((m, i) => (
                                      <span
                                        key={i}
                                        className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200"
                                      >
                                        ✓ {m}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {cand.specDifferences?.length > 0 && (
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {cand.specDifferences.map((d, i) => (
                                      <span
                                        key={i}
                                        className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200"
                                      >
                                        ⚠ {d}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {cand.clinicalNotes && (
                                  <p className="text-[11px] text-gray-600">{cand.clinicalNotes}</p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {webResult.sources.length > 0 && (
                        <div className="pt-2 border-t border-gray-100 space-y-1.5">
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-gray-400">
                            Verified Web Sources ({webResult.sources.length})
                          </span>
                          <div className="flex items-center gap-2 flex-wrap">
                            {webResult.sources.map((src, i) => (
                              <a
                                key={i}
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-blue-50 text-[#0078D4] text-[11px] font-semibold transition max-w-full truncate"
                              >
                                <ExternalLink className="w-3 h-3 shrink-0" />
                                <span className="truncate">{src.title}</span>
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};