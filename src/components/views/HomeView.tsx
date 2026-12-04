import React, { useState, useMemo, useRef } from 'react';
import {
  Search,
  Barcode,
  ScanText,
  Boxes,
  ClipboardList,
  Settings,
  ArrowRight,
  MapPin,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  BarChart3,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { searchSupplies } from '../../utils/inventoryLogic';

interface HomeViewProps {
  onSelectAction: (action: string) => void;
  onOpenProduct: (catalogNo: string) => void;
  onSearchSubmit: (query: string) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  onSelectAction,
  onOpenProduct,
  onSearchSubmit,
}) => {
  const { supplies, locations, activeRole } = useInventory();
  const [quickSearch, setQuickSearch] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const activeSupplies = useMemo(
    () => supplies.filter((s) => !s.isArchived),
    [supplies]
  );

  const totalSupplies = activeSupplies.length;
  const locatedCatalogSet = useMemo(
    () =>
      new Set(
        locations.filter((l) => l.active).map((l) => l.catalogNo.toLowerCase())
      ),
    [locations]
  );
  const locatedCount = activeSupplies.filter((s) =>
    locatedCatalogSet.has(s.catalogNo.toLowerCase())
  ).length;
  const unlocatedCount = activeSupplies.filter(
    (s) =>
      !s.isTrunkStock &&
      !s.hasNoLocation &&
      !locatedCatalogSet.has(s.catalogNo.toLowerCase())
  ).length;
  const locationPercentage =
    totalSupplies > 0 ? Math.round((locatedCount / totalSupplies) * 100) : 0;

  const searchablePool = useMemo(
    () => (includeArchived ? supplies : activeSupplies),
    [includeArchived, supplies, activeSupplies]
  );

  const searchResults = useMemo(() => {
    if (!quickSearch.trim()) return [];
    return searchSupplies(searchablePool, quickSearch).slice(0, 6);
  }, [searchablePool, quickSearch]);

  const canAccessAdminPanel =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';

  const handleSubmitQuickSearch = () => {
    const trimmed = quickSearch.trim();
    searchInputRef.current?.blur();
    setQuickSearch('');
    onSearchSubmit(trimmed);
  };

  const baseTiles = [
    {
      id: 'inventory',
      title: 'Inventory & Search',
      desc: 'Search catalog, locations, pars, depts & unassigned items',
      icon: ClipboardList,
      badge: `${totalSupplies} Items`,
      color: 'bg-[#0078D4]',
      iconBg: 'bg-[#EFF6FC] text-[#0078D4]',
      border: 'border-blue-100 hover:border-blue-300',
    },
    {
      id: 'scan-barcode',
      title: 'Scan Barcode',
      desc: '1D/2D UDI & GTIN barcode reader',
      icon: Barcode,
      badge: '< 5 sec',
      color: 'bg-[#00A3E0]',
      iconBg: 'bg-[#E0F5FC] text-[#00A3E0]',
      border: 'border-cyan-100 hover:border-cyan-300',
    },
    {
      id: 'scan-label',
      title: 'Capture Label',
      desc: 'Frame printed label to read REF & item name',
      icon: ScanText,
      badge: 'REF / Text',
      color: 'bg-indigo-600',
      iconBg: 'bg-indigo-50 text-indigo-600',
      border: 'border-indigo-100 hover:border-indigo-300',
    },
    {
      id: 'browse',
      title: 'Browse Storage',
      desc: 'Area → Asset → Storage Contents map',
      icon: Boxes,
      badge: 'Visual',
      color: 'bg-emerald-600',
      iconBg: 'bg-emerald-50 text-emerald-600',
      border: 'border-emerald-100 hover:border-emerald-300',
    },
    {
      id: 'analytics',
      title: 'Analytics & Reports',
      desc: 'Morning Huddle, burn heat map & RG audits',
      icon: BarChart3,
      badge: '4 Tabs',
      color: 'bg-purple-600',
      iconBg: 'bg-purple-50 text-purple-700',
      border: 'border-purple-200 hover:border-purple-300',
    },
  ];

  const tiles = canAccessAdminPanel
    ? [
        ...baseTiles,
        {
          id: 'admin',
          title: 'Administration',
          desc:
            activeRole === 'Administrator'
              ? 'Smart Dropzone, Reviews, Hierarchy & Staff Access'
              : 'Flagged discrepancies & storage units',
          icon: Settings,
          badge: activeRole === 'Administrator' ? 'Admin' : 'Coordinator',
          color: 'bg-amber-600',
          iconBg: 'bg-amber-50 text-amber-700',
          border: 'border-amber-200 hover:border-amber-300',
        },
      ]
    : baseTiles;

  return (
    <div className="max-w-4xl mx-auto px-4 py-5 space-y-6">
      {/* Primary Goal Banner */}
      <div className="bg-gradient-to-r from-[#0078D4] to-[#00A3E0] rounded-2xl p-5 text-white shadow-lg relative z-30">
        <div className="absolute inset-0 overflow-hidden rounded-2xl pointer-events-none">
          <div className="absolute -right-8 -bottom-10 w-48 h-48 bg-white/10 rounded-full blur-2xl" />
        </div>

        <div className="relative z-10 space-y-2">
          <div className="flex items-center gap-2">
            <span className="bg-white/20 px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wide uppercase">
              Location Intelligence
            </span>
            <span className="text-blue-100 text-xs flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5" /> 5-Second Response
            </span>
          </div>

          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
            "I have this item in my hand. Where does it belong?"
          </h1>

          <p className="text-xs sm:text-sm text-blue-50 font-normal leading-relaxed max-w-xl">
            Real-time clinical mapping for Electrophysiology, Cath Lab, and Interventional Radiology.
          </p>

          {/* Quick-Find Input Bar */}
          <div className="pt-2 relative z-40 space-y-2">
            <div className="relative flex items-center">
              <Search className="w-5 h-5 text-gray-400 absolute left-3.5 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={quickSearch}
                onChange={(e) => setQuickSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSubmitQuickSearch();
                  }
                }}
                placeholder="Quick lookup by catalog #, product name, or lab alias..."
                className="w-full pl-11 pr-24 py-3 bg-white text-gray-800 rounded-xl shadow-md text-sm font-medium placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-white"
              />
              {quickSearch ? (
                <button
                  type="button"
                  onClick={handleSubmitQuickSearch}
                  className="absolute right-2 px-3 py-1.5 bg-[#0078D4] hover:bg-[#106EBE] text-white rounded-lg text-xs font-semibold shadow-xs"
                >
                  Search
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onSelectAction('inventory')}
                  className="absolute right-2 px-3 py-1.5 bg-[#0078D4] hover:bg-[#106EBE] text-white rounded-lg text-xs font-semibold shadow-xs"
                >
                  Browse
                </button>
              )}
            </div>

            {/* Include Archived Supplies Radial Toggle */}
            <div className="flex items-center justify-end">
              <button
                type="button"
                role="radio"
                aria-checked={includeArchived}
                onClick={() => setIncludeArchived((prev) => !prev)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-50 hover:text-white transition"
              >
                <span
                  className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center transition ${
                    includeArchived ? 'border-white bg-white/20' : 'border-blue-200'
                  }`}
                >
                  {includeArchived && <span className="w-2 h-2 rounded-full bg-white" />}
                </span>
                <span>Include Archived Supplies</span>
              </button>
            </div>

            {quickSearch.trim() !== '' && (
              <div className="absolute left-0 right-0 top-12 mt-2 bg-white rounded-xl shadow-2xl border border-gray-200 divide-y divide-gray-100 max-h-80 overflow-y-auto z-50">
                <button
                  type="button"
                  onClick={handleSubmitQuickSearch}
                  className="w-full text-left px-3.5 py-2.5 bg-blue-50/70 hover:bg-blue-100/70 text-[#0078D4] text-xs font-extrabold flex items-center justify-between gap-2"
                >
                  <span>View all matches for &ldquo;{quickSearch.trim()}&rdquo; in Inventory List</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>

                {searchResults.length > 0 ? (
                  searchResults.map((item, idx) => {
                    const isMapped = locatedCatalogSet.has(item.catalogNo.toLowerCase());
                    return (
                      <button
                        key={`${item.catalogNo}-${idx}`}
                        type="button"
                        onClick={() => {
                          searchInputRef.current?.blur();
                          setQuickSearch('');
                          onOpenProduct(item.catalogNo);
                        }}
                        className="w-full text-left p-3.5 hover:bg-blue-50/80 transition flex items-center justify-between gap-3 text-gray-800"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-bold text-[#0078D4] bg-blue-50 px-2 py-0.5 rounded">
                              {item.catalogNo}
                            </span>
                            {item.isArchived && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                                Archived
                              </span>
                            )}
                            {item.manufacturer && (
                              <span className="text-[11px] text-gray-500 font-medium">
                                {item.manufacturer}
                              </span>
                            )}
                            {!item.isArchived && (
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                  isMapped
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : item.isTrunkStock
                                    ? 'bg-slate-100 text-slate-700'
                                    : 'bg-amber-50 text-amber-700'
                                }`}
                              >
                                {isMapped
                                  ? 'Mapped'
                                  : item.isTrunkStock
                                  ? 'Trunk Stock'
                                  : item.hasNoLocation
                                  ? 'No Location'
                                  : 'Unassigned'}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-semibold text-gray-900 truncate mt-1">
                            {item.description}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs font-bold text-gray-700 bg-gray-100 px-2 py-1 rounded-lg">
                            Qty: {item.quantityOnHand}
                          </span>
                          <ArrowRight className="w-4 h-4 text-[#0078D4]" />
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <div className="p-4 text-center text-xs text-gray-500 font-medium">
                    No matching {includeArchived ? '' : 'active '}products found for &ldquo;{quickSearch}&rdquo;
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Quick Metrics Bar (Excludes Archived Items) */}
      <div className="grid grid-cols-3 gap-3 relative z-10">
        <div className="bg-white rounded-2xl p-3.5 border border-gray-200/80 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#0078D4] flex items-center justify-center shrink-0">
            <Boxes className="w-5 h-5" />
          </div>
          <div>
            <div className="text-lg font-bold text-gray-900 leading-none">
              {totalSupplies}
            </div>
            <div className="text-[11px] font-medium text-gray-500 mt-0.5">
              Total SKUs
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-3.5 border border-gray-200/80 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <div className="text-lg font-bold text-gray-900 leading-none">
              {locationPercentage}%
            </div>
            <div className="text-[11px] font-medium text-gray-500 mt-0.5">
              Storage Mapped
            </div>
          </div>
        </div>

        <button
          onClick={() => onSelectAction('inventory-unlocated')}
          className="bg-white rounded-2xl p-3.5 border border-amber-200/80 shadow-xs flex items-center gap-3 text-left hover:bg-amber-50/40 transition group"
        >
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0 group-hover:scale-105 transition">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div>
            <div className="text-lg font-bold text-amber-700 leading-none">
              {unlocatedCount}
            </div>
            <div className="text-[11px] font-medium text-gray-500 mt-0.5">
              Needs Location
            </div>
          </div>
        </button>
      </div>

      {/* Main Operations Tiles Grid */}
      <div className="relative z-10">
        <h2 className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-3 px-1">
          Operations &amp; Storage Navigation
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {tiles.map((tile) => {
            const Icon = tile.icon;
            return (
              <button
                key={tile.id}
                onClick={() => onSelectAction(tile.id)}
                className={`w-full text-left p-4 rounded-2xl bg-white border ${tile.border} shadow-xs hover:shadow-md active:scale-[0.99] transition flex flex-col justify-between group min-h-[128px]`}
              >
                <div className="flex items-start justify-between w-full">
                  <div
                    className={`p-3 rounded-xl ${tile.iconBg} shadow-xs group-hover:scale-105 transition`}
                  >
                    <Icon className="w-6 h-6" />
                  </div>
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-gray-100 text-gray-600 border border-gray-200/60">
                    {tile.badge}
                  </span>
                </div>

                <div className="mt-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-base text-gray-900 group-hover:text-[#0078D4] transition">
                      {tile.title}
                    </h3>
                    <ArrowRight className="w-4 h-4 text-gray-300 group-hover:text-[#0078D4] group-hover:translate-x-0.5 transition" />
                  </div>
                  <p className="text-xs text-gray-500 mt-1 leading-snug">
                    {tile.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Fast Help Footnote */}
      <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-100 flex items-start gap-3 text-xs text-gray-600">
        <MapPin className="w-4 h-4 text-[#0078D4] shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-gray-800">Dynamic Address Rule: </span>
          Storage locations automatically condense to omit unconfigured hierarchy tiers (e.g., Area › Unit › Level › Position).
        </div>
      </div>
    </div>
  );
};