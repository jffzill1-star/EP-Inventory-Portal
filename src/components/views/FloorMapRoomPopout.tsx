import React, { useState, useRef, useMemo } from 'react';
import {
  X,
  Undo2,
  Redo2,
  Plus,
  Trash2,
  LayoutGrid,
  Boxes,
  ArrowRight,
  Camera,
  Lock,
} from 'lucide-react';
import type {
  FloorMapDoor,
  FloorMapFixture,
  FloorMapFixtureKind,
} from '../../context/InventoryContext';
import type { Supply } from '../../types/inventory';
import {
  EditableZoneCoord,
  ZoneShapeType,
  buildUShapePath,
  buildLShapePath,
  detectDoorZones,
  snap2,
} from '../../utils/floorMapBlueprint';
import { FloorMapDoorSvg, FloorMapFixtureSvg } from './FloorMapSvgElements';
import { BufferedNumberInput } from '../common/BufferedNumberInput';

const MIN_FIXTURE_DIM = 4;

interface RoomPopoutItem {
  supply: Supply;
  address: string;
  fixtureId?: string;
}

interface FloorMapRoomPopoutProps {
  areaName: string;
  coord: EditableZoneCoord;
  zoneCoords: Record<string, EditableZoneCoord>;
  doors: FloorMapDoor[];
  mode: 'edit' | 'view';
  availableAssets: string[];
  skuCountByFixtureKey: Map<string, number>;
  roomSupplies: RoomPopoutItem[];
  routeDots: { key: string; x: number; y: number; reachable: boolean; label: string }[];
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onBeginFixtureGesture: () => void;
  onCommitFixtureGesture: () => void;
  onAddFixture: (kind: FloorMapFixtureKind) => string | null;
  onUpdateFixture: (
    fixtureId: string,
    updates: Partial<FloorMapFixture>,
    recordUndo?: boolean
  ) => void;
  onDeleteFixture: (fixtureId: string) => void;
  onOpenProduct: (catalogNo: string) => void;
  onAddToPickList: (catalogNo: string) => void;
  onClose: () => void;
}

const FIXTURE_TYPES: { id: FloorMapFixtureKind; label: string }[] = [
  { id: 'cart', label: 'Cart' },
  { id: 'rack', label: 'Rack' },
  { id: 'aisle', label: 'Aisle' },
  { id: 'cabinet', label: 'Cabinet' },
];

