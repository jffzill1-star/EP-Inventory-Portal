import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  ClipboardList,
  Search,
  MapPin,
  AlertTriangle,
  ArrowRight,
  Plus,
  Package,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  X,
  RotateCcw,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { getStockStatus, searchSupplies } from '../../utils/inventoryLogic';
import { formatDynamicAddress } from '../../utils/locationFormatter';

interface InventoryListViewProps {
  onOpenProduct: (catalogNo: string) => void;
  onAssignLocation: (catalogNo: string) => void;
  initialFilter?: string;
  initialQuery?: string;
  onQueryChange?: (query: string) => void;
}

type SortField =
  | 'description'
  | 'catalogNo'
  | 'category'
  | 'quantityOnHand'
  | 'parLevel'
  | 'quantityOnOrder'
  | 'manufacturer'
  | 'area';

export const InventoryListView: React.FC<InventoryListViewProps> = ({
  onOpenProduct,
  onAssignLocation,
  initialFilter,
  initialQuery = '',
  onQueryChange,
}) => {
  const { supplies, locations, activeRole, updateSupply } = useInventory();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const canManageLocations =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';

  const [searchTerm, setSearchTerm] = useState(initialQuery);
  const [statusFilter, setStatusFilter] = useState<string>(
    initialFilter === 'inventory-unlocated' ? 'unlocated' : 'all'
  );
  const [deptFilter, setDeptFilter] = useState<'All' | 'EP' | 'Cath Lab' | 'IR' | 'General'>('All');
  const [zoneFilter, setZoneFilter] = useState<string>('all');
  const [mfgFilter, setMfgFilter] = useState<string>('all');
  const [productTypeFilter, setProductTypeFilter] = useState<string>('all');

  const [sortBy, setSortBy] = useState<SortField>('description');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  useEffect(() => {
    setSearchTerm(initialQuery);
  }, [initialQuery]);

  const handleUpdateSearch = (val: string) => {
    setSearchTerm(val);
    onQueryChange?.(val);
  };

  const locationsByCatalog = useMemo(() => {
    const map = new Map<string, typeof locations>();
    locations.forEach((loc) => {
      if (!loc.active) return;
      const key = loc.catalogNo.toLowerCase();
      const existing = map.get(key) || [];
      existing.push(loc);
      map.set(key, existing);
    });
    return map;
  }, [locations]);

  const mappedSuppliesCount = useMemo(
    () => supplies.filter((s) => locationsByCatalog.has(s.catalogNo.toLowerCase())).length,
    [supplies, locationsByCatalog]
  );

  const availableZones = useMemo(() => {
    const set = new Set<string>();
    locations.forEach((l) => {
      if (l.active && l.area.trim()) set.add(l.area.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [locations]);

  const availableManufacturers = useMemo(() => {
    const set = new Set<string>();
    supplies.forEach((s) => {
      if (s.manufacturer && s.manufacturer.trim()) set.add(s.manufacturer.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [supplies]);

  const availableProductTypes = useMemo(() => {
    const set = new Set<string>();
    supplies.forEach((s) => {
      if (s.category && s.category.trim()) set.add(s.category.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [supplies]);

  const handleSortFieldChange = (newField: SortField) => {
    setSortBy(newField);
    if (newField === 'quantityOnOrder' || newField === 'parLevel') {
      setSortDir('desc');
    } else {
      setSortDir('asc');
    }
  };

  const filteredAndSortedSupplies = useMemo(() => {
    const baseList = searchTerm.trim()
      ? searchSupplies(supplies, searchTerm)
      : supplies;

    const filtered = baseList.filter((s) => {
      const itemLocs = locationsByCatalog.get(s.catalogNo.toLowerCase()) || [];
      const isLocated = itemLocs.length > 0;

      if (
        statusFilter === 'unlocated' &&
        (isLocated || s.isTrunkStock || s.hasNoLocation)
      ) {
        return false;
      }
      if (statusFilter === 'located' && !isLocated) return false;
      if (statusFilter === 'low_stock') {
        const st = getStockStatus(s.quantityOnHand, s.parLevel);
        if (st.status !== 'low' && st.status !== 'critical') return false;
      }

      if (deptFilter !== 'All' && s.department !== deptFilter) {
        return false;
      }

      if (zoneFilter !== 'all') {
        const inZone = itemLocs.some(
          (l) => l.area.toLowerCase() === zoneFilter.toLowerCase()
        );
        if (!inZone) return false;
      }

      if (mfgFilter !== 'all') {
        if ((s.manufacturer || '').toLowerCase() !== mfgFilter.toLowerCase()) {
          return false;
        }
      }

      if (productTypeFilter !== 'all') {
        if ((s.category || '').toLowerCase() !== productTypeFilter.toLowerCase()) {
          return false;
        }
      }

      return true;
    });

    const mult = sortDir === 'asc' ? 1 : -1;

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'catalogNo':
          return (
            a.catalogNo.localeCompare(b.catalogNo, undefined, {
              numeric: true,
              sensitivity: 'base',
            }) * mult
          );

        case 'category': {
          const catA = (a.category || '').trim();
          const catB = (b.category || '').trim();
          if (!catA && !catB) return 0;
          if (!catA) return 1;
          if (!catB) return -1;
          return catA.localeCompare(catB, undefined, { sensitivity: 'base' }) * mult;
        }

        case 'quantityOnHand':
          return (a.quantityOnHand - b.quantityOnHand) * mult;

        case 'parLevel': {
          const parA = a.parLevel ?? -1;
          const parB = b.parLevel ?? -1;
          if (parA === -1 && parB === -1) return 0;
          if (parA === -1) return 1;
          if (parB === -1) return -1;
          return (parA - parB) * mult;
        }

        case 'quantityOnOrder':
          return ((a.quantityOnOrder ?? 0) - (b.quantityOnOrder ?? 0)) * mult;

        case 'manufacturer': {
          const mfgA = (a.manufacturer || '').trim();
          const mfgB = (b.manufacturer || '').trim();
          if (!mfgA && !mfgB) return 0;
          if (!mfgA) return 1;
          if (!mfgB) return -1;
          return mfgA.localeCompare(mfgB, undefined, { sensitivity: 'base' }) * mult;
        }

        case 'area': {
          const locA = locationsByCatalog.get(a.catalogNo.toLowerCase())?.[0]?.area || '';
          const locB = locationsByCatalog.get(b.catalogNo.toLowerCase())?.[0]?.area || '';
          if (!locA && !locB) return 0;
          if (!locA) return 1;
          if (!locB) return -1;
          return locA.localeCompare(locB, undefined, { sensitivity: 'base' }) * mult;
        }

        case 'description':
        default:
          return (
            a.description.localeCompare(b.description, undefined, {
              numeric: true,
              sensitivity: 'base',
            }) * mult
          );
      }
    });
  }, [
    supplies,
    locationsByCatalog,
    searchTerm,
    statusFilter,
    deptFilter,
    zoneFilter,
    mfgFilter,
    productTypeFilter,
    sortBy,
    sortDir,
  ]);

  const hasActiveFilters =
    searchTerm.trim() !== '' ||
    statusFilter !== 'all' ||
    deptFilter !== 'All' ||
    zoneFilter !== 'all' ||
    mfgFilter !== 'all' ||
    productTypeFilter !== 'all';

  const handleResetFilters = () => {
    handleUpdateSearch('');
    setStatusFilter('all');
    setDeptFilter('All');
    setZoneFilter('all');
    setMfgFilter('all');
    setProductTypeFilter('all');
    setSortBy('description');
    setSortDir('asc');
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-5 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-lg font-bold text-gray-900 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-slate-700" />
            Clinical Master Inventory
          </h1>
          <p className="text-xs text-gray-500">
            {supplies.length} items cataloged • {mappedSuppliesCount} mapped to storage
          </p>
        </div>

        <span className="text-xs font-bold px-3 py-1 rounded-full bg-blue-50 text-[#0078D4] border border-blue-100">
          Showing {filteredAndSortedSupplies.length} of {supplies.length}
        </span>
      </div>

      {/* Search, Filter & Sort Toolbar */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs space-y-3">
        {/* Search Bar */}
        <div className="relative flex items-center">
          <Search className="w-5 h-5 text-gray-400 absolute left-3.5 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchTerm}
            onChange={(e) => handleUpdateSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                searchInputRef.current?.blur();
              }
            }}
            placeholder="Search catalog, item name, alias, product type, or manufacturer..."
            className="w-full pl-11 pr-10 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => handleUpdateSearch('')}
              className="absolute right-3 p-1 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-200"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Status & Department Filter Pills */}
        <div className="flex items-center gap-2 overflow-x-auto text-xs pb-0.5">
          <button
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition shrink-0 ${
              statusFilter === 'all'
                ? 'bg-slate-800 text-white'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            All Items
          </button>
          <button
            onClick={() => setStatusFilter('unlocated')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition flex items-center gap-1.5 shrink-0 ${
              statusFilter === 'unlocated'
                ? 'bg-amber-600 text-white'
                : 'bg-amber-50 text-amber-700 hover:bg-amber-100'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Needs Location</span>
          </button>
          <button
            onClick={() => setStatusFilter('located')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition shrink-0 ${
              statusFilter === 'located'
                ? 'bg-emerald-600 text-white'
                : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
            }`}
          >
            Mapped Only
          </button>
          <button
            onClick={() => setStatusFilter('low_stock')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition shrink-0 ${
              statusFilter === 'low_stock'
                ? 'bg-red-600 text-white'
                : 'bg-red-50 text-red-700 hover:bg-red-100'
            }`}
          >
            Low / Critical Stock
          </button>

          <div className="h-4 w-px bg-gray-200 mx-0.5 shrink-0" />

          {(['All', 'EP', 'Cath Lab', 'IR', 'General'] as const).map((dept) => (
            <button
              key={dept}
              type="button"
              onClick={() => setDeptFilter(dept)}
              className={`px-2.5 py-1.5 rounded-lg font-semibold transition shrink-0 ${
                deptFilter === dept
                  ? 'bg-[#0078D4] text-white'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {dept === 'All' ? 'All Depts' : dept}
            </button>
          ))}
        </div>

        {/* Secondary Filters (Product Type, Area/Zone & Manufacturer) + Multi-Field Sort */}
        <div className="pt-2.5 border-t border-gray-100 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
          <div className="sm:col-span-3">
            <select
              value={productTypeFilter}
              onChange={(e) => setProductTypeFilter(e.target.value)}
              aria-label="Filter by Product Type"
              className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
            >
              <option value="all">Product Type: All</option>
              {availableProductTypes.map((pt) => (
                <option key={pt} value={pt}>
                  {pt}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3">
            <select
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value)}
              aria-label="Filter by Area (Zone)"
              className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
            >
              <option value="all">Area (Zone): All</option>
              {availableZones.map((zone) => (
                <option key={zone} value={zone}>
                  Zone: {zone}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3">
            <select
              value={mfgFilter}
              onChange={(e) => setMfgFilter(e.target.value)}
              aria-label="Filter by Manufacturer"
              className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-semibold text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
            >
              <option value="all">Manufacturer: All</option>
              {availableManufacturers.map((mfg) => (
                <option key={mfg} value={mfg}>
                  Mfg: {mfg}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3 flex items-center gap-1.5">
            <div className="relative flex-1">
              <ArrowUpDown className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2.5 pointer-events-none" />
              <select
                value={sortBy}
                onChange={(e) => handleSortFieldChange(e.target.value as SortField)}
                aria-label="Sort inventory by"
                className="w-full pl-8 pr-2 py-2 bg-blue-50/70 border border-blue-200/80 rounded-xl text-xs font-bold text-[#0078D4] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
              >
                <option value="description">Sort: Product Name</option>
                <option value="catalogNo">Sort: Catalog #</option>
                <option value="category">Sort: Product Type</option>
                <option value="quantityOnHand">Sort: On Hand</option>
                <option value="parLevel">Sort: Par Level</option>
                <option value="quantityOnOrder">Sort: Qty on Order</option>
                <option value="manufacturer">Sort: Manufacturer</option>
                <option value="area">Sort: Area (Zone)</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
              className="px-2.5 py-2 rounded-xl bg-blue-50/70 hover:bg-blue-100 border border-blue-200/80 text-[#0078D4] font-bold text-xs flex items-center gap-1 shrink-0 transition"
              title={
                sortDir === 'asc'
                  ? 'Ascending (Low to High / A–Z)'
                  : 'Descending (High to Low / Z–A)'
              }
              aria-label="Toggle sort direction"
            >
              {sortDir === 'asc' ? (
                <>
                  <ArrowUp className="w-3.5 h-3.5" />
                  <span className="text-[11px]">Asc</span>
                </>
              ) : (
                <>
                  <ArrowDown className="w-3.5 h-3.5" />
                  <span className="text-[11px]">Desc</span>
                </>
              )}
            </button>
          </div>
        </div>

        {hasActiveFilters && (
          <div className="flex items-center justify-between pt-1 text-[11px]">
            <span className="text-gray-500">
              Filtered view active ({filteredAndSortedSupplies.length} matching items)
            </span>
            <button
              type="button"
              onClick={handleResetFilters}
              className="text-[#0078D4] hover:underline font-bold flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset All Filters &amp; Sort</span>
            </button>
          </div>
        )}
      </div>

      {/* Items List */}
      <div className="space-y-3">
        {filteredAndSortedSupplies.length === 0 ? (
          <div className="bg-white rounded-2xl p-8 border border-gray-200 text-center space-y-3">
            <Package className="w-10 h-10 text-gray-300 mx-auto" />
            <p className="font-bold text-gray-700 text-sm">No supplies match filters</p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold"
              >
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          filteredAndSortedSupplies.map((supply, idx) => {
            const locs = locationsByCatalog.get(supply.catalogNo.toLowerCase()) || [];
            const isLocated = locs.length > 0;
            const primaryLoc = locs[0];
            const stock = getStockStatus(supply.quantityOnHand, supply.parLevel);

            return (
              <div
                key={`${supply.catalogNo}-${idx}`}
                className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs hover:border-blue-300 transition space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-[#0078D4] bg-blue-50 px-2 py-0.5 rounded">
                        {supply.catalogNo}
                      </span>
                      {supply.department && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                          {supply.department}
                        </span>
                      )}
                      {supply.category && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                          {supply.category}
                        </span>
                      )}
                      {supply.manufacturer && (
                        <span className="text-[11px] font-medium text-gray-500">
                          {supply.manufacturer}
                        </span>
                      )}
                      {supply.isTrunkStock && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-800">
                          Trunk Stock
                        </span>
                      )}
                      {supply.hasNoLocation && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                          No Location Queue
                        </span>
                      )}
                    </div>
                    <h2
                      onClick={() => onOpenProduct(supply.catalogNo)}
                      className="font-bold text-gray-900 text-sm mt-1 cursor-pointer hover:text-[#0078D4] transition"
                    >
                      {supply.description}
                    </h2>
                    {supply.alias && (
                      <p className="text-xs text-gray-500 italic mt-0.5">
                        Alias: {supply.alias}
                      </p>
                    )}
                  </div>

                  {/* Stock & Order Metrics */}
                  <div className="shrink-0 text-right space-y-1">
                    <span
                      className={`inline-block text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${stock.badgeClass}`}
                    >
                      {supply.quantityOnHand} on hand
                    </span>
                    <div className="flex items-center justify-end gap-2 text-[10px] text-gray-500 font-medium">
                      {supply.parLevel !== undefined && <span>Par: {supply.parLevel}</span>}
                      {(supply.quantityOnOrder ?? 0) > 0 && (
                        <span className="text-[#0078D4] font-bold">
                          On Order: {supply.quantityOnOrder}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Location Bar */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-100 text-xs">
                  {isLocated && primaryLoc ? (
                    <div className="flex items-center gap-1.5 text-emerald-800 truncate font-semibold">
                      <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span className="truncate">{formatDynamicAddress(primaryLoc)}</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 text-amber-700 font-semibold">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>
                        {supply.isTrunkStock
                          ? 'Trunk Stock (No Default Location)'
                          : supply.hasNoLocation
                          ? 'Marked Has No Location (Admin Review)'
                          : 'No Location Assigned'}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center gap-2 shrink-0">
                    {!isLocated && canManageLocations ? (
                      <div className="flex items-center gap-1.5">
                        {!supply.hasNoLocation && !supply.isTrunkStock && (
                          <button
                            type="button"
                            onClick={() =>
                              updateSupply(supply.catalogNo, { hasNoLocation: true })
                            }
                            className="px-2.5 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg font-bold text-xs"
                            title="Move out of Needs Location into Admin Review Queue"
                          >
                            No Location
                          </button>
                        )}
                        <button
                          onClick={() => onAssignLocation(supply.catalogNo)}
                          className="px-2.5 py-1.5 bg-amber-600 text-white rounded-lg font-bold text-xs hover:bg-amber-700 flex items-center gap-1"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Map Location</span>
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => onOpenProduct(supply.catalogNo)}
                        className="px-2.5 py-1.5 text-[#0078D4] hover:bg-blue-50 rounded-lg font-bold text-xs flex items-center gap-1"
                      >
                        <span>Details</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};