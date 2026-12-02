import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  MapPin,
  Check,
  Grid,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Layers,
  Lock,
  Plus,
  Minus,
  Box,
  Anchor,
} from 'lucide-react';
import { Supply, SupplyLocation } from '../../types/inventory';
import { formatDynamicAddress, getDynamicBreadcrumbTokens } from '../../utils/locationFormatter';
import { useInventory } from '../../context/InventoryContext';

interface AssignLocationModalProps {
  supply: Supply;
  existingLocation?: SupplyLocation | null;
  isOpen: boolean;
  onClose: () => void;
  onSaved: (location: SupplyLocation) => void;
}

const LEVEL_OPTIONS = ['1', '2', '3', '4', '5', '6', '7', '8'];
const POSITION_NUMBERS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
const STICKY_CONTEXT_KEY = 'ep_portal_sticky_loc_ctx_v2';

const ROW_LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;
const ROW_LABELS = ['Front', 'Row B', 'Row C', 'Row D', 'Back'];

const GRID_PRESETS: { label: string; rows: number[] }[] = [
  { label: '3 × 3', rows: [3, 3, 3] },
  { label: '3 Front / 2 Back', rows: [3, 2] },
  { label: '4 × 3', rows: [4, 4, 4] },
  { label: '5 × 3', rows: [5, 5, 5] },
];

interface StickyContext {
  keep: boolean;
  area: string;
  asset: string;
  section: string;
  level: string;
}

function readStickyContext(): StickyContext {
  try {
    const raw = sessionStorage.getItem(STICKY_CONTEXT_KEY);
    if (!raw) return { keep: false, area: '', asset: '', section: '', level: '' };
    const parsed = JSON.parse(raw);
    return {
      keep: Boolean(parsed.keep),
      area: typeof parsed.area === 'string' ? parsed.area : '',
      asset: typeof parsed.asset === 'string' ? parsed.asset : '',
      section: typeof parsed.section === 'string' ? parsed.section : '',
      level: typeof parsed.level === 'string' ? parsed.level : '',
    };
  } catch {
    return { keep: false, area: '', asset: '', section: '', level: '' };
  }
}

function buildPositionString(
  prefix: string,
  num: string,
  containerMod: 'none' | 'bin' | 'hook'
): string | undefined {
  const cleanNum = num.trim();
  const cleanPrefix = prefix.trim();
  if (!cleanNum && containerMod === 'none') return undefined;

  let base = '';
  if (cleanNum) {
    if (!cleanPrefix) {
      base = cleanNum;
    } else if (cleanPrefix.length <= 2) {
      // Short prefixes like "P" or "H" format compactly as "P3" or "H8"
      base = `${cleanPrefix}${cleanNum}`;
    } else {
      // Longer prefixes like "Slot" or "Hook" format with a space: "Slot 3"
      base = `${cleanPrefix} ${cleanNum}`;
    }
  }

  if (containerMod === 'bin') {
    return base ? `${base} (Bin)` : 'Bin';
  }
  if (containerMod === 'hook') {
    return base ? `${base} (Hook)` : 'Hook';
  }
  return base || undefined;
}

