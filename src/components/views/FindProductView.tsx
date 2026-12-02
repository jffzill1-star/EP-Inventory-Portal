import React, { useState, useMemo } from 'react';
import {
  Search,
  MapPin,
  AlertTriangle,
  ArrowRight,
  Plus,
  X,
  Filter,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { searchSupplies, getStockStatus } from '../../utils/inventoryLogic';
import { formatDynamicAddress } from '../../utils/locationFormatter';

interface FindProductViewProps {
  onOpenProduct: (catalogNo: string) => void;
  onAssignLocation: (catalogNo: string) => void;
}

export const FindProductView: React.FC<FindProductViewProps> = ({
  onOpenProduct,
  onAssignLocation,
}) => {
  const { supplies, locations, activeRole } = useInventory();
  const [query, setQuery] = useState('');
  const [selectedDept, setSelectedDept] = useState<'All' | 'EP' | 'Cath Lab' | 'IR' | 'General'>('All');
  const [filterUnlocatedOnly, setFilterUnlocatedOnly] = useState(false);

  const canManageLocations =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';

  const hasActiveFilters =
    query.trim() !== '' || selectedDept !== 'All' || filterUnlocatedOnly;

  const handleResetFilters = () => {
    setQuery('');
    setSelectedDept('All');
    setFilterUnlocatedOnly(false);
  };

  const filteredSupplies = useMemo(() => {
    let list = searchSupplies(supplies, query);

    if (selectedDept !== 'All') {
      list = list.filter((s) => s.department === selectedDept);
    }

    if (filterUnlocatedOnly) {
      const locatedMap = new Set(
        locations.filter((l) => l.active).map((l) => l.catalogNo.toLowerCase())
      );
      list = list.filter((s) => !locatedMap.has(s.catalogNo.toLowerCase()));
    }

    return list;
  }, [supplies, locations, query, selectedDept, filterUnlocatedOnly]);

  return (
    <div className="max-w-4xl mx-auto px-4 py-5 space-y-4">
      {/* Search Header */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold text-gray-900">
              Find Product & Location
            </h1>
            <p className="text-xs text-gray-500">
              Instant answer to: "Where does this item belong?"
            </p>
          </div>
          <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-blue-50 text-[#0078D4]">
            {filteredSupplies.length} {filteredSupplies.length === 1 ? 'result' : 'results'}
          </span>
        </div>

        {/* Search input with large touch area */}
        <div className="relative flex items-center">
          <Search className="w-5 h-5 text-gray-400 absolute left-3.5 pointer-events-none" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search catalog #, product name, or alias..."
            className="w-full pl-11 pr-10 py-3.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium text-gray-900 placeholder-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4] focus:border-transparent transition"
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              className="absolute right-3 p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-200"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-2 overflow-x-auto pt-1 pb-0.5 text-xs">
          <span className="text-gray-400 text-[11px] font-semibold uppercase flex items-center gap-1">
            <Filter className="w-3 h-3" /> Dept:
          </span>
          {(['All', 'EP', 'Cath Lab', 'IR', 'General'] as const).map((dept) => (
            <button
              key={dept}
              onClick={() => setSelectedDept(dept)}
              className={`px-3 py-1.5 rounded-lg font-semibold transition shrink-0 ${
                selectedDept === dept
                  ? 'bg-[#0078D4] text-white shadow-xs'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {dept}
            </button>
          ))}

          <div className="h-4 w-px bg-gray-200 mx-1 shrink-0" />

          <button
            onClick={() => setFilterUnlocatedOnly(!filterUnlocatedOnly)}
            className={`px-3 py-1.5 rounded-lg font-semibold transition shrink-0 flex items-center gap-1 ${
              filterUnlocatedOnly
                ? 'bg-amber-600 text-white shadow-xs'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            <AlertTriangle className="w-3 h-3" />
            Needs Location
          </button>
        </div>
      </div>

      {/* Results List */}
      <div className="space-y-3">
        {filteredSupplies.length === 0 ? (
          <div className="bg-white rounded-2xl p-8 border border-gray-200/80 shadow-xs text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-gray-100 text-gray-400 mx-auto flex items-center justify-center">
              <Search className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-gray-800 text-sm">No clinical supplies found</h3>
            <p className="text-xs text-gray-500 max-w-sm mx-auto">
              {query
                ? `No product matched "${query}". Try searching by partial catalog number or product brand name.`
                : 'No products match the currently selected department or location filters.'}
            </p>
            {hasActiveFilters && (
              <button
                onClick={handleResetFilters}
                className="inline-block mt-2 text-xs font-semibold text-[#0078D4] hover:underline"
              >
                Reset Search Filters
              </button>
            )}
          </div>
        ) : (
          filteredSupplies.map((item, idx) => {
            const activeLocs = locations.filter(
              (l) => l.catalogNo.toLowerCase() === item.catalogNo.toLowerCase() && l.active
            );
            const hasLocation = activeLocs.length > 0;
            const primaryLoc = activeLocs[0];
            const stock = getStockStatus(item.quantityOnHand, item.parLevel);

            return (
              <div
                key={`${item.catalogNo}-${idx}`}
                className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs hover:border-blue-300 transition space-y-3"
              >
                {/* Header: Catalog and Stock Status */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-[#0078D4] bg-blue-50 px-2 py-0.5 rounded border border-blue-100">
                        {item.catalogNo}
                      </span>
                      {item.manufacturer && (
                        <span className="text-[11px] font-medium text-gray-500">
                          {item.manufacturer}
                        </span>
                      )}
                      {item.department && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                          {item.department}
                        </span>
                      )}
                    </div>

                    <h2
                      onClick={() => onOpenProduct(item.catalogNo)}
                      className="font-bold text-gray-900 text-sm mt-1.5 cursor-pointer hover:text-[#0078D4] transition"
                    >
                      {item.description}
                    </h2>

                    {item.alias && (
                      <p className="text-xs text-gray-500 italic mt-0.5">
                        Alias: {item.alias}
                      </p>
                    )}
                  </div>

                  {/* Stock pill */}
                  <div className="shrink-0 text-right">
                    <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${stock.badgeClass}`}>
                      {item.quantityOnHand} on hand
                    </span>
                    {item.parLevel !== undefined && (
                      <div className="text-[10px] text-gray-400 mt-1">
                        Par: {item.parLevel}
                      </div>
                    )}
                  </div>
                </div>

                {/* THE MOST IMPORTANT PART: LOCATION BOX */}
                <div className="pt-2 border-t border-gray-100">
                  {hasLocation ? (
                    <div className="p-3 bg-emerald-50/70 border border-emerald-100 rounded-xl flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                          <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>Belongs In:</span>
                        </div>
                        <p className="text-xs font-semibold text-gray-900 mt-1 truncate">
                          {formatDynamicAddress(primaryLoc)}
                        </p>
                        {activeLocs.length > 1 && (
                          <span className="text-[10px] text-gray-500 mt-0.5 block">
                            +{activeLocs.length - 1} additional location{activeLocs.length > 2 ? 's' : ''}
                          </span>
                        )}
                      </div>

                      <button
                        onClick={() => onOpenProduct(item.catalogNo)}
                        className="shrink-0 px-3 py-2 bg-white hover:bg-emerald-600 hover:text-white border border-emerald-200 text-emerald-700 rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1"
                      >
                        <span>View</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="p-3 bg-amber-50/80 border border-amber-200/90 rounded-xl flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        <div>
                          <p className="text-xs font-bold text-amber-800">
                            No Location Assigned
                          </p>
                          <p className="text-[11px] text-amber-700/80">
                            {canManageLocations
                              ? 'Map this item to its clinical storage unit'
                              : 'Switch to Coordinator or Admin to assign a location'}
                          </p>
                        </div>
                      </div>

                      {canManageLocations ? (
                        <button
                          onClick={() => onAssignLocation(item.catalogNo)}
                          className="shrink-0 px-3 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add First Location</span>
                        </button>
                      ) : (
                        <button
                          onClick={() => onOpenProduct(item.catalogNo)}
                          className="shrink-0 px-3 py-2 bg-white hover:bg-amber-100 border border-amber-200 text-amber-800 rounded-lg text-xs font-bold shadow-xs transition flex items-center gap-1"
                        >
                          <span>View</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};