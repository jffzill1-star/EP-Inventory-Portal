import React, { useState, useMemo, useRef } from 'react';
import { Search, Camera, ScanBarcode, X, ArrowRight } from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { searchSupplies } from '../../utils/inventoryLogic';

interface QuickSearchBarProps {
  onSelectProduct: (catalogNo: string) => void;
  onSearchSubmit?: (query: string) => void;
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
  const { supplies, locations } = useInventory();
  const [quickQuery, setQuickQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const locatedCatalogSet = useMemo(
    () =>
      new Set(
        locations.filter((l) => l.active).map((l) => l.catalogNo.toLowerCase())
      ),
    [locations]
  );

  const searchResults = useMemo(() => {
    if (!quickQuery.trim()) return [];
    return searchSupplies(supplies, quickQuery).slice(0, 6);
  }, [quickQuery, supplies]);

  const handleSelect = (nextCatalogNo: string) => {
    searchInputRef.current?.blur();
    setQuickQuery('');
    setSearchFocused(false);
    onSelectProduct(nextCatalogNo);
  };

  const handleSubmitSearch = () => {
    const trimmed = quickQuery.trim();
    searchInputRef.current?.blur();
    setSearchFocused(false);

    if (!trimmed) {
      if (onSearchSubmit) onSearchSubmit('');
      return;
    }

    if (onSearchSubmit) {
      setQuickQuery('');
      onSearchSubmit(trimmed);
    } else if (searchResults.length > 0) {
      handleSelect(searchResults[0].catalogNo);
    }
  };

  return (
    <div className="relative z-30">
      <div
        className={`flex items-center w-full h-12 pl-4 pr-2 bg-white rounded-full border transition-all ${
          searchFocused
            ? 'border-[#0078D4] ring-2 ring-[#0078D4]/20 shadow-md'
            : 'border-gray-200/90 shadow-sm'
        }`}
      >
        <input
          ref={searchInputRef}
          type="text"
          value={quickQuery}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
          onChange={(e) => setQuickQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleSubmitSearch();
            }
          }}
          placeholder="Search Cat #, item, alias, or scan..."
          className="flex-1 min-w-0 bg-transparent text-sm font-medium text-gray-800 placeholder:text-gray-400 focus:outline-none"
        />

        {quickQuery && (
          <button
            type="button"
            onClick={() => {
              setQuickQuery('');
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
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              handleSubmitSearch();
            }}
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
      </div>

      {searchFocused && quickQuery.trim() !== '' && (
        <div className="absolute left-0 right-0 top-full mt-2 bg-white rounded-2xl shadow-2xl border border-gray-200 divide-y divide-gray-100 max-h-80 overflow-y-auto z-50">
          {onSearchSubmit && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                handleSubmitSearch();
              }}
              className="w-full text-left px-3.5 py-2.5 bg-blue-50/70 hover:bg-blue-100/70 text-[#0078D4] text-xs font-extrabold flex items-center justify-between gap-2"
            >
              <span>View all matches for &ldquo;{quickQuery.trim()}&rdquo; in Inventory List</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          )}

          {searchResults.length > 0 ? (
            searchResults.map((item) => {
              const isMapped = locatedCatalogSet.has(
                item.catalogNo.toLowerCase()
              );
              return (
                <button
                  key={item.catalogNo}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelect(item.catalogNo);
                  }}
                  className="w-full text-left p-3.5 hover:bg-blue-50/80 transition flex items-center justify-between gap-3 text-gray-800"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-[#0078D4] bg-blue-50 px-2 py-0.5 rounded">
                        {item.catalogNo}
                      </span>
                      {item.manufacturer && (
                        <span className="text-[11px] text-gray-500 font-medium">
                          {item.manufacturer}
                        </span>
                      )}
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          isMapped
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {isMapped ? 'Mapped' : 'Unassigned'}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-gray-900 truncate mt-1">
                      {item.description}
                    </p>
                    {item.alias && (
                      <p className="text-[11px] text-gray-500 italic truncate">
                        Alias: {item.alias}
                      </p>
                    )}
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
              No matching products found for &ldquo;{quickQuery}&rdquo;
            </div>
          )}
        </div>
      )}
    </div>
  );
};