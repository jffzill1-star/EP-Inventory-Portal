import React, { useState, useEffect } from 'react';
import {
  Boxes,
  MapPin,
  ArrowRight,
  Package,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { Supply, SupplyLocation } from '../../types/inventory';
import { formatDynamicAddress } from '../../utils/locationFormatter';

interface BrowseStorageViewProps {
  onOpenProduct: (catalogNo: string) => void;
}

export const BrowseStorageView: React.FC<BrowseStorageViewProps> = ({
  onOpenProduct,
}) => {
  const { areas, assets, locations, supplies } = useInventory();

  const [selectedArea, setSelectedArea] = useState<string>(areas[0] || 'Sterile Core');
  const [selectedAsset, setSelectedAsset] = useState<string>('Farawave Cart');

  useEffect(() => {
    if (areas.length > 0 && !areas.includes(selectedArea)) {
      setSelectedArea(areas[0]);
    }
  }, [areas, selectedArea]);

  const areaAssets = assets.filter(
    (a) => a.area.toLowerCase() === selectedArea.toLowerCase() && a.active
  );

  useEffect(() => {
    if (areaAssets.length === 0) {
      if (selectedAsset !== '') setSelectedAsset('');
    } else if (!areaAssets.some((a) => a.asset === selectedAsset)) {
      setSelectedAsset(areaAssets[0].asset);
    }
  }, [selectedArea, areaAssets, selectedAsset]);

  const matchingLocations = selectedAsset
    ? locations.filter(
        (l) =>
          l.area.toLowerCase() === selectedArea.toLowerCase() &&
          l.asset.toLowerCase() === selectedAsset.toLowerCase() &&
          l.active
      )
    : [];

  const storedItems = matchingLocations
    .map((loc) => {
      const supply = supplies.find(
        (s) => s.catalogNo.toLowerCase() === loc.catalogNo.toLowerCase()
      );
      return supply ? { loc, supply } : null;
    })
    .filter((entry): entry is { loc: SupplyLocation; supply: Supply } => entry !== null);

  return (
    <div className="max-w-4xl mx-auto px-4 py-5 space-y-5">
      {/* View Header */}
      <div>
        <h1 className="text-lg font-bold text-gray-900 flex items-center gap-2">
          <Boxes className="w-5 h-5 text-emerald-600" />
          Browse Clinical Storage Hierarchy
        </h1>
        <p className="text-xs text-gray-500">
          Area (Zone) → Asset (Storage Unit) → Inventory Contents
        </p>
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
          <span className="text-[#0078D4]">{selectedArea}</span>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 pt-1">
          {areas.map((areaName) => {
            const isSelected = selectedArea === areaName;
            const assetCount = assets.filter(
              (a) => a.area.toLowerCase() === areaName.toLowerCase() && a.active
            ).length;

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
                  className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                    isSelected ? 'bg-white/25 text-white' : 'bg-gray-200 text-gray-600'
                  }`}
                >
                  {assetCount}
                </span>
              </button>
            );
          })}
        </div>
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
              const itemCount = locations.filter(
                (l) =>
                  l.area.toLowerCase() === selectedArea.toLowerCase() &&
                  l.asset.toLowerCase() === a.asset.toLowerCase() &&
                  l.active
              ).length;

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
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                      {a.assetType}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                        itemCount > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-200 text-gray-500'
                      }`}
                    >
                      {itemCount} SKUs
                    </span>
                  </div>
                  <div className="text-xs font-bold text-gray-900 mt-2 truncate">
                    {a.asset}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Step 3: Stored Inventory Contents */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <span className="w-4 h-4 rounded-full bg-slate-800 text-white flex items-center justify-center text-[10px] font-bold">
              3
            </span>
            <h2 className="text-xs font-bold uppercase tracking-wider text-gray-600">
              Inventory Contents ({storedItems.length} items
              {selectedAsset ? ` in ${selectedAsset}` : ''})
            </h2>
          </div>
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
                  No products have been assigned to{' '}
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
            {storedItems.map(({ loc, supply }, idx) => (
              <div
                key={loc.id || idx}
                onClick={() => onOpenProduct(supply.catalogNo)}
                className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs hover:border-blue-300 hover:shadow-sm transition cursor-pointer flex items-center justify-between gap-3 group"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#0078D4] bg-blue-50 px-2 py-0.5 rounded">
                      {supply.catalogNo}
                    </span>
                    <span className="text-xs font-bold text-gray-900 truncate">
                      {supply.description}
                    </span>
                  </div>

                  <div className="text-xs font-medium text-emerald-800 mt-1.5 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>{formatDynamicAddress(loc)}</span>
                  </div>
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