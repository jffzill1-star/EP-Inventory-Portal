import React, { useState, useMemo } from 'react';
import {
  MapPin,
  Navigation,
  Search,
  Plus,
  Share2,
  Check,
  Compass,
  ArrowRight,
  X,
  Boxes,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { searchSupplies } from '../../utils/inventoryLogic';
import { formatDynamicAddress } from '../../utils/locationFormatter';

interface DepartmentMapViewProps {
  onOpenProduct: (catalogNo: string) => void;
}

interface ZoneCoord {
  x: number;
  y: number;
  w: number;
  h: number;
  shortLabel: string;
  color: string;
}

const DEFAULT_ZONE_LAYOUT: Record<string, ZoneCoord> = {
  'Sterile Core': { x: 240, y: 120, w: 180, h: 110, shortLabel: 'Sterile Core', color: '#DBEAFE' },
  'Outer Core': { x: 240, y: 255, w: 180, h: 85, shortLabel: 'Outer Core', color: '#E0F2FE' },
  'EP Supply Room 1': { x: 40, y: 120, w: 165, h: 95, shortLabel: 'EP Supply 1', color: '#D1FAE5' },
  'EP Supply Room 2': { x: 40, y: 240, w: 165, h: 100, shortLabel: 'EP Supply 2', color: '#A7F3D0' },
  'Lab 1': { x: 40, y: 20, w: 110, h: 75, shortLabel: 'Lab 1', color: '#FEF3C7' },
  'Lab 2': { x: 170, y: 20, w: 110, h: 75, shortLabel: 'Lab 2', color: '#FEF3C7' },
  'Lab 10': { x: 300, y: 20, w: 110, h: 75, shortLabel: 'Lab 10', color: '#FEF3C7' },
  'Lab 11': { x: 430, y: 20, w: 110, h: 75, shortLabel: 'Lab 11', color: '#FEF3C7' },
  'Lab 12': { x: 455, y: 120, w: 110, h: 80, shortLabel: 'Lab 12', color: '#FDE68A' },
  'Lab 12 Vestibule': { x: 455, y: 215, w: 110, h: 55, shortLabel: 'Lab 12 Vest.', color: '#F3F4F6' },
  'Lab 14': { x: 455, y: 285, w: 110, h: 75, shortLabel: 'Lab 14', color: '#FEF3C7' },
  'Cath Lab Storage': { x: 40, y: 365, w: 235, h: 65, shortLabel: 'Cath Storage', color: '#EDE9FE' },
  'IR Suite Holding': { x: 305, y: 365, w: 260, h: 65, shortLabel: 'IR Holding', color: '#FCE7F3' },
};

function getZoneCenter(coord: ZoneCoord): { cx: number; cy: number } {
  return { cx: coord.x + coord.w / 2, cy: coord.y + coord.h / 2 };
}

function dist(a: { cx: number; cy: number }, b: { cx: number; cy: number }): number {
  return Math.hypot(a.cx - b.cx, a.cy - b.cy);
}

export const DepartmentMapView: React.FC<DepartmentMapViewProps> = ({
  onOpenProduct,
}) => {
  const { supplies, locations, areas } = useInventory();

  const [startArea, setStartArea] = useState<string>('Sterile Core');
  const [selectedZone, setSelectedZone] = useState<string | null>(null);
  const [pickQuery, setPickQuery] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [pickCatalogs, setPickCatalogs] = useState<string[]>([]);
  const [copiedRoute, setCopiedRoute] = useState(false);

  const activeSupplies = useMemo(
    () => supplies.filter((s) => !s.isArchived),
    [supplies]
  );

  const searchablePool = useMemo(
    () => (includeArchived ? supplies : activeSupplies),
    [includeArchived, supplies, activeSupplies]
  );

  const primaryLocByCat = useMemo(() => {
    const map = new Map<string, (typeof locations)[number]>();
    locations.forEach((l) => {
      if (!l.active) return;
      const key = l.catalogNo.toLowerCase();
      if (!map.has(key)) map.set(key, l);
    });
    return map;
  }, [locations]);

  const zoneCoords = useMemo(() => {
    const coords: Record<string, ZoneCoord> = { ...DEFAULT_ZONE_LAYOUT };
    let customIdx = 0;
    areas.forEach((areaName) => {
      if (!coords[areaName]) {
        const col = customIdx % 3;
        const row = Math.floor(customIdx / 3);
        coords[areaName] = {
          x: 40 + col * 180,
          y: 450 + row * 75,
          w: 165,
          h: 60,
          shortLabel: areaName.slice(0, 18),
          color: '#E5E7EB',
        };
        customIdx++;
      }
    });
    return coords;
  }, [areas]);

  const skuCountByArea = useMemo(() => {
    const counts = new Map<string, number>();
    activeSupplies.forEach((s) => {
      const loc = primaryLocByCat.get(s.catalogNo.toLowerCase());
      if (loc) {
        counts.set(loc.area, (counts.get(loc.area) || 0) + 1);
      }
    });
    return counts;
  }, [activeSupplies, primaryLocByCat]);

  const searchMatches = useMemo(() => {
    if (!pickQuery.trim()) return [];
    return searchSupplies(searchablePool, pickQuery)
      .filter((s) => !pickCatalogs.includes(s.catalogNo))
      .slice(0, 6);
  }, [searchablePool, pickQuery, pickCatalogs]);

  const routePlan = useMemo(() => {
    const stopsByArea = new Map<
      string,
      {
        catalogNo: string;
        description: string;
        address: string;
        qtyOnHand: number;
      }[]
    >();
    const unmappedItems: { catalogNo: string; description: string }[] = [];

    pickCatalogs.forEach((cat) => {
      const sup = supplies.find(
        (s) => s.catalogNo.toLowerCase() === cat.toLowerCase()
      );
      if (!sup) return;
      const loc = primaryLocByCat.get(cat.toLowerCase());
      if (!loc || !zoneCoords[loc.area]) {
        unmappedItems.push({ catalogNo: sup.catalogNo, description: sup.description });
        return;
      }
      const list = stopsByArea.get(loc.area) || [];
      list.push({
        catalogNo: sup.catalogNo,
        description: sup.description,
        address: formatDynamicAddress(loc),
        qtyOnHand: sup.quantityOnHand,
      });
      stopsByArea.set(loc.area, list);
    });

    const remainingAreas = Array.from(stopsByArea.keys());
    const orderedStops: {
      step: number;
      area: string;
      center: { cx: number; cy: number };
      items: {
        catalogNo: string;
        description: string;
        address: string;
        qtyOnHand: number;
      }[];
    }[] = [];

    const startCoord = zoneCoords[startArea] || zoneCoords['Sterile Core'];
    let currentPt = getZoneCenter(startCoord);

    while (remainingAreas.length > 0) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < remainingAreas.length; i++) {
        const candidateCenter = getZoneCenter(zoneCoords[remainingAreas[i]]);
        const d = dist(currentPt, candidateCenter);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      const nextArea = remainingAreas.splice(bestIdx, 1)[0];
      const nextCenter = getZoneCenter(zoneCoords[nextArea]);
      orderedStops.push({
        step: orderedStops.length + 1,
        area: nextArea,
        center: nextCenter,
        items: stopsByArea.get(nextArea) || [],
      });
      currentPt = nextCenter;
    }

    return {
      startCenter: getZoneCenter(startCoord),
      orderedStops,
      unmappedItems,
    };
  }, [pickCatalogs, supplies, primaryLocByCat, zoneCoords, startArea]);

  const zoneSupplies = useMemo(() => {
    if (!selectedZone) return [];
    return activeSupplies
      .map((s) => {
        const loc = primaryLocByCat.get(s.catalogNo.toLowerCase());
        if (!loc || loc.area.toLowerCase() !== selectedZone.toLowerCase()) return null;
        return { supply: s, address: formatDynamicAddress(loc) };
      })
      .filter((x): x is { supply: (typeof supplies)[number]; address: string } => x !== null)
      .slice(0, 30);
  }, [selectedZone, activeSupplies, primaryLocByCat]);

  const handleAddToPickList = (catalogNo: string) => {
    setPickCatalogs((prev) => (prev.includes(catalogNo) ? prev : [...prev, catalogNo]));
    setPickQuery('');
  };

  const handleRemoveFromPickList = (catalogNo: string) => {
    setPickCatalogs((prev) => prev.filter((c) => c !== catalogNo));
  };

  const handleShareToEpHub = () => {
    const payload = {
      source: 'EP Inventory Portal',
      startArea,
      generatedAt: new Date().toISOString(),
      stops: routePlan.orderedStops.map((s) => ({
        step: s.step,
        area: s.area,
        items: s.items,
      })),
    };
    navigator.clipboard?.writeText(JSON.stringify(payload, null, 2));
    setCopiedRoute(true);
    setTimeout(() => setCopiedRoute(false), 2200);
  };

  const allZoneEntries = Object.entries(zoneCoords);
  const svgHeight = Math.max(
    450,
    ...allZoneEntries.map(([, c]) => c.y + c.h + 24)
  );

  const routePoints = useMemo(() => {
    if (routePlan.orderedStops.length === 0) return '';
    const pts = [
      `${routePlan.startCenter.cx},${routePlan.startCenter.cy}`,
      ...routePlan.orderedStops.map((s) => `${s.center.cx},${s.center.cy}`),
    ];
    return pts.join(' ');
  }, [routePlan]);

  return (
    <div className="max-w-4xl mx-auto px-4 py-5 space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <Compass className="w-5 h-5 text-[#0078D4]" />
              Department Floor Map &amp; Pull Route
            </h1>
            <p className="text-xs text-gray-500">
              Add items to build the fastest pull path across rooms &amp; carts, or tap any zone to inspect stock
            </p>
          </div>

          {routePlan.orderedStops.length > 0 && (
            <button
              type="button"
              onClick={handleShareToEpHub}
              className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#0078D4] border border-blue-200 text-xs font-bold flex items-center gap-1.5 transition"
            >
              {copiedRoute ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Route Copied for EP Hub</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Copy Route for EP Hub</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Pick List Search + Starting Point */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start">
          <div className="sm:col-span-8 space-y-1.5">
            <div className="relative">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3 pointer-events-none" />
              <input
                type="text"
                value={pickQuery}
                onChange={(e) => setPickQuery(e.target.value)}
                placeholder="Add item to pull route (search catalog #, name, or alias)..."
                className="w-full pl-9 pr-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
              />
              {searchMatches.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1.5 bg-white rounded-xl shadow-2xl border border-gray-200 divide-y divide-gray-100 max-h-60 overflow-y-auto z-40">
                  {searchMatches.map((item) => {
                    const loc = primaryLocByCat.get(item.catalogNo.toLowerCase());
                    return (
                      <button
                        key={item.catalogNo}
                        type="button"
                        onClick={() => handleAddToPickList(item.catalogNo)}
                        className="w-full text-left px-3 py-2 hover:bg-blue-50 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-[#0078D4]">
                              {item.catalogNo}
                            </span>
                            {item.isArchived && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                                Archived
                              </span>
                            )}
                          </div>
                          <span className="font-semibold text-gray-900">{item.description}</span>
                          <div className="text-[10px] text-gray-500">
                            {loc ? formatDynamicAddress(loc) : 'Unmapped location'}
                          </div>
                        </div>
                        <Plus className="w-4 h-4 text-[#0078D4] shrink-0" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end px-1">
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
          </div>

          <div className="sm:col-span-4">
            <select
              value={startArea}
              onChange={(e) => setStartArea(e.target.value)}
              aria-label="Route Starting Zone"
              className="w-full px-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
            >
              {Object.keys(zoneCoords).map((areaName) => (
                <option key={areaName} value={areaName}>
                  Start: {areaName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Active Pick List Chips */}
        {pickCatalogs.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap pt-1">
            {pickCatalogs.map((cat) => (
              <span
                key={cat}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-[#0078D4] font-mono text-[11px] font-bold"
              >
                {cat}
                <button
                  type="button"
                  onClick={() => handleRemoveFromPickList(cat)}
                  className="text-blue-400 hover:text-red-600"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={() => setPickCatalogs([])}
              className="text-[11px] font-bold text-red-600 hover:underline ml-1"
            >
              Clear Route
            </button>
          </div>
        )}
      </div>

      {/* 2D Interactive SVG Department Floor Plan */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold text-gray-800 flex items-center gap-1.5">
            <MapPin className="w-4 h-4 text-[#0078D4]" />
            <span>Interactive EP / Cath / IR Floor Plan</span>
          </span>
          <span className="text-[11px] text-gray-500">Tap any room to view items</span>
        </div>

        <div className="w-full overflow-x-auto rounded-xl border border-gray-200 bg-slate-50">
          <svg
            viewBox={`0 0 605 ${svgHeight}`}
            className="w-full min-w-[520px] h-auto select-none"
          >
            <defs>
              <pattern id="floorGrid" width="24" height="24" patternUnits="userSpaceOnUse">
                <path
                  d="M 24 0 L 0 0 0 24"
                  fill="none"
                  stroke="#E2E8F0"
                  strokeWidth="0.7"
                />
              </pattern>
            </defs>
            <rect width="605" height={svgHeight} fill="url(#floorGrid)" />

            {allZoneEntries.map(([areaName, coord]) => {
              const count = skuCountByArea.get(areaName) || 0;
              const isSelected = selectedZone === areaName;
              const isStart = startArea === areaName;
              const stopInfo = routePlan.orderedStops.find((s) => s.area === areaName);

              return (
                <g
                  key={areaName}
                  onClick={() =>
                    setSelectedZone((prev) => (prev === areaName ? null : areaName))
                  }
                  className="cursor-pointer"
                >
                  <rect
                    x={coord.x}
                    y={coord.y}
                    width={coord.w}
                    height={coord.h}
                    rx={12}
                    fill={coord.color}
                    stroke={
                      stopInfo
                        ? '#0078D4'
                        : isSelected
                        ? '#0F172A'
                        : isStart
                        ? '#059669'
                        : '#94A3B8'
                    }
                    strokeWidth={stopInfo || isSelected ? 3 : 1.5}
                  />
                  <text
                    x={coord.x + coord.w / 2}
                    y={coord.y + coord.h / 2 - 4}
                    textAnchor="middle"
                    className="fill-slate-900 text-[11px] font-extrabold"
                  >
                    {coord.shortLabel}
                  </text>
                  <text
                    x={coord.x + coord.w / 2}
                    y={coord.y + coord.h / 2 + 12}
                    textAnchor="middle"
                    className="fill-slate-600 text-[9px] font-semibold"
                  >
                    {count} SKU{count === 1 ? '' : 's'}
                  </text>
                </g>
              );
            })}

            {routePoints && (
              <polyline
                points={routePoints}
                fill="none"
                stroke="#0078D4"
                strokeWidth="4"
                strokeDasharray="8 5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {routePlan.orderedStops.length > 0 && (
              <g>
                <circle
                  cx={routePlan.startCenter.cx}
                  cy={routePlan.startCenter.cy}
                  r={11}
                  fill="#059669"
                  stroke="#FFFFFF"
                  strokeWidth={2.5}
                />
                <text
                  x={routePlan.startCenter.cx}
                  y={routePlan.startCenter.cy + 3.5}
                  textAnchor="middle"
                  className="fill-white text-[9px] font-black"
                >
                  S
                </text>
              </g>
            )}

            {routePlan.orderedStops.map((stop) => (
              <g key={stop.area}>
                <circle
                  cx={stop.center.cx}
                  cy={stop.center.cy}
                  r={13}
                  fill="#0078D4"
                  stroke="#FFFFFF"
                  strokeWidth={2.5}
                />
                <text
                  x={stop.center.cx}
                  y={stop.center.cy + 4}
                  textAnchor="middle"
                  className="fill-white text-[11px] font-black"
                >
                  {stop.step}
                </text>
              </g>
            ))}
          </svg>
        </div>
      </div>

      {/* Step-by-Step Pull Route Directions */}
      {routePlan.orderedStops.length > 0 && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-blue-200 shadow-xs space-y-3">
          <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
            <Navigation className="w-4 h-4 text-[#0078D4]" />
            <span>
              Optimized Pull Route ({routePlan.orderedStops.length} Stop
              {routePlan.orderedStops.length === 1 ? '' : 's'})
            </span>
          </h2>

          <div className="space-y-2.5">
            {routePlan.orderedStops.map((stop) => (
              <div
                key={stop.area}
                className="p-3.5 rounded-xl bg-slate-50 border border-gray-200/90 space-y-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-[#0078D4] text-white font-black text-xs flex items-center justify-center shrink-0">
                    {stop.step}
                  </span>
                  <span className="font-extrabold text-gray-900">{stop.area}</span>
                </div>
                <div className="pl-8 space-y-1.5">
                  {stop.items.map((item) => (
                    <div
                      key={item.catalogNo}
                      onClick={() => onOpenProduct(item.catalogNo)}
                      className="p-2 rounded-lg bg-white border border-gray-200/70 hover:border-blue-300 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-bold text-[#0078D4] mr-1.5">
                          {item.catalogNo}
                        </span>
                        <span className="font-semibold text-gray-900">{item.description}</span>
                        <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">
                          {item.address}
                        </div>
                      </div>
                      <span className="shrink-0 font-bold text-gray-700 bg-gray-100 px-2 py-0.5 rounded">
                        OH: {item.qtyOnHand}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {routePlan.unmappedItems.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <strong>Unmapped Items (Not on Route):</strong>{' '}
              {routePlan.unmappedItems.map((u) => u.catalogNo).join(', ')}
            </div>
          )}
        </div>
      )}

      {/* Selected Zone Inventory Inspector */}
      {selectedZone && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <Boxes className="w-4 h-4 text-emerald-600" />
              <span>
                {selectedZone} ({zoneSupplies.length} mapped SKU
                {zoneSupplies.length === 1 ? '' : 's'})
              </span>
            </h2>
            <button
              type="button"
              onClick={() => setSelectedZone(null)}
              className="text-xs font-bold text-gray-500 hover:text-gray-800"
            >
              Close
            </button>
          </div>

          {zoneSupplies.length === 0 ? (
            <p className="text-xs text-gray-500 italic">No active items mapped in {selectedZone}.</p>
          ) : (
            <div className="divide-y divide-gray-100 max-h-64 overflow-y-auto text-xs">
              {zoneSupplies.map(({ supply, address }) => (
                <div
                  key={supply.catalogNo}
                  className="py-2 flex items-center justify-between gap-2"
                >
                  <div
                    onClick={() => onOpenProduct(supply.catalogNo)}
                    className="min-w-0 cursor-pointer flex-1"
                  >
                    <span className="font-mono font-bold text-[#0078D4] mr-1.5">
                      {supply.catalogNo}
                    </span>
                    <span className="font-semibold text-gray-900">{supply.description}</span>
                    <div className="text-[11px] text-emerald-700">{address}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleAddToPickList(supply.catalogNo)}
                      className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#0078D4] font-bold text-[11px] flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Route</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenProduct(supply.catalogNo)}
                      className="p-1 text-gray-400 hover:text-[#0078D4]"
                    >
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};