export const FloorMapRoomPopout: React.FC<FloorMapRoomPopoutProps> = ({
  areaName,
  coord,
  zoneCoords,
  doors,
  mode,
  availableAssets,
  skuCountByFixtureKey,
  roomSupplies,
  routeDots,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onBeginFixtureGesture,
  onCommitFixtureGesture,
  onAddFixture,
  onUpdateFixture,
  onDeleteFixture,
  onOpenProduct,
  onAddToPickList,
  onClose,
}) => {
  const isEdit = mode === 'edit';
  const [selectedFixtureId, setSelectedFixtureId] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const dragRef = useRef<
    | {
        kind: 'move';
        pointerId: number;
        fixtureId: string;
        startClientX: number;
        startClientY: number;
        grabOffsetX: number;
        grabOffsetY: number;
        moved: boolean;
      }
    | {
        kind: 'resize';
        pointerId: number;
        fixtureId: string;
        startFixture: FloorMapFixture;
        moved: boolean;
      }
    | null
  >(null);

  const fixtures = coord.fixtures || [];
  const activeFixture = fixtures.find((f) => f.id === selectedFixtureId) || null;
  const shapeType: ZoneShapeType = coord.shape || 'rect';

  // Perimeter doors that touch/connect to this room (rendered locked for spatial orientation)
  const roomDoors = useMemo(() => {
    return doors.filter((door) => {
      const { zoneA, zoneB } = detectDoorZones(door, zoneCoords);
      return zoneA === areaName || zoneB === areaName;
    });
  }, [doors, zoneCoords, areaName]);

  // ViewBox centered tightly on this room with clean margin so perimeter doors are visible
  const pad = Math.max(18, Math.round(Math.min(coord.w, coord.h) * 0.14));
  const vbX = coord.x - pad;
  const vbY = coord.y - pad;
  const vbW = coord.w + pad * 2;
  const vbH = coord.h + pad * 2;

  // Keep resize grips proportionate to the room's SVG coordinate size
  const gripScale = Math.max(0.55, Math.min(1.4, Math.max(vbW, vbH) / 260));

  const clientToSvgPoint = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: coord.x, y: coord.y };
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const svgPt = pt.matrixTransform(ctm.inverse());
      return { x: svgPt.x, y: svgPt.y };
    }
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return { x: coord.x, y: coord.y };
    return {
      x: vbX + ((clientX - rect.left) / rect.width) * vbW,
      y: vbY + ((clientY - rect.top) / rect.height) * vbH,
    };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const targetEl = e.target as Element | null;
    const resizeEl = targetEl?.closest('[data-fixture-resize]') as Element | null;
    const fixtureEl = targetEl?.closest('[data-fixture-id]') as Element | null;

    if (!isEdit) {
      if (fixtureEl) {
        const fid = fixtureEl.getAttribute('data-fixture-id');
        setSelectedFixtureId((prev) => (prev === fid ? null : fid));
      } else {
        setSelectedFixtureId(null);
      }
      return;
    }

    const svg = svgRef.current;
    if (svg) {
      try {
        svg.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
    }

    if (resizeEl) {
      const fid = resizeEl.getAttribute('data-fixture-resize');
      const fixObj = fid ? fixtures.find((f) => f.id === fid) : null;
      if (fid && fixObj) {
        setSelectedFixtureId(fid);
        onBeginFixtureGesture();
        dragRef.current = {
          kind: 'resize',
          pointerId: e.pointerId,
          fixtureId: fid,
          startFixture: { ...fixObj },
          moved: false,
        };
        return;
      }
    }

    if (fixtureEl) {
      const fid = fixtureEl.getAttribute('data-fixture-id');
      const fixObj = fid ? fixtures.find((f) => f.id === fid) : null;
      if (fid && fixObj) {
        setSelectedFixtureId(fid);
        onBeginFixtureGesture();
        const pt = clientToSvgPoint(e.clientX, e.clientY);
        dragRef.current = {
          kind: 'move',
          pointerId: e.pointerId,
          fixtureId: fid,
          startClientX: e.clientX,
          startClientY: e.clientY,
          grabOffsetX: pt.x - (coord.x + fixObj.offsetX),
          grabOffsetY: pt.y - (coord.y + fixObj.offsetY),
          moved: false,
        };
        return;
      }
    }

    // Tapping empty room area deselects fixture without ever touching the locked room/doors/label
    setSelectedFixtureId(null);
    dragRef.current = null;
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isEdit || !dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
    const active = dragRef.current;

    if (active.kind === 'move') {
      if (!active.moved) {
        if (Math.hypot(e.clientX - active.startClientX, e.clientY - active.startClientY) < 3) {
          return;
        }
        active.moved = true;
        onCommitFixtureGesture();
      }
      const fixObj = fixtures.find((f) => f.id === active.fixtureId);
      if (!fixObj) return;
      const pt = clientToSvgPoint(e.clientX, e.clientY);
      const nextOffsetX = Math.max(
        2,
        Math.min(Math.max(2, coord.w - fixObj.w - 2), snap2(pt.x - active.grabOffsetX - coord.x))
      );
      const nextOffsetY = Math.max(
        2,
        Math.min(Math.max(2, coord.h - fixObj.h - 2), snap2(pt.y - active.grabOffsetY - coord.y))
      );
      onUpdateFixture(active.fixtureId, { offsetX: nextOffsetX, offsetY: nextOffsetY }, false);
      return;
    }

    if (active.kind === 'resize') {
      if (!active.moved) {
        active.moved = true;
        onCommitFixtureGesture();
      }
      const pt = clientToSvgPoint(e.clientX, e.clientY);
      const start = active.startFixture;
      const rawW = pt.x - (coord.x + start.offsetX);
      const rawH = pt.y - (coord.y + start.offsetY);
      const snappedW = rawW < 16 ? Math.round(rawW) : snap2(rawW);
      const snappedH = rawH < 16 ? Math.round(rawH) : snap2(rawH);
      const nextW = Math.max(
        MIN_FIXTURE_DIM,
        Math.min(Math.max(MIN_FIXTURE_DIM, coord.w - start.offsetX - 2), snappedW)
      );
      const nextH = Math.max(
        MIN_FIXTURE_DIM,
        Math.min(Math.max(MIN_FIXTURE_DIM, coord.h - start.offsetY - 2), snappedH)
      );
      onUpdateFixture(active.fixtureId, { w: nextW, h: nextH }, false);
    }
  };

  const handleSvgPointerUpOrCancel = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (svg && svg.hasPointerCapture(e.pointerId)) {
      try {
        svg.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
    }
    dragRef.current = null;
  };

  const filteredRoomSupplies = useMemo(() => {
    if (!selectedFixtureId) return roomSupplies;
    return roomSupplies.filter((item) => item.fixtureId === selectedFixtureId);
  }, [roomSupplies, selectedFixtureId]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex flex-col p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${areaName} Room Pop-Out`}
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-gray-200 flex flex-col flex-1 min-h-0 overflow-hidden max-w-5xl w-full mx-auto">
        {/* Pop-Out Header Bar */}
        <div className="px-4 py-3 border-b border-gray-200 bg-slate-50 flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <LayoutGrid className="w-4 h-4 text-[#0078D4] shrink-0" />
              <h2 className="text-sm sm:text-base font-extrabold text-gray-900 truncate">
                {coord.shortLabel || areaName}
              </h2>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                  isEdit
                    ? 'bg-indigo-100 text-indigo-800'
                    : 'bg-blue-100 text-[#0078D4]'
                }`}
              >
                {isEdit ? 'Interior Editor (Carts & Racks Only)' : 'Room Blueprint View'}
              </span>
              {coord.parentArea && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800">
                  Part of {coord.parentArea}
                </span>
              )}
            </div>
            <p className="text-[11px] text-gray-500 mt-0.5 flex items-center gap-1">
              {isEdit ? (
                <>
                  <Lock className="w-3 h-3 text-gray-400 shrink-0" />
                  <span>
                    Room walls, doors &amp; labels are locked — drag carts/racks or resize from
                    bottom-right corner
                  </span>
                </>
              ) : (
                <span>
                  Tap any cart, rack, or aisle to inspect its stock and add items to your pull route
                </span>
              )}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isEdit && (
              <div className="inline-flex items-center rounded-xl border border-gray-200 bg-white overflow-hidden mr-1">
                <button
                  type="button"
                  onClick={onUndo}
                  disabled={!canUndo}
                  title="Undo (Ctrl+Z)"
                  className="px-2.5 py-1.5 text-xs font-bold text-gray-700 hover:bg-blue-50 hover:text-[#0078D4] disabled:opacity-35 disabled:hover:bg-transparent flex items-center gap-1 border-r border-gray-200 transition"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Undo</span>
                </button>
                <button
                  type="button"
                  onClick={onRedo}
                  disabled={!canRedo}
                  title="Redo (Ctrl+Y)"
                  className="px-2.5 py-1.5 text-xs font-bold text-gray-700 hover:bg-blue-50 hover:text-[#0078D4] disabled:opacity-35 disabled:hover:bg-transparent flex items-center gap-1 transition"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Redo</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1 transition"
            >
              <X className="w-3.5 h-3.5" />
              <span>Done</span>
            </button>
          </div>
        </div>

        {/* Full-Screen Room Blueprint Canvas */}
        <div className="relative flex-1 min-h-[240px] bg-slate-50 overflow-hidden">
          <svg
            ref={svgRef}
            viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
            preserveAspectRatio="xMidYMid meet"
            onPointerDown={handleSvgPointerDown}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUpOrCancel}
            onPointerCancel={handleSvgPointerUpOrCancel}
            className="w-full h-full block select-none touch-none"
          >
            <defs>
              <pattern id="popoutGrid" width="12" height="12" patternUnits="userSpaceOnUse">
                <path
                  d="M 12 0 L 0 0 0 12"
                  fill="none"
                  stroke="#E2E8F0"
                  strokeWidth="0.45"
                />
              </pattern>
            </defs>

            <rect x={vbX - 200} y={vbY - 200} width={vbW + 400} height={vbH + 400} fill="url(#popoutGrid)" />

            {/* LOCKED Room Shape */}
            <g className="pointer-events-none">
              {shapeType === 'u_shape' ? (
                <path
                  d={buildUShapePath(coord)}
                  fill={coord.color}
                  stroke="#334155"
                  strokeWidth={1.8}
                  strokeLinejoin="round"
                />
              ) : shapeType === 'l_shape' ? (
                <path
                  d={buildLShapePath(coord)}
                  fill={coord.color}
                  stroke="#334155"
                  strokeWidth={1.8}
                  strokeLinejoin="round"
                />
              ) : (
                <rect
                  x={coord.x}
                  y={coord.y}
                  width={coord.w}
                  height={coord.h}
                  rx={6}
                  fill={coord.color}
                  stroke="#334155"
                  strokeWidth={1.8}
                />
              )}

              {/* Faint locked room watermark for spatial orientation */}
              <text
                x={coord.x + coord.w / 2}
                y={coord.y + coord.h / 2}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={Math.max(9, Math.min(18, Math.min(coord.w, coord.h) * 0.16))}
                fontWeight={900}
                fill="#0F172A"
                opacity={0.12}
              >
                {coord.shortLabel || areaName}
              </text>
            </g>

            {/* LOCKED Perimeter Doors */}
            <g className="pointer-events-none">
              {roomDoors.map((door) => (
                <FloorMapDoorSvg
                  key={door.id}
                  door={door}
                  isSelected={false}
                  editMode={false}
                  invScale={gripScale}
                />
              ))}
            </g>

            {/* Interactive Interior Carts, Racks, Aisles & Cabinets */}
            {fixtures.map((fix) => (
              <FloorMapFixtureSvg
                key={fix.id}
                areaName={areaName}
                zoneX={coord.x}
                zoneY={coord.y}
                fixture={fix}
                skuCount={skuCountByFixtureKey.get(`${areaName}::${fix.id}`) || 0}
                isSelected={selectedFixtureId === fix.id}
                editMode={isEdit}
                opacity={1}
                invScale={gripScale}
              />
            ))}

            {/* Pull-Route Item Location Dots inside this room (View Mode) */}
            {!isEdit &&
              routeDots.map((dot) => (
                <g key={dot.key} className="pointer-events-none">
                  <circle
                    cx={dot.x}
                    cy={dot.y}
                    r={4.2 * gripScale}
                    fill={dot.reachable ? '#0284C7' : '#D97706'}
                    stroke="#FFFFFF"
                    strokeWidth={1.3 * gripScale}
                  />
                </g>
              ))}
          </svg>
        </div>

        {/* Bottom Interactive Controls / Stock Drawer */}
        {isEdit ? (
          <div className="p-3.5 border-t border-gray-200 bg-white space-y-2.5 shrink-0 text-xs">
            {/* Add Fixture Buttons */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-bold uppercase text-gray-500 mr-1">
                  Add Fixture:
                </span>
                {FIXTURE_TYPES.map((ft) => (
                  <button
                    key={ft.id}
                    type="button"
                    onClick={() => {
                      const createdId = onAddFixture(ft.id);
                      if (createdId) setSelectedFixtureId(createdId);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-[11px] font-bold flex items-center gap-1 transition"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{ft.label}</span>
                  </button>
                ))}
              </div>
              <span className="text-[11px] font-semibold text-gray-500">
                {fixtures.length} fixture{fixtures.length === 1 ? '' : 's'} in room
              </span>
            </div>

            {activeFixture ? (
              <div className="p-2.5 rounded-xl bg-slate-50 border border-indigo-200 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="inline-flex rounded-lg bg-gray-200/70 p-0.5 text-[11px] font-bold">
                    {FIXTURE_TYPES.map((ft) => (
                      <button
                        key={ft.id}
                        type="button"
                        onClick={() =>
                          onUpdateFixture(activeFixture.id, { kind: ft.id }, true)
                        }
                        className={`px-2 py-0.5 rounded-md transition ${
                          activeFixture.kind === ft.id
                            ? 'bg-white text-gray-900 shadow-2xs'
                            : 'text-gray-600'
                        }`}
                      >
                        {ft.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteFixture(activeFixture.id);
                      setSelectedFixtureId(null);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-[11px] font-bold flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Delete</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] font-bold uppercase text-gray-500 block">
                      Label
                    </span>
                    <input
                      type="text"
                      value={activeFixture.label}
                      onChange={(e) =>
                        onUpdateFixture(activeFixture.id, { label: e.target.value }, true)
                      }
                      className="w-full px-2 py-1 bg-white border border-gray-200 rounded-lg text-xs font-semibold"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-[10px] font-bold uppercase text-gray-500 block">
                      Link Inventory Unit
                    </span>
                    <select
                      value={activeFixture.assetName || ''}
                      onChange={(e) => {
                        const val = e.target.value || undefined;
                        onUpdateFixture(
                          activeFixture.id,
                          {
                            assetName: val,
                            ...(val &&
                            activeFixture.label.match(/^(Cart|Rack|Aisle|Cabinet)\s+\d+$/)
                              ? { label: val }
                              : {}),
                          },
                          true
                        );
                      }}
                      className="w-full px-2 py-1 bg-white border border-gray-200 rounded-lg text-xs font-semibold"
                    >
                      <option value="">Unlinked visual</option>
                      {availableAssets.map((unit) => (
                        <option key={unit} value={unit}>
                          {unit}
                        </option>
                      ))}
                    </select>
                  </label>

                  {(() => {
                    const maxFixtureW = Math.max(MIN_FIXTURE_DIM, Math.floor(coord.w - 4));
                    const maxFixtureH = Math.max(MIN_FIXTURE_DIM, Math.floor(coord.h - 4));
                    return (
                      <>
                        <label className="space-y-1">
                          <span className="text-[10px] font-bold uppercase text-gray-500 block">
                            Width ({MIN_FIXTURE_DIM}–{maxFixtureW})
                          </span>
                          <BufferedNumberInput
                            ariaLabel="Fixture width"
                            min={MIN_FIXTURE_DIM}
                            max={maxFixtureW}
                            value={activeFixture.w}
                            onCommit={(nextW) => {
                              const nextOffsetX = Math.max(
                                2,
                                Math.min(activeFixture.offsetX, coord.w - nextW - 2)
                              );
                              onUpdateFixture(
                                activeFixture.id,
                                { w: nextW, offsetX: nextOffsetX },
                                true
                              );
                            }}
                            className="w-full px-2 py-1 bg-white border border-gray-200 rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                          />
                        </label>

                        <label className="space-y-1">
                          <span className="text-[10px] font-bold uppercase text-gray-500 block">
                            Height ({MIN_FIXTURE_DIM}–{maxFixtureH})
                          </span>
                          <BufferedNumberInput
                            ariaLabel="Fixture height"
                            min={MIN_FIXTURE_DIM}
                            max={maxFixtureH}
                            value={activeFixture.h}
                            onCommit={(nextH) => {
                              const nextOffsetY = Math.max(
                                2,
                                Math.min(activeFixture.offsetY, coord.h - nextH - 2)
                              );
                              onUpdateFixture(
                                activeFixture.id,
                                { h: nextH, offsetY: nextOffsetY },
                                true
                              );
                            }}
                            className="w-full px-2 py-1 bg-white border border-gray-200 rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                          />
                        </label>
                      </>
                    );
                  })()}
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-gray-500">
                Tap any cart, rack, or aisle above to drag it inside the room, resize from its
                bottom-right corner grip, or link it to an inventory unit.
              </p>
            )}
          </div>
        ) : (
          <div className="p-3.5 border-t border-gray-200 bg-white space-y-2.5 shrink-0 max-h-[38vh] flex flex-col">
            <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <Boxes className="w-4 h-4 text-emerald-600 shrink-0" />
                <button
                  type="button"
                  onClick={() => setSelectedFixtureId(null)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                    !selectedFixtureId
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-gray-700 border-gray-200 hover:border-blue-300'
                  }`}
                >
                  All Room Stock ({roomSupplies.length})
                </button>
                {fixtures.map((fix) => {
                  const cnt = skuCountByFixtureKey.get(`${areaName}::${fix.id}`) || 0;
                  const active = selectedFixtureId === fix.id;
                  return (
                    <button
                      key={fix.id}
                      type="button"
                      onClick={() => setSelectedFixtureId(active ? null : fix.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                        active
                          ? 'bg-[#0078D4] text-white border-[#0078D4]'
                          : 'bg-blue-50/70 text-blue-900 border-blue-200 hover:bg-blue-100'
                      }`}
                    >
                      {fix.label} ({cnt})
                    </button>
                  );
                })}
              </div>

              {activeFixture && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700">
                  <Camera className="w-3 h-3" />
                  <span>Street-view photo ready for future update</span>
                </span>
              )}
            </div>

            {filteredRoomSupplies.length === 0 ? (
              <p className="text-xs text-gray-500 italic py-2">
                No active items mapped in {activeFixture ? activeFixture.label : areaName}.
              </p>
            ) : (
              <div className="divide-y divide-gray-100 overflow-y-auto flex-1 text-xs pr-1">
                {filteredRoomSupplies.map(({ supply, address }) => (
                  <div
                    key={supply.catalogNo}
                    className="py-2 flex items-center justify-between gap-2"
                  >
                    <div
                      onClick={() => {
                        onClose();
                        onOpenProduct(supply.catalogNo);
                      }}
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
                        onClick={() => onAddToPickList(supply.catalogNo)}
                        className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#0078D4] font-bold text-[11px] flex items-center gap-1"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Route</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenProduct(supply.catalogNo);
                        }}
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
    </div>
  );
};
