import React, { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import {
  X,
  Undo2,
  Redo2,
  Plus,
  Minus,
  Maximize2,
  Trash2,
  LayoutGrid,
  Boxes,
  ArrowRight,
  Camera,
  Lock,
  RotateCw,
  MapPin,
} from 'lucide-react';
import type {
  FloorMapDoor,
  FloorMapFixture,
  FloorMapFixtureKind,
  FloorMapRotationDeg,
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
const MIN_BLUEPRINT_ZOOM = 1;
const MAX_BLUEPRINT_ZOOM = 5.5;

interface RoomPopoutItem {
  locationId: string;
  supply: Supply;
  address: string;
  fixtureId?: string;
  otherAddresses?: string[];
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
  routeDots: {
    key: string;
    x: number;
    y: number;
    reachable: boolean;
    alternate?: boolean;
    label: string;
  }[];
  initialFixtureId?: string | null;
  highlightedCatalogNo?: string | null;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onBeginFixtureGesture: () => void;
  onCommitFixtureGesture: () => void;
  onAddFixture: (kind: FloorMapFixtureKind) => string | null;
  onAddLinkedAsset?: (assetName: string, kind: FloorMapFixtureKind) => string | null;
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

function inferFixtureKindFromName(name: string): FloorMapFixtureKind {
  const lower = name.trim().toLowerCase();
  if (lower.includes('cabinet') || lower.includes('drawer') || lower.includes('locker')) {
    return 'cabinet';
  }
  if (lower.includes('rack') || lower.includes('shelf') || lower.includes('tower')) {
    return 'rack';
  }
  if (lower.includes('aisle') || lower.includes('bay')) {
    return 'aisle';
  }
  return 'cart';
}

const FIXTURE_TYPES: { id: FloorMapFixtureKind; label: string }[] = [
  { id: 'cart', label: 'Cart' },
  { id: 'rack', label: 'Rack' },
  { id: 'aisle', label: 'Aisle' },
  { id: 'cabinet', label: 'Cabinet' },
];

interface BlueprintCamera {
  zoom: number;
  cx: number;
  cy: number;
}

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
  initialFixtureId = null,
  highlightedCatalogNo = null,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onBeginFixtureGesture,
  onCommitFixtureGesture,
  onAddFixture,
  onAddLinkedAsset,
  onUpdateFixture,
  onDeleteFixture,
  onOpenProduct,
  onAddToPickList,
  onClose,
}) => {
  const isEdit = mode === 'edit';
  const [selectedFixtureId, setSelectedFixtureId] = useState<string | null>(initialFixtureId);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // ViewBox centered tightly on this room with clean margin so perimeter doors are visible
  const pad = Math.max(18, Math.round(Math.min(coord.w, coord.h) * 0.14));
  const baseVbX = coord.x - pad;
  const baseVbY = coord.y - pad;
  const baseVbW = coord.w + pad * 2;
  const baseVbH = coord.h + pad * 2;
  const defaultCx = baseVbX + baseVbW / 2;
  const defaultCy = baseVbY + baseVbH / 2;

  // Interactive Zoom & Pan Camera for Room Blueprint (and optional button zoom in Edit Mode)
  const [cam, setCam] = useState<BlueprintCamera>({
    zoom: 1,
    cx: defaultCx,
    cy: defaultCy,
  });

  const clampCamera = useCallback(
    (next: BlueprintCamera): BlueprintCamera => {
      const z = Math.max(MIN_BLUEPRINT_ZOOM, Math.min(MAX_BLUEPRINT_ZOOM, next.zoom));
      if (z <= 1.01) {
        return { zoom: 1, cx: defaultCx, cy: defaultCy };
      }
      const curW = baseVbW / z;
      const curH = baseVbH / z;
      const minCx = baseVbX + curW / 2 - pad * 0.5;
      const maxCx = baseVbX + baseVbW - curW / 2 + pad * 0.5;
      const minCy = baseVbY + curH / 2 - pad * 0.5;
      const maxCy = baseVbY + baseVbH - curH / 2 + pad * 0.5;
      const cx = minCx <= maxCx ? Math.max(minCx, Math.min(maxCx, next.cx)) : defaultCx;
      const cy = minCy <= maxCy ? Math.max(minCy, Math.min(maxCy, next.cy)) : defaultCy;
      return { zoom: z, cx, cy };
    },
    [baseVbX, baseVbY, baseVbW, baseVbH, defaultCx, defaultCy, pad]
  );

  const resetBlueprintZoom = useCallback(() => {
    setCam({ zoom: 1, cx: defaultCx, cy: defaultCy });
  }, [defaultCx, defaultCy]);

  const zoomToFixture = useCallback(
    (fixture: FloorMapFixture) => {
      const targetCx = coord.x + fixture.offsetX + fixture.w / 2;
      const targetCy = coord.y + fixture.offsetY + fixture.h / 2;
      // Zoom enough so small carts inside huge rooms (like Outer Core) become large & crisp
      const fitW = baseVbW / Math.max(fixture.w * 4.2, 48);
      const fitH = baseVbH / Math.max(fixture.h * 4.2, 48);
      const targetZoom = Math.max(2.0, Math.min(4.2, Math.min(fitW, fitH)));
      setCam(clampCamera({ zoom: targetZoom, cx: targetCx, cy: targetCy }));
    },
    [coord.x, coord.y, baseVbW, baseVbH, clampCamera]
  );

  // If opened with a pre-targeted fixture (e.g. from Product Detail "Locate on Map"), focus it immediately
  useEffect(() => {
    if (!initialFixtureId) return;
    const fix = (coord.fixtures || []).find((f) => f.id === initialFixtureId);
    if (fix) {
      setSelectedFixtureId(fix.id);
      zoomToFixture(fix);
    }
  }, [initialFixtureId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleZoomStep = (factor: number) => {
    setCam((prev) => clampCamera({ ...prev, zoom: prev.zoom * factor }));
  };

  // Pointer tracking for View Mode pan & 2-finger pinch zoom
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    dist: number;
    zoom: number;
    cx: number;
    cy: number;
    midX: number;
    midY: number;
  } | null>(null);
  const panRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startCx: number;
    startCy: number;
    moved: boolean;
    clickedFixtureId: string | null;
  } | null>(null);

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

  // Dynamic ViewBox from camera
  const vbW = baseVbW / cam.zoom;
  const vbH = baseVbH / cam.zoom;
  const vbX = cam.cx - vbW / 2;
  const vbY = cam.cy - vbH / 2;

  // Keep resize grips & zoomed labels proportionate to the visible room area
  const gripScale = Math.max(0.4, Math.min(1.4, Math.max(baseVbW, baseVbH) / 260)) / Math.sqrt(cam.zoom);
  const labelInvScale = Math.max(0.28, Math.min(1.2, 1 / cam.zoom));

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

  const handleSvgWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    if (isEdit) return;
    e.preventDefault();
    const zoomFactor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    const svgPt = clientToSvgPoint(e.clientX, e.clientY);
    setCam((prev) => {
      const nextZoom = Math.max(
        MIN_BLUEPRINT_ZOOM,
        Math.min(MAX_BLUEPRINT_ZOOM, prev.zoom * zoomFactor)
      );
      if (Math.abs(nextZoom - prev.zoom) < 0.001) return prev;
      const ratio = prev.zoom / nextZoom;
      const nextCx = svgPt.x + (prev.cx - svgPt.x) * ratio;
      const nextCy = svgPt.y + (prev.cy - svgPt.y) * ratio;
      return clampCamera({ zoom: nextZoom, cx: nextCx, cy: nextCy });
    });
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const targetEl = e.target as Element | null;
    const resizeEl = targetEl?.closest('[data-fixture-resize]') as Element | null;
    const fixtureEl = targetEl?.closest('[data-fixture-id]') as Element | null;
    const svg = svgRef.current;

    if (!isEdit) {
      if (svg) {
        try {
          svg.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      }
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointersRef.current.size === 2) {
        const pts = Array.from(activePointersRef.current.values());
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        pinchStartRef.current = {
          dist,
          zoom: cam.zoom,
          cx: cam.cx,
          cy: cam.cy,
          midX: (pts[0].x + pts[1].x) / 2,
          midY: (pts[0].y + pts[1].y) / 2,
        };
        panRef.current = null;
        return;
      }

      const clickedFixtureId = fixtureEl?.getAttribute('data-fixture-id') || null;
      panRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startCx: cam.cx,
        startCy: cam.cy,
        moved: false,
        clickedFixtureId,
      };
      return;
    }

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
    if (!isEdit) {
      if (activePointersRef.current.has(e.pointerId)) {
        activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      // 2-finger pinch-to-zoom & pan
      if (activePointersRef.current.size === 2 && pinchStartRef.current) {
        const pts = Array.from(activePointersRef.current.values());
        const curDist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const curMidX = (pts[0].x + pts[1].x) / 2;
        const curMidY = (pts[0].y + pts[1].y) / 2;
        const rect = svgRef.current?.getBoundingClientRect();
        const scaleRatio = curDist / pinchStartRef.current.dist;
        const nextZoom = Math.max(
          MIN_BLUEPRINT_ZOOM,
          Math.min(MAX_BLUEPRINT_ZOOM, pinchStartRef.current.zoom * scaleRatio)
        );
        let dxSvg = 0;
        let dySvg = 0;
        if (rect && rect.width > 0 && rect.height > 0) {
          const curW = baseVbW / nextZoom;
          const curH = baseVbH / nextZoom;
          dxSvg = ((curMidX - pinchStartRef.current.midX) / rect.width) * curW;
          dySvg = ((curMidY - pinchStartRef.current.midY) / rect.height) * curH;
        }
        setCam(
          clampCamera({
            zoom: nextZoom,
            cx: pinchStartRef.current.cx - dxSvg,
            cy: pinchStartRef.current.cy - dySvg,
          })
        );
        return;
      }

      // 1-finger / mouse pan when zoomed in
      if (panRef.current && panRef.current.pointerId === e.pointerId) {
        const dx = e.clientX - panRef.current.startClientX;
        const dy = e.clientY - panRef.current.startClientY;
        if (!panRef.current.moved && Math.hypot(dx, dy) >= 5) {
          panRef.current.moved = true;
        }
        if (panRef.current.moved && cam.zoom > 1.01) {
          const rect = svgRef.current?.getBoundingClientRect();
          if (rect && rect.width > 0 && rect.height > 0) {
            const svgScale = Math.max(vbW / rect.width, vbH / rect.height);
            setCam(
              clampCamera({
                zoom: cam.zoom,
                cx: panRef.current.startCx - dx * svgScale,
                cy: panRef.current.startCy - dy * svgScale,
              })
            );
          }
        }
      }
      return;
    }

    if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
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

    if (!isEdit) {
      activePointersRef.current.delete(e.pointerId);
      if (activePointersRef.current.size < 2) {
        pinchStartRef.current = null;
      }
      if (panRef.current && panRef.current.pointerId === e.pointerId) {
        if (!panRef.current.moved) {
          const fid = panRef.current.clickedFixtureId;
          if (fid) {
            setSelectedFixtureId((prev) => (prev === fid ? null : fid));
          } else {
            setSelectedFixtureId(null);
          }
        }
        panRef.current = null;
      }
      return;
    }

    dragRef.current = null;
  };

  const rotateFixtureTo = (fixture: FloorMapFixture, targetRot: FloorMapRotationDeg) => {
    const prevRot = (((fixture.rotation || 0) % 360) + 360) % 360;
    const nextRot = (((targetRot % 360) + 360) % 360) as FloorMapRotationDeg;
    const swapDims = (prevRot % 180) !== (nextRot % 180);

    const maxW = Math.max(MIN_FIXTURE_DIM, Math.floor(coord.w - 4));
    const maxH = Math.max(MIN_FIXTURE_DIM, Math.floor(coord.h - 4));

    const nextW = Math.max(MIN_FIXTURE_DIM, Math.min(maxW, swapDims ? fixture.h : fixture.w));
    const nextH = Math.max(MIN_FIXTURE_DIM, Math.min(maxH, swapDims ? fixture.w : fixture.h));

    const centerX = fixture.offsetX + fixture.w / 2;
    const centerY = fixture.offsetY + fixture.h / 2;
    const rawOffsetX = Math.round(centerX - nextW / 2);
    const rawOffsetY = Math.round(centerY - nextH / 2);

    const nextOffsetX = Math.max(2, Math.min(Math.max(2, coord.w - nextW - 2), rawOffsetX));
    const nextOffsetY = Math.max(2, Math.min(Math.max(2, coord.h - nextH - 2), rawOffsetY));

    onUpdateFixture(
      fixture.id,
      {
        rotation: nextRot,
        w: nextW,
        h: nextH,
        offsetX: nextOffsetX,
        offsetY: nextOffsetY,
      },
      true
    );
  };

  const filteredRoomSupplies = useMemo(() => {
    if (!selectedFixtureId) return roomSupplies;
    return roomSupplies.filter((item) => item.fixtureId === selectedFixtureId);
  }, [roomSupplies, selectedFixtureId]);

  const uniqueRoomSkuCount = useMemo(() => {
    const set = new Set<string>();
    roomSupplies.forEach((item) => set.add(item.supply.catalogNo.toLowerCase()));
    return set.size;
  }, [roomSupplies]);

  const unplacedAssets = useMemo(() => {
    const effectiveAreaLower = (coord.parentArea || areaName).trim().toLowerCase();
    const placedNames = new Set<string>();

    Object.entries(zoneCoords).forEach(([zoneKey, zCoord]) => {
      const matchesArea =
        zoneKey.trim().toLowerCase() === effectiveAreaLower ||
        (zCoord.parentArea || '').trim().toLowerCase() === effectiveAreaLower;
      if (!matchesArea) return;
      (zCoord.fixtures || []).forEach((f) => {
        if (f.assetName && f.assetName.trim()) {
          placedNames.add(f.assetName.trim().toLowerCase());
        } else if (f.label.trim()) {
          placedNames.add(f.label.trim().toLowerCase());
        }
      });
    });

    return availableAssets.filter((unit) => !placedNames.has(unit.trim().toLowerCase()));
  }, [availableAssets, zoneCoords, coord.parentArea, areaName]);

  const highlightedFixture = useMemo(() => {
    if (!highlightedCatalogNo) return null;
    const hit = roomSupplies.find(
      (i) => i.supply.catalogNo.toLowerCase() === highlightedCatalogNo.toLowerCase()
    );
    if (!hit?.fixtureId) return null;
    return fixtures.find((f) => f.id === hit.fixtureId) || null;
  }, [highlightedCatalogNo, roomSupplies, fixtures]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex flex-col p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${areaName} Room Pop-Out`}
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-gray-200 flex flex-col flex-1 min-h-0 overflow-hidden max-w-5xl w-full mx-auto">
        {/* Sticky Pop-Out Header Bar */}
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
                    Walls &amp; doors locked — drag carts/racks, resize from corner, or scroll down
                    for all fixture tools
                  </span>
                </>
              ) : (
                <span>
                  Pinch or use + / − to zoom into carts &amp; read names · Scroll down to browse
                  all room stock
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

        {/* Scrollable Sheet Body — unfreezes both Room Blueprint View & Interior Editor on all screen sizes */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col">
          {/* Interactive Room Blueprint Canvas with Zoom & Pan */}
          <div className="relative h-[40vh] min-h-[240px] max-h-[440px] sm:h-[46vh] sm:max-h-[500px] shrink-0 bg-slate-50 border-b border-gray-200 overflow-hidden">
            <svg
              ref={svgRef}
              viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
              preserveAspectRatio="xMidYMid meet"
              onWheel={handleSvgWheel}
              onPointerDown={handleSvgPointerDown}
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUpOrCancel}
              onPointerCancel={handleSvgPointerUpOrCancel}
              className={`w-full h-full block select-none touch-none ${
                !isEdit && cam.zoom > 1.01 ? 'cursor-grab active:cursor-grabbing' : ''
              }`}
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

              <rect
                x={baseVbX - 300}
                y={baseVbY - 300}
                width={baseVbW + 600}
                height={baseVbH + 600}
                fill="url(#popoutGrid)"
              />

              {/* LOCKED Room Shape */}
              <g className="pointer-events-none">
                {shapeType === 'u_shape' ? (
                  <path
                    d={buildUShapePath(coord)}
                    fill={coord.color}
                    stroke="#334155"
                    strokeWidth={1.8 / Math.sqrt(cam.zoom)}
                    strokeLinejoin="round"
                  />
                ) : shapeType === 'l_shape' ? (
                  <path
                    d={buildLShapePath(coord)}
                    fill={coord.color}
                    stroke="#334155"
                    strokeWidth={1.8 / Math.sqrt(cam.zoom)}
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
                    strokeWidth={1.8 / Math.sqrt(cam.zoom)}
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
                  invScale={isEdit ? gripScale : labelInvScale}
                  forceShowLabel={cam.zoom >= 1.45}
                />
              ))}

              {/* Highlighted Item Pin inside Room Blueprint (when jumped from Product Detail) */}
              {!isEdit && highlightedFixture && (
                <g className="pointer-events-none">
                  <circle
                    cx={coord.x + highlightedFixture.offsetX + highlightedFixture.w / 2}
                    cy={coord.y + highlightedFixture.offsetY + highlightedFixture.h / 2}
                    r={7.5 * labelInvScale}
                    fill="#16A34A"
                    fillOpacity={0.22}
                  />
                  <circle
                    cx={coord.x + highlightedFixture.offsetX + highlightedFixture.w / 2}
                    cy={coord.y + highlightedFixture.offsetY + highlightedFixture.h / 2}
                    r={4.2 * labelInvScale}
                    fill="#16A34A"
                    stroke="#FFFFFF"
                    strokeWidth={1.4 * labelInvScale}
                  />
                </g>
              )}

              {/* Pull-Route Item Location Dots inside this room (View Mode) */}
              {!isEdit &&
                routeDots.map((dot) => (
                  <g key={dot.key} className="pointer-events-none">
                    <circle
                      cx={dot.x}
                      cy={dot.y}
                      r={(dot.alternate ? 3.8 : 4.2) * gripScale}
                      fill={
                        dot.alternate ? '#FFFFFF' : dot.reachable ? '#0284C7' : '#D97706'
                      }
                      stroke={dot.alternate ? '#0D9488' : '#FFFFFF'}
                      strokeWidth={(dot.alternate ? 1.6 : 1.3) * gripScale}
                    />
                  </g>
                ))}
            </svg>

            {/* Blueprint Zoom & Fit Controls */}
            <div className="absolute bottom-2.5 right-2.5 z-10 flex flex-col bg-white/95 backdrop-blur-xs rounded-xl border border-gray-200 shadow-md overflow-hidden">
              <button
                type="button"
                onClick={() => handleZoomStep(1.35)}
                aria-label="Zoom in room blueprint"
                title="Zoom in"
                className="w-8 h-8 flex items-center justify-center text-gray-700 hover:bg-blue-50 hover:text-[#0078D4] transition border-b border-gray-200/80"
              >
                <Plus className="w-4 h-4" />
              </button>
              <div className="px-1 py-0.5 text-center text-[9px] font-mono font-bold text-gray-600 bg-slate-50 border-b border-gray-200/80 select-none tabular-nums">
                {Math.round(cam.zoom * 100)}%
              </div>
              <button
                type="button"
                onClick={() => handleZoomStep(1 / 1.35)}
                disabled={cam.zoom <= 1.01}
                aria-label="Zoom out room blueprint"
                title="Zoom out"
                className="w-8 h-8 flex items-center justify-center text-gray-700 hover:bg-blue-50 hover:text-[#0078D4] disabled:opacity-35 transition border-b border-gray-200/80"
              >
                <Minus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={resetBlueprintZoom}
                aria-label="Fit entire room"
                title="Reset / Fit Room"
                className="w-8 h-8 flex items-center justify-center text-gray-700 hover:bg-blue-50 hover:text-[#0078D4] transition"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {!isEdit && cam.zoom > 1.05 && (
              <div className="absolute bottom-2.5 left-2.5 pointer-events-none">
                <span className="px-2 py-1 rounded-lg bg-white/90 border border-gray-200 text-[10px] font-semibold text-gray-600 shadow-2xs">
                  Drag to pan · Pinch or +/- to zoom
                </span>
              </div>
            )}
          </div>

          {/* Bottom Interactive Controls / Stock Drawer (flows naturally inside the scrollable sheet) */}
          {isEdit ? (
            <div className="p-3.5 sm:p-4 bg-white space-y-3 text-xs pb-8">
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
                <span className="text-[11px] font-semibold text-gray-500 tabular-nums">
                  {fixtures.length} fixture{fixtures.length === 1 ? '' : 's'} in room
                </span>
              </div>

              {onAddLinkedAsset && unplacedAssets.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap bg-emerald-50/70 border border-emerald-200 rounded-xl px-2.5 py-2">
                  <span className="text-[10px] font-bold uppercase text-emerald-800 mr-1">
                    Unplaced Room Units:
                  </span>
                  {unplacedAssets.map((unit) => (
                    <button
                      key={unit}
                      type="button"
                      onClick={() => {
                        const createdId = onAddLinkedAsset(unit, inferFixtureKindFromName(unit));
                        if (createdId) setSelectedFixtureId(createdId);
                      }}
                      className="px-2 py-0.5 rounded-lg bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px] font-bold flex items-center gap-1 transition"
                    >
                      <Plus className="w-3 h-3 text-emerald-600" />
                      <span>Place {unit}</span>
                    </button>
                  ))}
                </div>
              )}

              {activeFixture ? (
                <div className="p-3 rounded-xl bg-slate-50 border border-indigo-200 space-y-3">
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

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <div className="inline-flex rounded-lg bg-gray-200/70 p-0.5 text-[10px] font-bold">
                        {([0, 90, 180, 270] as FloorMapRotationDeg[]).map((deg) => (
                          <button
                            key={deg}
                            type="button"
                            onClick={() => rotateFixtureTo(activeFixture, deg)}
                            className={`px-2 py-0.5 rounded-md transition ${
                              (activeFixture.rotation || 0) === deg
                                ? 'bg-[#0078D4] text-white'
                                : 'text-gray-600 hover:text-gray-900'
                            }`}
                          >
                            {deg}°
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          rotateFixtureTo(
                            activeFixture,
                            ((((activeFixture.rotation || 0) + 90) % 360) as FloorMapRotationDeg)
                          )
                        }
                        className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#0078D4] border border-blue-200 text-[11px] font-bold flex items-center gap-1 transition"
                        title="Rotate 90 degrees clockwise (swaps Width & Height)"
                      >
                        <RotateCw className="w-3 h-3" />
                        <span>Rotate 90°</span>
                      </button>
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
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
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
                        className="w-full px-2.5 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-semibold"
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
                        className="w-full px-2.5 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-semibold"
                      >
                        <option value="">Unlinked visual</option>
                        {availableAssets.map((unit) => (
                          <option key={unit} value={unit}>
                            {unit}
                          </option>
                        ))}
                      </select>
                      {!activeFixture.assetName && (
                        <span className="text-[10px] text-amber-700 font-medium block">
                          Visual only — link an inventory unit to show live SKU counts
                        </span>
                      )}
                    </label>

                    {(() => {
                      const maxFixtureW = Math.max(MIN_FIXTURE_DIM, Math.floor(coord.w - 4));
                      const maxFixtureH = Math.max(MIN_FIXTURE_DIM, Math.floor(coord.h - 4));
                      return (
                        <div className="grid grid-cols-2 gap-2 sm:col-span-2">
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
                              className="w-full px-2.5 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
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
                              className="w-full px-2.5 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                            />
                          </label>
                        </div>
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
            <div className="p-3.5 sm:p-4 bg-white space-y-3 pb-8">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Boxes className="w-4 h-4 text-emerald-600 shrink-0" />
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFixtureId(null);
                      resetBlueprintZoom();
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition tabular-nums ${
                      !selectedFixtureId
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-gray-700 border-gray-200 hover:border-blue-300'
                    }`}
                  >
                    All Room Stock ({uniqueRoomSkuCount})
                  </button>
                  {fixtures.map((fix) => {
                    const cnt = skuCountByFixtureKey.get(`${areaName}::${fix.id}`) || 0;
                    const active = selectedFixtureId === fix.id;
                    return (
                      <button
                        key={fix.id}
                        type="button"
                        onClick={() => {
                          if (active) {
                            setSelectedFixtureId(null);
                            resetBlueprintZoom();
                          } else {
                            setSelectedFixtureId(fix.id);
                            zoomToFixture(fix);
                          }
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition tabular-nums ${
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
                    <span>Focused on {activeFixture.label}</span>
                  </span>
                )}
              </div>

              {filteredRoomSupplies.length === 0 ? (
                <p className="text-xs text-gray-500 italic py-2">
                  No active items mapped in {activeFixture ? activeFixture.label : areaName}.
                </p>
              ) : (
                <div className="divide-y divide-gray-100 text-xs">
                  {filteredRoomSupplies.map(({ locationId, supply, address, otherAddresses }) => {
                    const isHighlighted =
                      highlightedCatalogNo &&
                      supply.catalogNo.toLowerCase() === highlightedCatalogNo.toLowerCase();
                    return (
                      <div
                        key={locationId}
                        className={`py-2.5 flex items-center justify-between gap-2 ${
                          isHighlighted ? 'bg-emerald-50/70 -mx-2 px-2 rounded-lg' : ''
                        }`}
                      >
                        <div
                          onClick={() => {
                            onClose();
                            onOpenProduct(supply.catalogNo);
                          }}
                          className="min-w-0 cursor-pointer flex-1"
                        >
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {isHighlighted && (
                              <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            )}
                            <span className="font-mono font-bold text-[#0078D4]">
                              {supply.catalogNo}
                            </span>
                            {supply.isArchived && (
                              <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                                Archived
                              </span>
                            )}
                            <span className="font-semibold text-gray-900">
                              {supply.description}
                            </span>
                          </div>
                          <div className="text-[11px] text-emerald-700">{address}</div>
                          {otherAddresses && otherAddresses.length > 0 && (
                            <div className="text-[10px] text-teal-700 font-medium mt-0.5">
                              Also in: {otherAddresses.join(' • ')}
                            </div>
                          )}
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
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
