import React, { useState, useMemo, useRef } from 'react';
import { Search, Camera, ScanBarcode, X, ArrowRight } from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { searchSupplies } from '../../utils/inventoryLogic';
import { getBackupSubStatus } from '../../utils/substituteHelpers';

interface QuickSearchBarProps {
  onSelectProduct: (catalogNo: string) => void;
  onSearchSubmit?: (query: string, includeArchived?: boolean) => void;
  onOpenBarcodeScanner?: () => void;
  onOpenLabelScanner?: () => void;
  activeMode?: 'barcode' | 'label';
}

export const QuickSearchBar: React.FC<QuickSearchBarProps> = ({
  onSelectProduct,
  onSearchSubmit,
  onOpenBarcodeScanner,
  onOpenLabelScanner,
  activeMode,
}) => {
  const { supplies, locations, substituteLinks } = useInventory();
  const [quickQuery, setQuickQuery] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [showAllMatches, setShowAllMatches] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const locatedCatalogSet = useMemo(
    () =>
      new Set(
        locations.filter((l) => l.active).map((l) => l.catalogNo.toLowerCase())
      ),
    [locations]
  );

  const searchablePool = useMemo(
    () => (includeArchived ? supplies : supplies.filter((s) => !s.isArchived)),
    [supplies, includeArchived]
  );

  const allMatches = useMemo(() => {
    if (!quickQuery.trim()) return [];
    return searchSupplies(searchablePool, quickQuery);
  }, [quickQuery, searchablePool]);

  const searchResults = useMemo(() => {
    return showAllMatches ? allMatches.slice(0, 40) : allMatches.slice(0, 6);
  }, [allMatches, showAllMatches]);

  const handleSelect = (nextCatalogNo: string) => {
    searchInputRef.current?.blur();
    setQuickQuery('');
    setSearchFocused(false);
    setShowAllMatches(false);
    onSelectProduct(nextCatalogNo);
  };

  const handleSubmitSearch = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = quickQuery.trim();
    if (!trimmed) {
      searchInputRef.current?.blur();
      setSearchFocused(false);
      if (onSearchSubmit) onSearchSubmit('', includeArchived);
      return;
    }

    if (onSearchSubmit) {
      searchInputRef.current?.blur();
      setSearchFocused(false);
      setShowAllMatches(false);
      setQuickQuery('');
      onSearchSubmit(trimmed, includeArchived);
    } else {
      setShowAllMatches(true);
      setSearchFocused(true);
    }
  };

  return (
    <div className="relative z-30 space-y-1.5">
      <form
        onSubmit={handleSubmitSearch}
        className={`flex items-center w-full h-12 pl-4 pr-2 bg-white rounded-full border transition-all ${
          searchFocused
            ? 'border-[#0078D4] ring-2 ring-[#0078D4]/20 shadow-md'
            : 'border-gray-200/90 shadow-sm'
        }`}
      >
        <input
          ref={searchInputRef}
          type="search"
          enterKeyHint="search"
          value={quickQuery}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
          onChange={(e) => {
            setQuickQuery(e.target.value);
            setShowAllMatches(false);
          }}
          placeholder="Search Cat #, item, alias, or scan..."
          className="flex-1 min-w-0 bg-transparent text-sm font-medium text-gray-800 placeholder:text-gray-400 focus:outline-none"
        />

        {quickQuery && (
          <button
            type="button"
            onClick={() => {
              setQuickQuery('');
              setShowAllMatches(false);
              searchInputRef.current?.focus();
            }}
            aria-label="Clear search"
            className="p-1.5 text-gray-400 hover:text-gray-600 transition"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        <div className="flex items-center gap-0.5 pl-1 border-l border-gray-100 shrink-0">
          <button
            type="submit"
            onMouseDown={(e) => e.preventDefault()}
            aria-label="Search inventory"
            title="Search inventory"
            className="p-2 rounded-full text-gray-600 hover:bg-gray-100 active:bg-gray-200 transition"
          >
            <Search className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (activeMode !== 'label' && onOpenLabelScanner) {
                onOpenLabelScanner();
              }
            }}
            aria-label="Capture label"
            title="Capture label (REF & item name)"
            className={`p-2 rounded-full transition ${
              activeMode === 'label'
                ? 'bg-indigo-50 text-indigo-600'
                : 'text-gray-600 hover:bg-blue-50 hover:text-[#0078D4] active:bg-blue-100'
            }`}
          >
            <Camera className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (activeMode !== 'barcode' && onOpenBarcodeScanner) {
                onOpenBarcodeScanner();
              }
            }}
            aria-label="Scan barcode"
            title="Scan UDI / GTIN barcode"
            className={`p-2 rounded-full transition ${
              activeMode === 'barcode'
                ? 'bg-blue-50 text-[#0078D4]'
                : 'text-gray-600 hover:bg-blue-50 hover:text-[#0078D4] active:bg-blue-100'
            }`}
          >
            <ScanBarcode className="w-5 h-5" />
          </button>
        </div>
      </form>

      {/* Include Archived Supplies Radial Toggle */}
      <div className="flex items-center justify-end px-2">
        <button
          type="button"
          role="radio"
          aria-checked={includeArchived}
          onClick={() => setIncludeArchived((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-gray-600 hover:text-[#0078D4] transition"
        >
          <span
            className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center transition ${
              includeArchived ? 'border-[#0078D4]' : 'border-gray-400'
            }`}
          >
            {includeArchived && <span className="w-2 h-2 rounded-full bg-[#0078D4]" />}
          </span>
          <span>Include Archived Supplies</span>
        </button>
      </div>

      {searchFocused && quickQuery.trim() !== '' && (
        <div className="absolute left-0 right-0 top-12 mt-2 bg-white rounded-2xl shadow-2xl border border-gray-200 divide-y divide-gray-100 max-h-80 overflow-y-auto z-50">
          {onSearchSubmit && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                handleSubmitSearch();
              }}
              className="w-full text-left px-3.5 py-2.5 bg-blue-50/70 hover:bg-blue-100/70 text-[#0078D4] text-xs font-extrabold flex items-center justify-between gap-2"
            >
              <span>
                View all {allMatches.length} match{allMatches.length === 1 ? '' : 'es'} for &ldquo;
                {quickQuery.trim()}&rdquo; in Inventory List
              </span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          )}

          {searchResults.length > 0 ? (
            searchResults.map((item) => {
              const isMapped = locatedCatalogSet.has(item.catalogNo.toLowerCase());
              const backupStatus = getBackupSubStatus(item.catalogNo, supplies, substituteLinks);
              const primaryCat = backupStatus.primaryItems[0]?.catalogNo;
              return (
                <button
                  key={item.catalogNo}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelect(item.catalogNo);
                  }}
                  className={`w-full text-left p-3.5 hover:bg-blue-50/80 transition flex items-center justify-between gap-3 text-gray-800 ${
                    backupStatus.isBackupSub && !backupStatus.isActiveForReporting
                      ? 'bg-slate-50/60'
                      : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-[#0078D4] bg-blue-50 px-2 py-0.5 rounded">
                        {item.catalogNo}
                      </span>
                      {backupStatus.isBackupSub && (
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                            backupStatus.isActiveForReporting
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          {backupStatus.isActiveForReporting
                            ? `Backup Sub (Active${primaryCat ? ` · ${primaryCat}` : ''})`
                            : `Backup Sub${primaryCat ? ` → ${primaryCat}` : ''}`}
                        </span>
                      )}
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
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {isMapped ? 'Mapped' : 'Unassigned'}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-gray-900 truncate mt-1">
                      {item.description}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-bold text-gray-700 bg-gray-100 px-2 py-1 rounded-lg tabular-nums">
                      Qty: {item.quantityOnHand}
                    </span>
                    <ArrowRight className="w-4 h-4 text-[#0078D4]" />
                  </div>
                </button>
              );
            })
          ) : (
            <div className="p-4 text-center text-xs text-gray-500 font-medium">
              No matching {includeArchived ? '' : 'active '}products found for &ldquo;{quickQuery}&rdquo;
            </div>
          )}
        </div>
      )}
    </div>
  );
};