export const AssignLocationModal: React.FC<AssignLocationModalProps> = ({
  supply,
  existingLocation,
  isOpen,
  onClose,
  onSaved,
}) => {
  const { assets, areas, sections, storageTypes, addLocation, modifyLocation, updateSupply } =
    useInventory();

  // Position prefix pills are admin-customizable via `storageTypes`
  const positionPrefixes = useMemo(
    () => (storageTypes.length > 0 ? storageTypes : ['P', 'H', 'Slot', 'Hook']),
    [storageTypes]
  );

  // Ordered 1-for-1 with display: Area -> Unit -> Sub-Zone -> Level -> Position -> Coordinate
  const [area, setArea] = useState<string>('');
  const [asset, setAsset] = useState<string>('');
  const [section, setSection] = useState<string>('');
  const [level, setLevel] = useState<string>('');

  const [posPrefix, setPosPrefix] = useState<string>('P');
  const [posNumber, setPosNumber] = useState<string>('');
  const [containerMod, setContainerMod] = useState<'none' | 'bin' | 'hook'>('none');

  const [coordinate, setCoordinate] = useState<string>('');
  const [showCoordinateGrid, setShowCoordinateGrid] = useState<boolean>(false);
  const [rowCapacities, setRowCapacities] = useState<number[]>([3, 3, 3]);
  const [keepBatchContext, setKeepBatchContext] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;

    if (existingLocation) {
      setArea(existingLocation.area || '');
      setAsset(existingLocation.asset || '');
      setSection(existingLocation.section || '');
      const resolvedLevel = (existingLocation.level || existingLocation.storageNumber || '')
        .trim()
        .replace(/^L/i, '');
      setLevel(resolvedLevel);

      const rawPos = (existingLocation.position || '').trim();
      if (/\(Bin\)\s*$/i.test(rawPos)) {
        setContainerMod('bin');
      } else if (/\(Hook\)\s*$/i.test(rawPos)) {
        setContainerMod('hook');
      } else {
        setContainerMod('none');
      }
      const strippedPos = rawPos.replace(/\s*\((?:Bin|Hook)\)\s*$/i, '').trim();
      const matchPos = strippedPos.match(/^([A-Za-z]+)\s*(\d+(?:\s*[-–]\s*\d+)?)$/);
      if (matchPos) {
        setPosPrefix(matchPos[1]);
        setPosNumber(matchPos[2].replace(/\s+/g, ''));
      } else if (/^\d/.test(strippedPos)) {
        setPosPrefix(positionPrefixes[0] || 'P');
        setPosNumber(strippedPos);
      } else {
        setPosPrefix(positionPrefixes[0] || 'P');
        setPosNumber('');
      }

      const existingCoord = (existingLocation.coordinate || '').toUpperCase();
      setCoordinate(existingCoord);
      setShowCoordinateGrid(Boolean(existingCoord));

      const coordMatch = existingCoord.match(/^([A-E])(\d+)$/);
      if (coordMatch) {
        const rowIdx = ROW_LETTERS.indexOf(coordMatch[1] as (typeof ROW_LETTERS)[number]);
        const colNum = parseInt(coordMatch[2], 10);
        if (rowIdx >= 0 && colNum > 0) {
          setRowCapacities((prev) => {
            const next = [...prev];
            while (next.length <= rowIdx) next.push(3);
            if (next[rowIdx] < colNum) next[rowIdx] = Math.min(6, colNum);
            return next;
          });
        }
      }
    } else {
      const sticky = readStickyContext();
      setKeepBatchContext(sticky.keep);
      setArea(sticky.keep ? sticky.area : '');
      setAsset(sticky.keep ? sticky.asset : '');
      setSection(sticky.keep ? sticky.section : '');
      setLevel(sticky.keep ? sticky.level : '');
      setPosPrefix(positionPrefixes[0] || 'P');
      setPosNumber('');
      setContainerMod('none');
      setCoordinate('');
      setShowCoordinateGrid(false);
      setRowCapacities([3, 3, 3]);
    }
  }, [isOpen, existingLocation, supply.catalogNo, positionPrefixes]);

  const availableAssets = useMemo(() => {
    if (!area.trim()) return [];
    const list = assets
      .filter((a) => a.area.toLowerCase() === area.toLowerCase() && a.active)
      .map((a) => a.asset);
    if (
      existingLocation?.asset &&
      existingLocation.area.toLowerCase() === area.toLowerCase() &&
      !list.some((n) => n.toLowerCase() === existingLocation.asset.toLowerCase())
    ) {
      list.unshift(existingLocation.asset);
    }
    return list;
  }, [area, assets, existingLocation]);

  const availableAreas = useMemo(() => {
    const list = [...areas];
    if (
      existingLocation?.area &&
      !list.some((a) => a.toLowerCase() === existingLocation.area.toLowerCase())
    ) {
      list.unshift(existingLocation.area);
    }
    return list;
  }, [areas, existingLocation]);

  const formattedPosition = useMemo(
    () => buildPositionString(posPrefix, posNumber, containerMod),
    [posPrefix, posNumber, containerMod]
  );

  if (!isOpen) return null;

  const previewLoc: Partial<SupplyLocation> = {
    area: area || undefined,
    asset: asset || undefined,
    section: section || undefined,
    level: level || undefined,
    position: formattedPosition,
    coordinate: coordinate || undefined,
  };

  const previewTokens = getDynamicBreadcrumbTokens(previewLoc);
  const formattedPreview = formatDynamicAddress(previewLoc);

  const adjustRowCols = (rowIdx: number, delta: number) => {
    setRowCapacities((prev) =>
      prev.map((count, idx) =>
        idx === rowIdx ? Math.min(6, Math.max(1, count + delta)) : count
      )
    );
  };

  const addGridRow = () => {
    setRowCapacities((prev) => (prev.length < 5 ? [...prev, prev[prev.length - 1] || 3] : prev));
  };

  const removeGridRow = () => {
    setRowCapacities((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!area.trim() || !asset.trim()) return;

    try {
      if (keepBatchContext) {
        sessionStorage.setItem(
          STICKY_CONTEXT_KEY,
          JSON.stringify({
            keep: true,
            area: area.trim(),
            asset: asset.trim(),
            section: section.trim(),
            level: level.trim(),
          })
        );
      } else {
        sessionStorage.removeItem(STICKY_CONTEXT_KEY);
      }
    } catch {
      // ignore
    }

    if (supply.hasNoLocation) {
      updateSupply(supply.catalogNo, { hasNoLocation: false });
    }

    const payload: Partial<SupplyLocation> = {
      area: area.trim(),
      asset: asset.trim(),
      section: section.trim() || undefined,
      level: level.trim() || undefined,
      storageType: undefined,
      storageNumber: undefined,
      position: formattedPosition,
      coordinate: coordinate.trim() || undefined,
    };

    if (existingLocation) {
      modifyLocation(existingLocation.id, payload);
      onSaved({
        ...existingLocation,
        ...payload,
      });
    } else {
      const saved = addLocation({
        catalogNo: supply.catalogNo,
        area: area.trim(),
        asset: asset.trim(),
        section: payload.section,
        level: payload.level,
        position: payload.position,
        coordinate: payload.coordinate,
        active: true,
      });
      onSaved(saved);
    }
    onClose();
  };

  const isFormReady = Boolean(area.trim() && asset.trim());

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-gray-100 overflow-hidden my-6 animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div className="bg-[#0078D4] text-white p-5 flex items-center justify-between">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider bg-white/20 px-2 py-0.5 rounded-full">
              {existingLocation ? 'Modify Location Mapping' : 'Assign Clinical Storage Location'}
            </span>
            <h2 className="text-base font-bold truncate mt-1">{supply.description}</h2>
            <p className="text-xs text-blue-100 font-mono mt-0.5">
              REF / Catalog: {supply.catalogNo}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full text-white/80 hover:text-white hover:bg-white/20 transition shrink-0 ml-2"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Live Dynamic Address Preview */}
        <div className="p-4 bg-blue-50/80 border-b border-blue-100">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#0078D4] uppercase tracking-wide">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Dynamic Storage Address (Live Preview)</span>
          </div>
          <div className="mt-2 p-3 bg-white rounded-xl border border-blue-200/80 shadow-inner">
            <div className="text-xs sm:text-sm font-bold text-gray-900 flex items-center gap-1.5 flex-wrap">
              <MapPin className="w-4 h-4 text-[#0078D4] shrink-0" />
              <span className={!area ? 'text-gray-400 italic font-medium' : ''}>
                {area ? formattedPreview : 'Select a Clinical Zone below to begin...'}
              </span>
            </div>
            {previewTokens.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap mt-2 pt-2 border-t border-gray-100 text-[10px]">
                {previewTokens.map((t, idx) => (
                  <span
                    key={idx}
                    className="px-2 py-0.5 rounded-md bg-blue-100 text-[#0078D4] font-semibold"
                  >
                    {t.label}: {t.value}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Form Body (Exact Display Order: Zone -> Unit -> Sub-Zone -> Level -> Position -> Grid) */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[65vh] overflow-y-auto">
          {/* Step 1: Area */}
          <div>
            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
              1. Area (Clinical Zone) *
            </label>
            <select
              value={area}
              onChange={(e) => {
                setArea(e.target.value);
                setAsset('');
              }}
              required
              className={`w-full px-3 py-2.5 border rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4] ${
                !area
                  ? 'bg-amber-50/70 border-amber-300 text-gray-600'
                  : 'bg-gray-50 border-gray-200 text-gray-900'
              }`}
            >
              <option value="">-- Select Clinical Zone First --</option>
              {availableAreas.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>

          {/* Step 2: Storage Unit */}
          <div>
            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1 flex items-center justify-between">
              <span>2. Storage Unit (Asset) *</span>
              {!area && (
                <span className="text-[10px] font-semibold text-amber-700 flex items-center gap-1 normal-case">
                  <Lock className="w-3 h-3" /> Unlocked after selecting Area
                </span>
              )}
            </label>
            <select
              value={asset}
              disabled={!area}
              onChange={(e) => setAsset(e.target.value)}
              required
              className="w-full px-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium text-gray-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <option value="">
                {!area
                  ? 'Select an Area above first...'
                  : availableAssets.length === 0
                  ? 'No storage units registered in this zone'
                  : `-- Select Storage Unit in ${area} --`}
              </option>
              {availableAssets.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          {/* Step 3: Sub-Zone / Door (Promoted to exact display position so it's never missed) */}
          <div className="p-3.5 bg-gray-50/90 rounded-2xl border border-gray-200/80 space-y-2">
            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider">
              3. Sub-Zone / Side (Optional)
            </label>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                disabled={!isFormReady}
                onClick={() => setSection('')}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition disabled:opacity-40 ${
                  section === ''
                    ? 'bg-slate-800 text-white border-slate-800'
                    : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-100'
                }`}
              >
                None
              </button>
              {sections.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  disabled={!isFormReady}
                  onClick={() => setSection(section === sec ? '' : sec)}
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition disabled:opacity-40 ${
                    section === sec
                      ? 'bg-[#0078D4] text-white border-[#0078D4] shadow-2xs'
                      : 'bg-white text-gray-700 border-gray-200 hover:bg-blue-50'
                  }`}
                >
                  {sec}
                </button>
              ))}
            </div>
          </div>

          {/* Step 4: Vertical Level (Bottom-to-Top, 1-Tap Pills, No Fixture Tags) */}
          <div className="p-3.5 bg-gray-50/90 rounded-2xl border border-gray-200/80 space-y-2">
            <label className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#0078D4]" />
              <span>4. Level (Bottom-to-Top) — Optional</span>
            </label>
            <div className="grid grid-cols-5 sm:grid-cols-9 gap-1.5">
              <button
                type="button"
                disabled={!isFormReady}
                onClick={() => setLevel('')}
                className={`py-2 rounded-xl text-xs font-bold border transition disabled:opacity-40 ${
                  level === ''
                    ? 'bg-slate-800 text-white border-slate-800'
                    : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-100'
                }`}
              >
                Skip
              </button>
              {LEVEL_OPTIONS.map((num) => (
                <button
                  key={num}
                  type="button"
                  disabled={!isFormReady}
                  onClick={() => setLevel(level === num ? '' : num)}
                  className={`py-2 rounded-xl text-xs font-extrabold border transition disabled:opacity-40 ${
                    level === num
                      ? 'bg-[#0078D4] text-white border-[#0078D4] shadow-2xs'
                      : 'bg-white text-gray-800 border-gray-200 hover:bg-blue-50'
                  }`}
                >
                  L{num}
                </button>
              ))}
            </div>
          </div>

          {/* Step 5: Zero-Typing Position Picker (Customizable Prefix Pills + 1–12 Number Grid + Container Mod) */}
          <div className="p-3.5 bg-gray-50/90 rounded-2xl border border-gray-200/80 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-1.5">
              <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                5. Position (Left-to-Right) — Optional
              </label>
              <div className="flex items-center gap-1 flex-wrap">
                {positionPrefixes.map((prefix) => (
                  <button
                    key={prefix}
                    type="button"
                    disabled={!isFormReady}
                    onClick={() => setPosPrefix(prefix)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold border transition disabled:opacity-40 ${
                      posPrefix === prefix
                        ? 'bg-[#0078D4] text-white border-[#0078D4]'
                        : 'bg-white text-gray-700 border-gray-200 hover:bg-blue-50'
                    }`}
                  >
                    {prefix}
                  </button>
                ))}
              </div>
            </div>

            {/* 1-Tap Number Grid (No Keyboard Needed) */}
            <div className="grid grid-cols-6 gap-1.5">
              {POSITION_NUMBERS.map((num) => {
                const selected = posNumber === num;
                return (
                  <button
                    key={num}
                    type="button"
                    disabled={!isFormReady}
                    onClick={() => setPosNumber(selected ? '' : num)}
                    className={`py-2 rounded-xl text-xs font-extrabold border transition disabled:opacity-40 ${
                      selected
                        ? 'bg-[#0078D4] text-white border-[#0078D4] shadow-2xs'
                        : 'bg-white text-gray-800 border-gray-200 hover:bg-blue-50'
                    }`}
                  >
                    {posPrefix.length <= 2 ? `${posPrefix}${num}` : num}
                  </button>
                );
              })}
            </div>

            {/* Container Modifiers + Optional Custom / Range Input */}
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={!isFormReady}
                onClick={() => setContainerMod((prev) => (prev === 'bin' ? 'none' : 'bin'))}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-40 ${
                  containerMod === 'bin'
                    ? 'bg-[#0078D4] text-white border-[#0078D4]'
                    : 'bg-white text-gray-700 border-gray-200 hover:bg-blue-50'
                }`}
              >
                <Box className="w-3.5 h-3.5" />
                <span>In Bin</span>
              </button>

              <button
                type="button"
                disabled={!isFormReady}
                onClick={() => setContainerMod((prev) => (prev === 'hook' ? 'none' : 'hook'))}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-40 ${
                  containerMod === 'hook'
                    ? 'bg-[#0078D4] text-white border-[#0078D4]'
                    : 'bg-white text-gray-700 border-gray-200 hover:bg-blue-50'
                }`}
              >
                <Anchor className="w-3.5 h-3.5" />
                <span>On Hook</span>
              </button>

              <input
                type="text"
                value={posNumber}
                disabled={!isFormReady}
                onChange={(e) => setPosNumber(e.target.value)}
                placeholder="Custom # (e.g. 14 or 6-7)"
                className="flex-1 min-w-[120px] px-2.5 py-1.5 bg-white border border-gray-200 rounded-xl text-xs font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0078D4] disabled:opacity-50"
              />
            </div>
          </div>

          {/* Step 6: Flexible Coordinate Grid */}
          <div>
            <button
              type="button"
              disabled={!isFormReady}
              onClick={() => setShowCoordinateGrid(!showCoordinateGrid)}
              className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-gray-50 hover:bg-gray-100 border border-gray-200 text-xs font-bold text-gray-700 transition disabled:opacity-50"
            >
              <span className="flex items-center gap-1.5">
                <Grid className="w-3.5 h-3.5 text-[#0078D4]" />
                <span>
                  6. Coordinate Grid{' '}
                  {coordinate ? `(Selected: ${coordinate})` : '(Optional)'}
                </span>
              </span>
              {showCoordinateGrid ? (
                <ChevronUp className="w-4 h-4 text-gray-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-gray-400" />
              )}
            </button>

            {showCoordinateGrid && (
              <div className="mt-2 p-3 bg-white rounded-xl border border-gray-200 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1 flex-wrap">
                    {GRID_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setRowCapacities([...preset.rows])}
                        className="px-2 py-1 rounded-lg bg-gray-100 hover:bg-blue-50 text-gray-700 hover:text-[#0078D4] text-[10px] font-bold transition"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  {coordinate && (
                    <button
                      type="button"
                      onClick={() => setCoordinate('')}
                      className="text-[11px] font-semibold text-red-600 hover:underline"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  {rowCapacities.map((colCount, rowIdx) => {
                    const rowLetter = ROW_LETTERS[rowIdx];
                    const rowLabel =
                      rowIdx === 0
                        ? 'Front'
                        : rowIdx === rowCapacities.length - 1
                        ? 'Back'
                        : ROW_LABELS[rowIdx];

                    return (
                      <div key={rowLetter} className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-gray-500">
                          <span className="font-bold">
                            Row {rowLetter} ({rowLabel}) — {colCount} across
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={colCount <= 1}
                              onClick={() => adjustRowCols(rowIdx, -1)}
                              className="p-0.5 rounded bg-gray-100 hover:bg-gray-200 disabled:opacity-30"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={colCount >= 6}
                              onClick={() => adjustRowCols(rowIdx, 1)}
                              className="p-0.5 rounded bg-gray-100 hover:bg-gray-200 disabled:opacity-30"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        <div
                          className="grid gap-1.5"
                          style={{
                            gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))`,
                          }}
                        >
                          {Array.from({ length: colCount }, (_, colIdx) => {
                            const cellId = `${rowLetter}${colIdx + 1}`;
                            const isSelected = coordinate.toUpperCase() === cellId;
                            return (
                              <button
                                key={cellId}
                                type="button"
                                onClick={() => setCoordinate(isSelected ? '' : cellId)}
                                className={`py-2 px-1 text-center rounded-xl text-xs font-extrabold transition ${
                                  isSelected
                                    ? 'bg-[#0078D4] text-white shadow-md ring-2 ring-[#0078D4] ring-offset-1'
                                    : 'bg-gray-50 hover:bg-blue-50 text-gray-700 border border-gray-200/70'
                                }`}
                              >
                                {cellId}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-gray-100 text-[11px]">
                  <span className="text-gray-500">Depth rows: {rowCapacities.length}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={rowCapacities.length <= 1}
                      onClick={removeGridRow}
                      className="px-2 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 disabled:opacity-35 text-gray-700 font-bold"
                    >
                      - Row
                    </button>
                    <button
                      type="button"
                      disabled={rowCapacities.length >= 5}
                      onClick={addGridRow}
                      className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 disabled:opacity-35 text-[#0078D4] font-bold"
                    >
                      + Row
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Expanded Sticky Batch Mode: Area + Unit + Sub-Zone + Level */}
          {!existingLocation && (
            <label className="flex items-center gap-2 pt-1 text-xs text-gray-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={keepBatchContext}
                onChange={(e) => setKeepBatchContext(e.target.checked)}
                className="rounded border-gray-300 text-[#0078D4] focus:ring-[#0078D4]"
              />
              <span>
                Keep <strong>Area, Unit, Sub-Zone &amp; Level</strong> selected for the next item
              </span>
            </label>
          )}

          <div className="pt-4 border-t border-gray-100 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-gray-200 text-gray-700 text-xs font-bold hover:bg-gray-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!isFormReady}
              className="px-6 py-2.5 rounded-xl bg-[#0078D4] hover:bg-[#106EBE] disabled:opacity-45 text-white text-xs font-bold shadow-md transition flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              <span>{existingLocation ? 'Update Location' : 'Save Location Mapping'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};