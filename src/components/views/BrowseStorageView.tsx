import React, { useState, useEffect, useMemo } from 'react';
import {
  Boxes,
  MapPin,
  ArrowRight,
  Package,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { Supply, SupplyLocation } from '../../types/inventory';
import { formatDynamicAddress } from '../../utils/locationFormatter';
import { normalizeCatalogBase } from '../../utils/inventoryLogic';

interface BrowseStorageViewProps {
  onOpenProduct: (catalogNo: string) => void;
}

interface DisplayAssetOption {
  area: string;
  asset: string;
  assetType: string;
  status: 'active' | 'inactive' | 'unregistered';
}

export const BrowseStorageView: React.FC<BrowseStorageViewProps> = ({
  onOpenProduct,
}) => {
  const { areas, assets, locations, supplies } = useInventory();

  const [selectedArea, setSelectedArea] = useState<string>(areas[0] || 'Sterile Core');
  const [selectedAsset, setSelectedAsset] = useState<string>('Farawave Cart');
  const [includeArchived, setIncludeArchived] = useState<boolean>(false);

  // Index supplies by both exact lowercase AND normalized base catalog number
  const { visibleSupplyByCat, allSupplyByCat } = useMemo(() => {
    const visibleMap = new Map<string, Supply>();
    const allMap = new Map<string, Supply>();
    for (const s of supplies) {
      const exact = s.catalogNo.trim().toLowerCase();
      const base = normalizeCatalogBase(s.catalogNo);
      allMap.set(exact, s);
      if (base && !allMap.has(base)) allMap.set(base, s);

      if (includeArchived || !s.isArchived) {
        visibleMap.set(exact, s);
        if (base && !visibleMap.has(base)) visibleMap.set(base, s);
      }
    }
    return { visibleSupplyByCat: visibleMap, allSupplyByCat: allMap };
  }, [supplies, includeArchived]);

  const findVisibleSupply = (catalogNo: string): Supply | undefined => {
    const exact = catalogNo.trim().toLowerCase();
    return visibleSupplyByCat.get(exact) || visibleSupplyByCat.get(normalizeCatalogBase(catalogNo));
  };

  const findAnySupply = (catalogNo: string): Supply | undefined => {
    const exact = catalogNo.trim().toLowerCase();
    return allSupplyByCat.get(exact) || allSupplyByCat.get(normalizeCatalogBase(catalogNo));
  };

  // Count unique visible SKUs per area and per (area, asset) — reactive to includeArchived
  const { skuCountByArea, skuCountByAreaAsset } = useMemo(() => {
    const byArea = new Map<string, Set<string>>();
    const byAreaAsset = new Map<string, Set<string>>();
    for (const l of locations) {
      if (!l.active) continue;
      const sup = findVisibleSupply(l.catalogNo);
      if (!sup) continue;
      const areaKey = l.area.trim().toLowerCase();
      const assetKey = `${areaKey}::${l.asset.trim().toLowerCase()}`;
      const catKey = sup.catalogNo.trim().toLowerCase();

      if (areaKey) {
        let areaSet = byArea.get(areaKey);
        if (!areaSet) {
          areaSet = new Set<string>();
          byArea.set(areaKey, areaSet);
        }
        areaSet.add(catKey);
      }

      let assetSet = byAreaAsset.get(assetKey);
      if (!assetSet) {
        assetSet = new Set<string>();
        byAreaAsset.set(assetKey, assetSet);
      }
      assetSet.add(catKey);
    }
    return { skuCountByArea: byArea, skuCountByAreaAsset: byAreaAsset };
  }, [locations, visibleSupplyByCat]);

  // Include all configured areas PLUS any area that holds active mapped locations,
  // then filter Step 1 to only areas with at least 1 visible SKU (reactive to includeArchived).
  const visibleAreas = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    areas.forEach((a) => {
      const key = a.trim().toLowerCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        list.push(a);
      }
    });
    locations.forEach((loc) => {
      if (!loc.active) return;
      const areaTrim = (loc.area || '').trim();
      const key = areaTrim.toLowerCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        list.push(areaTrim);
      }
    });
    return list.filter((areaName) => (skuCountByArea.get(areaName.trim().toLowerCase())?.size || 0) > 0);
  }, [areas, locations, skuCountByArea]);

  useEffect(() => {
    if (visibleAreas.length === 0) {
      if (selectedArea !== '') setSelectedArea('');
    } else if (!visibleAreas.includes(selectedArea)) {
      setSelectedArea(visibleAreas[0]);
    }
  }, [visibleAreas, selectedArea]);

  // Include active registered assets PLUS any unregistered/inactive asset that still holds active mapped items
  const areaAssets = useMemo<DisplayAssetOption[]>(() => {
    if (!selectedArea) return [];
    const areaLower = selectedArea.trim().toLowerCase();
    const list: DisplayAssetOption[] = [];
    const seen = new Set<string>();

    const registeredByKey = new Map<string, (typeof assets)[number]>();
    assets.forEach((a) => {
      if (a.area.trim().toLowerCase() !== areaLower) return;
      const key = a.asset.trim().toLowerCase();
      registeredByKey.set(key, a);
      if (a.active && !seen.has(key)) {
        seen.add(key);
        list.push({
          area: a.area,
          asset: a.asset,
          assetType: a.assetType,
          status: 'active',
        });
      }
    });

    // Surface any mapped asset name in this room that is missing or inactive in assets[]
    locations.forEach((loc) => {
      if (!loc.active) return;
      if (loc.area.trim().toLowerCase() !== areaLower) return;
      const assetTrim = (loc.asset || '').trim();
      const key = assetTrim.toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      const reg = registeredByKey.get(key);
      list.push({
        area: selectedArea,
        asset: reg ? reg.asset : assetTrim,
        assetType: reg ? reg.assetType : 'Mapped Unit',
        status: reg ? 'inactive' : 'unregistered',
      });
    });

    return list;
  }, [assets, locations, selectedArea]);

  useEffect(() => {
    if (areaAssets.length === 0) {
      if (selectedAsset !== '') setSelectedAsset('');
    } else if (!areaAssets.some((a) => a.asset === selectedAsset)) {
      setSelectedAsset(areaAssets[0].asset);
    }
  }, [selectedArea, areaAssets, selectedAsset]);

  // All active locations grouped by SKU (exact + normalized base) so multi-location items show every tag
  const allActiveLocationsByCat = useMemo(() => {
    const map = new Map<string, SupplyLocation[]>();
    const pushUnique = (key: string, loc: SupplyLocation) => {
      if (!key) return;
      const list = map.get(key) || [];
      if (!list.some((l) => l.id === loc.id)) {
        list.push(loc);
        map.set(key, list);
      }
    };
    locations.forEach((loc) => {
      if (!loc.active) return;
      pushUnique(loc.catalogNo.trim().toLowerCase(), loc);
      const base = normalizeCatalogBase(loc.catalogNo);
      if (base) pushUnique(base, loc);
    });
    return map;
  }, [locations]);

  const matchingLocations = selectedAsset
    ? locations.filter(
        (l) =>
          l.area.trim().toLowerCase() === selectedArea.trim().toLowerCase() &&
          l.asset.trim().toLowerCase() === selectedAsset.trim().toLowerCase() &&
          l.active
      )
    : [];

  const storedItems = matchingLocations
    .map((loc) => {
      const supply = findVisibleSupply(loc.catalogNo);
      if (!supply) return null;
      const siblingLocs =
        allActiveLocationsByCat.get(supply.catalogNo.trim().toLowerCase()) ||
        allActiveLocationsByCat.get(normalizeCatalogBase(supply.catalogNo)) ||
        [];
      const otherAddresses = Array.from(
        new Set(
          siblingLocs
            .filter((other) => other.id !== loc.id)
            .map((other) => formatDynamicAddress(other))
        )
      );
      return { loc, supply, otherAddresses };
    })
    .filter(
      (entry): entry is { loc: SupplyLocation; supply: Supply; otherAddresses: string[] } =>
        entry !== null
    );

  const archivedInSelectedAsset = includeArchived
    ? 0
    : matchingLocations.filter((loc) => {
        if (findVisibleSupply(loc.catalogNo)) return false;
        const anySup = findAnySupply(loc.catalogNo);
        return Boolean(anySup?.isArchived);
      }).length;

  return (
    <div className="max-w-4xl mx-auto px-4 py-5 space-y-5">
      {/* View Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-lg font-bold text-gray-900 flex items-center gap-2">
            <Boxes className="w-5 h-5 text-emerald-600" />
            Browse Clinical Storage Hierarchy
          </h1>
          <p className="text-xs text-gray-500">
            Area (Zone) → Asset (Storage Unit) → Inventory Contents
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={includeArchived}
          onClick={() => setIncludeArchived((prev) => !prev)}
          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold transition ${
            includeArchived
              ? 'bg-blue-50 border-[#0078D4] text-[#0078D4]'
              : 'bg-white border-gray-200 text-gray-600 hover:border-blue-300'
          }`}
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

      {/* Step 1: Area Selector */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs space-y-2">
        <div className="flex items-center justify-between text-xs font-bold text-gray-500 uppercase tracking-wider">
          <span className="flex items-center gap-1.5">
            <span className="w-4 h-4 rounded-full bg-[#0078D4] text-white flex items-center justify-center text-[10px]">
              1
            </span>
            Select Area (Zone)
          </span>
          <span className="text-[#0078D4]">{selectedArea || 'None'}</span>
        </div>

        {visibleAreas.length === 0 ? (
          <p className="text-xs text-gray-400 py-2 italic">
            No areas currently have {includeArchived ? '' : 'active '}mapped inventory.
            {!includeArchived && ' Toggle "Include Archived Supplies" to inspect archived items.'}
          </p>
        ) : (
          <div className="flex items-center gap-2 overflow-x-auto pb-1 pt-1">
            {visibleAreas.map((areaName) => {
              const isSelected = selectedArea === areaName;
              const areaLower = areaName.trim().toLowerCase();
              const skuCount = skuCountByArea.get(areaLower)?.size || 0;

              return (
                <button
                  key={areaName}
                  onClick={() => setSelectedArea(areaName)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 flex items-center gap-1.5 ${
                    isSelected
                      ? 'bg-[#0078D4] text-white shadow-sm'
                      : 'bg-gray-100 hover:bg-gray-200 text-gray-700'
                  }`}
                >
                  <span>{areaName}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full tabular-nums ${
                      isSelected ? 'bg-white/25 text-white' : 'bg-gray-200 text-gray-600'
                    }`}
                  >
                    {skuCount} SKUs
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Step 2: Asset Selector */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs space-y-2">
        <div className="flex items-center justify-between text-xs font-bold text-gray-500 uppercase tracking-wider">
          <span className="flex items-center gap-1.5">
            <span className="w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px]">
              2
            </span>
            Select Storage Unit (Asset) in {selectedArea}
          </span>
          <span className="text-emerald-700">{selectedAsset || 'None'}</span>
        </div>

        {areaAssets.length === 0 ? (
          <p className="text-xs text-gray-400 py-2 italic">
            No storage assets registered in this zone.
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 pt-1">
            {areaAssets.map((a) => {
              const isSelected = selectedAsset === a.asset;
              const assetKey = `${selectedArea.trim().toLowerCase()}::${a.asset
                .trim()
                .toLowerCase()}`;
              const itemCount = skuCountByAreaAsset.get(assetKey)?.size || 0;

              return (
                <button
                  key={a.asset}
                  onClick={() => setSelectedAsset(a.asset)}
                  className={`p-3 text-left rounded-xl transition border flex flex-col justify-between ${
                    isSelected
                      ? 'bg-emerald-50 border-emerald-400 ring-2 ring-emerald-500 shadow-xs'
                      : 'bg-gray-50 hover:bg-emerald-50/50 border-gray-200/70 text-gray-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500 truncate">
                      {a.assetType}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                        itemCount > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-200 text-gray-500'
                      }`}
                    >
                      {itemCount} SKUs
                    </span>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-1">
                    <span className="text-xs font-bold text-gray-900 truncate">{a.asset}</span>
                    {a.status !== 'active' && (
                      <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 shrink-0">
                        {a.status === 'unregistered' ? 'Unreg' : 'Inactive'}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Step 3: Stored Inventory Contents */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <span className="w-4 h-4 rounded-full bg-slate-800 text-white flex items-center justify-center text-[10px] font-bold">
              3
            </span>
            <h2 className="text-xs font-bold uppercase tracking-wider text-gray-600">
              Inventory Contents ({storedItems.length}{' '}
              {includeArchived ? 'total' : 'active'}{' '}
              {storedItems.length === 1 ? 'entry' : 'entries'}
              {selectedAsset ? ` in ${selectedAsset}` : ''})
            </h2>
          </div>
          {archivedInSelectedAsset > 0 && (
            <button
              type="button"
              onClick={() => setIncludeArchived(true)}
              className="text-[11px] font-bold text-amber-700 hover:text-amber-900 hover:underline"
            >
              {archivedInSelectedAsset} archived hidden — Show
            </button>
          )}
        </div>

        {storedItems.length === 0 ? (
          <div className="bg-white rounded-2xl p-8 border border-gray-200/80 shadow-xs text-center space-y-2">
            <Package className="w-10 h-10 text-gray-300 mx-auto" />
            <p className="text-sm font-bold text-gray-700">
              {selectedAsset ? 'Storage Unit Empty' : 'No Storage Unit Selected'}
            </p>
            <p className="text-xs text-gray-500 max-w-sm mx-auto">
              {selectedAsset ? (
                <>
                  No {includeArchived ? '' : 'active '}products have been assigned to{' '}
                  <span className="font-semibold">{selectedAsset}</span> in{' '}
                  <span className="font-semibold">{selectedArea}</span>.
                </>
              ) : (
                <>
                  Register a storage unit in <span className="font-semibold">{selectedArea}</span>{' '}
                  via Administration to browse items here.
                </>
              )}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5">
            {storedItems.map(({ loc, supply, otherAddresses }, idx) => (
              <div
                key={loc.id || idx}
                onClick={() => onOpenProduct(supply.catalogNo)}
                className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs hover:border-blue-300 hover:shadow-sm transition cursor-pointer flex items-center justify-between gap-3 group"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-bold text-[#0078D4] bg-blue-50 px-2 py-0.5 rounded">
                      {supply.catalogNo}
                    </span>
                    {supply.isArchived && (
                      <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-900">
                        Archived
                      </span>
                    )}
                    {otherAddresses.length > 0 && (
                      <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200">
                        {otherAddresses.length + 1} Locations
                      </span>
                    )}
                    <span className="text-xs font-bold text-gray-900 truncate">
                      {supply.description}
                    </span>
                  </div>

                  <div className="text-xs font-medium text-emerald-800 mt-1.5 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>{formatDynamicAddress(loc)}</span>
                  </div>

                  {otherAddresses.length > 0 && (
                    <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-bold uppercase text-teal-700">
                        Also stocked in:
                      </span>
                      {otherAddresses.map((addr) => (
                        <span
                          key={addr}
                          className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-teal-50/80 border border-teal-200/80 text-teal-900"
                        >
                          {addr}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right">
                    <div className="text-sm font-extrabold text-gray-900">
                      {supply.quantityOnHand} ea
                    </div>
                    <div className="text-[10px] text-gray-400">
                      Par: {supply.parLevel ?? '—'}
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-gray-300 group-hover:text-[#0078D4] group-hover:translate-x-0.5 transition" />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};