import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  MapPin,
  Navigation,
  Search,
  Plus,
  Minus,
  Maximize2,
  Share2,
  Check,
  Compass,
  ArrowRight,
  X,
  Boxes,
  Pencil,
  RotateCcw,
  RotateCw,
  Move,
  Trash2,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  DoorOpen,
  Ban,
  CheckCircle2,
  Tag,
  Copy,
  AlertTriangle,
  LayoutGrid,
  Camera,
  Undo2,
  Redo2,
  Lock,
  Square,
} from 'lucide-react';
import {
  useInventory,
  FloorMapLayoutConfig,
  FloorMapZoneLayout,
  FloorMapDoor,
  FloorMapDoorKind,
  FloorMapFixture,
  FloorMapFixtureKind,
  FloorMapLabelPlacement,
  FloorMapRotationDeg,
} from '../../context/InventoryContext';
import { searchSupplies, normalizeCatalogBase } from '../../utils/inventoryLogic';
import { formatDynamicAddress } from '../../utils/locationFormatter';
import {
  FLOOR_MAP_DOORS_META_KEY,
  LEGACY_FLOOR_MAP_DOORS_META_KEY,
  ZoneShapeType,
  EditableZoneCoord,
  snap5,
  snap2,
  normalizeZoneCoord,
  getMinZoneSize,
  getMaxWallThickness,
  getClampedWallThickness,
  buildUShapePath,
  buildLShapePath,
  getZoneCenter,
  getWallHandleSpec,
  deriveSmartShorthand,
  getZoneLabelPlacements,
  resolveDynamicLabelDisplay,
  detectDoorZones,
  resolveLocationOnBlueprint,
  computeOptimalMultiLocationRoute,
  MultiLocationCandidateGroup,
  PullRouteItemTarget,
} from '../../utils/floorMapBlueprint';
import { FloorMapDoorSvg, FloorMapFixtureSvg } from './FloorMapSvgElements';
import { FloorMapRoomPopout } from './FloorMapRoomPopout';
import { BufferedNumberInput } from '../common/BufferedNumberInput';

export interface FocusedMapTarget {
  catalogNo: string;
  description: string;
  area: string;
  asset: string;
  address: string;
}

interface DepartmentMapViewProps {
  onOpenProduct: (catalogNo: string) => void;
  focusedMapTarget?: FocusedMapTarget | null;
  onClearFocusedMapTarget?: () => void;
}

type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se' | 'wall';
type EditLayer = 'rooms' | 'doors' | 'labels' | 'fixtures';

const MAX_UNDO_HISTORY = 40;
const DOUBLE_TAP_WINDOW_MS = 450;

function cloneFloorLayout(layout: FloorMapLayoutConfig): FloorMapLayoutConfig {
  return JSON.parse(JSON.stringify(layout)) as FloorMapLayoutConfig;
}

interface MapCamera {
  scale: number;
  tx: number;
  ty: number;
}

const MIN_MAP_SCALE = 0.45;
const MAX_MAP_SCALE = 4.5;
const WORLD_MIN_COORD = 0;
const WORLD_MAX_COORD = 1600;

function clampScale(scale: number): number {
  return Math.max(MIN_MAP_SCALE, Math.min(MAX_MAP_SCALE, scale));
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

const DEFAULT_ZONE_LAYOUT: Record<string, EditableZoneCoord> = {
  'Sterile Core': {
    x: 240,
    y: 120,
    w: 180,
    h: 110,
    shortLabel: 'Sterile Core',
    color: '#DBEAFE',
    shape: 'rect',
    rotation: 0,
    uArmThickness: 28,
    boxAligned: true,
  },
  'Outer Core': {
    x: 225,
    y: 240,
    w: 210,
    h: 105,
    shortLabel: 'Outer Core',
    color: '#E0F2FE',
    shape: 'u_shape',
    rotation: 0,
    uArmThickness: 24,
    boxAligned: true,
  },
  'EP Supply Room 1': {
    x: 40,
    y: 120,
    w: 165,
    h: 95,
    shortLabel: 'EP Supply 1',
    color: '#D1FAE5',
    shape: 'rect',
    rotation: 0,
    uArmThickness: 28,
    boxAligned: true,
  },
  'EP Supply Room 2': {
    x: 40,
    y: 240,
    w: 165,
    h: 100,
    shortLabel: 'EP Supply 2',
    color: '#A7F3D0',
    shape: 'rect',
    rotation: 0,
    uArmThickness: 28,
    boxAligned: true,
  },
  'Lab 1': {
    x: 40,
    y: 20,
    w: 110,
    h: 75,
    shortLabel: 'Lab 1',
    color: '#FEF3C7',
    shape: 'rect',
    rotation: 0,
    uArmThickness: 28,
    boxAligned: true,
  },
  'Lab 2': {
    x: 170,
    y: 20,
    w: 110,
    h: 75,
    shortLabel: 'Lab 2',
    color: '#FEF3C7',
    shape: 'rect',
    rotation: 0,
    uArmThickness: 28,
    boxAligned: true,
  },
  'Lab 10': {
    x: 300,
    y: 20,
    w: 110,
    h: 75,
    shortLabel: 'Lab 10',
    color: '#FEF3C7',
    shape: 'rect',
    rotation: 0,
    uArmThickness: 28,
    boxAligned: true,
  },
  'Lab 11': {
    x: 430,
    y: 20,
    w: 110,
    h: 75,
    shortLabel: 'Lab 11',
    color: '#FEF3C7',
    shape: 'rect',
    rotation: 0,
    uArmThickness: 28,
    boxAligned: true,
  },
  'Lab 12': {
    x: 455,
    y: 120,
    w: 110,
    h: 80,
    shortLabel: 'Lab 12',
    color: '#FDE68A',
    shape: 'rect',
    rotation: 0,
    uArmThickness: 28,
    boxAligned: true,
  },
  'Lab 12 Vestibule': {
    x: 455,
    y: 215,
    w: 110,
    h: 55,
    shortLabel: 'Lab 12 Vestibule',
    color: '#F3F4F6',
    shape: 'rect',
    rotation: 0,
    uArmThickness: 28,
    boxAligned: true,
  },
  'Lab 14': {
    x: 455,
    y: 285,
    w: 110,
    h: 75,
    shortLabel: 'Lab 14',
    color: '#FEF3C7',
    shape: 'rect',
    rotation: 0,
    uArmThickness: 28,
    boxAligned: true,
  },
  'Cath Lab Storage': {
    x: 40,
    y: 365,
    w: 235,
    h: 65,
    shortLabel: 'Cath Storage',
    color: '#EDE9FE',
    shape: 'rect',
    rotation: 0,
    uArmThickness: 28,
    boxAligned: true,
  },
  'IR Suite Holding': {
    x: 305,
    y: 365,
    w: 260,
    h: 65,
    shortLabel: 'IR Holding',
    color: '#FCE7F3',
    shape: 'rect',
    rotation: 0,
    uArmThickness: 28,
    boxAligned: true,
  },
};

const ZONE_COLOR_SWATCHES = [
  { label: 'Blue', hex: '#DBEAFE' },
  { label: 'Sky', hex: '#E0F2FE' },
  { label: 'Mint', hex: '#D1FAE5' },
  { label: 'Emerald', hex: '#A7F3D0' },
  { label: 'Amber', hex: '#FEF3C7' },
  { label: 'Gold', hex: '#FDE68A' },
  { label: 'Purple', hex: '#EDE9FE' },
  { label: 'Rose', hex: '#FCE7F3' },
  { label: 'Slate', hex: '#E5E7EB' },
];

const DOOR_TYPE_META: { id: FloorMapDoorKind; label: string; defaultWidth: number }[] = [
  { id: 'single', label: 'Single', defaultWidth: 28 },
  { id: 'double', label: 'Double', defaultWidth: 44 },
  { id: 'sliding', label: 'Sliding', defaultWidth: 38 },
  { id: 'opening', label: 'Opening', defaultWidth: 36 },
];

const FIXTURE_TYPE_META: {
  id: FloorMapFixtureKind;
  label: string;
  defaultW: number;
  defaultH: number;
}[] = [
  { id: 'cart', label: 'Cart', defaultW: 32, defaultH: 22 },
  { id: 'rack', label: 'Rack', defaultW: 44, defaultH: 18 },
  { id: 'aisle', label: 'Aisle', defaultW: 54, defaultH: 22 },
  { id: 'cabinet', label: 'Cabinet', defaultW: 30, defaultH: 20 },
];

export const DepartmentMapView: React.FC<DepartmentMapViewProps> = ({
  onOpenProduct,
  focusedMapTarget = null,
  onClearFocusedMapTarget,
}) => {
  const {
    supplies,
    locations,
    assets,
    areas,
    activeRole,
    floorMapLayout,
    setFloorMapLayout,
    addHierarchyOption,
    removeHierarchyOption,
  } = useInventory();

  const canCustomizeMap =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';

  const [editMode, setEditMode] = useState(false);
  const [editLayer, setEditLayer] = useState<EditLayer>('rooms');
  const [popoutRoom, setPopoutRoom] = useState<{
    areaName: string;
    mode: 'edit' | 'view';
  } | null>(null);
  const [startArea, setStartArea] = useState<string>('');
  const [pendingPickCatalog, setPendingPickCatalog] = useState<string | null>(null);
  const [showStartPickerModal, setShowStartPickerModal] = useState<boolean>(false);
  const [selectedZone, setSelectedZone] = useState<string | null>(null);
  const [selectedDoorId, setSelectedDoorId] = useState<string | null>(null);
  const [selectedLabelId, setSelectedLabelId] = useState<string | null>(null);
  const [selectedFixture, setSelectedFixture] = useState<{
    areaName: string;
    fixtureId: string;
  } | null>(null);

  const [pickQuery, setPickQuery] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [pickCatalogs, setPickCatalogs] = useState<string[]>([]);
  const [copiedRoute, setCopiedRoute] = useState(false);

  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneParentArea, setNewZoneParentArea] = useState('');
  const [zoneError, setZoneError] = useState<string | null>(null);

  // Gesture-level Undo / Redo history (1 snapshot per completed gesture or discrete edit)
  const floorMapLayoutRef = useRef<FloorMapLayoutConfig>(floorMapLayout);
  floorMapLayoutRef.current = floorMapLayout;
  const historyPastRef = useRef<FloorMapLayoutConfig[]>([]);
  const historyFutureRef = useRef<FloorMapLayoutConfig[]>([]);
  const pendingGestureSnapshotRef = useRef<FloorMapLayoutConfig | null>(null);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);

  const syncHistoryCounts = useCallback(() => {
    setUndoCount(historyPastRef.current.length);
    setRedoCount(historyFutureRef.current.length);
  }, []);

  const pushUndoSnapshot = useCallback(
    (snapshot: FloorMapLayoutConfig) => {
      historyPastRef.current = [
        ...historyPastRef.current.slice(-(MAX_UNDO_HISTORY - 1)),
        cloneFloorLayout(snapshot),
      ];
      historyFutureRef.current = [];
      syncHistoryCounts();
    },
    [syncHistoryCounts]
  );

  const recordDiscreteUndo = useCallback(() => {
    pushUndoSnapshot(floorMapLayoutRef.current);
  }, [pushUndoSnapshot]);

  const beginGestureSnapshot = useCallback(() => {
    pendingGestureSnapshotRef.current = cloneFloorLayout(floorMapLayoutRef.current);
  }, []);

  const commitGestureSnapshot = useCallback(() => {
    if (!pendingGestureSnapshotRef.current) return;
    pushUndoSnapshot(pendingGestureSnapshotRef.current);
    pendingGestureSnapshotRef.current = null;
  }, [pushUndoSnapshot]);

  const cancelGestureSnapshot = useCallback(() => {
    pendingGestureSnapshotRef.current = null;
  }, []);

  const handleUndo = useCallback(() => {
    if (historyPastRef.current.length === 0) return;
    const previous = historyPastRef.current[historyPastRef.current.length - 1];
    historyPastRef.current = historyPastRef.current.slice(0, -1);
    historyFutureRef.current = [
      ...historyFutureRef.current.slice(-(MAX_UNDO_HISTORY - 1)),
      cloneFloorLayout(floorMapLayoutRef.current),
    ];
    pendingGestureSnapshotRef.current = null;
    setFloorMapLayout(cloneFloorLayout(previous));
    syncHistoryCounts();
  }, [setFloorMapLayout, syncHistoryCounts]);

  const handleRedo = useCallback(() => {
    if (historyFutureRef.current.length === 0) return;
    const next = historyFutureRef.current[historyFutureRef.current.length - 1];
    historyFutureRef.current = historyFutureRef.current.slice(0, -1);
    historyPastRef.current = [
      ...historyPastRef.current.slice(-(MAX_UNDO_HISTORY - 1)),
      cloneFloorLayout(floorMapLayoutRef.current),
    ];
    pendingGestureSnapshotRef.current = null;
    setFloorMapLayout(cloneFloorLayout(next));
    syncHistoryCounts();
  }, [setFloorMapLayout, syncHistoryCounts]);

  // Keyboard Undo/Redo shortcuts while editing the map or inside the edit Room Pop-Out
  useEffect(() => {
    if (!editMode || !canCustomizeMap) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
        } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editMode, canCustomizeMap, handleUndo, handleRedo]);

  const switchEditLayer = useCallback((nextLayer: EditLayer) => {
    setEditLayer(nextLayer);
    if (nextLayer !== 'doors') setSelectedDoorId(null);
    if (nextLayer !== 'labels') setSelectedLabelId(null);
    if (nextLayer !== 'fixtures') setSelectedFixture(null);
  }, []);

  const [camera, setCamera] = useState<MapCamera>({ scale: 1, tx: 0, ty: 0 });
  const cameraRef = useRef<MapCamera>(camera);
  const animFrameRef = useRef<number | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const hasAutoFittedRef = useRef(false);
  const lastRoomTapRef = useRef<{ areaName: string; timestamp: number } | null>(null);

  const activePointersRef = useRef<Map<number, { x: number; y: number; pointerType: string }>>(
    new Map()
  );

  const interactionRef = useRef<
    | {
        mode: 'pan';
        pointerId: number;
        startX: number;
        startY: number;
        lastX: number;
        lastY: number;
        moved: boolean;
        tappedZone: string | null;
        tappedFixture: { areaName: string; fixtureId: string } | null;
      }
    | {
        mode: 'pinch';
        lastMidX: number;
        lastMidY: number;
        lastDist: number;
      }
    | {
        mode: 'pinch_cooldown';
      }
    | {
        mode: 'move_zone';
        pointerId: number;
        areaName: string;
        startClientX: number;
        startClientY: number;
        grabOffsetX: number;
        grabOffsetY: number;
        startCoord: EditableZoneCoord;
        moved: boolean;
      }
    | {
        mode: 'resize_zone';
        pointerId: number;
        handle: ResizeHandle;
        areaName: string;
        startCoord: EditableZoneCoord;
        moved: boolean;
      }
    | {
        mode: 'move_door';
        pointerId: number;
        doorId: string;
        startClientX: number;
        startClientY: number;
        grabOffsetX: number;
        grabOffsetY: number;
        moved: boolean;
      }
    | {
        mode: 'move_label';
        pointerId: number;
        areaName: string;
        labelId: string;
        startClientX: number;
        startClientY: number;
        grabOffsetX: number;
        grabOffsetY: number;
        moved: boolean;
      }
    | {
        mode: 'tap_open_popout';
        pointerId: number;
        areaName: string;
        startX: number;
        startY: number;
        moved: boolean;
      }
    | null
  >(null);

  const cancelCameraAnimation = useCallback(() => {
    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
  }, []);

  const updateCamera = useCallback(
    (next: MapCamera | ((prev: MapCamera) => MapCamera)) => {
      setCamera((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        cameraRef.current = resolved;
        return resolved;
      });
    },
    []
  );

  const animateCameraTo = useCallback(
    (target: MapCamera, durationMs = 240) => {
      cancelCameraAnimation();
      const start = { ...cameraRef.current };
      const startTime = performance.now();

      const tick = (now: number) => {
        const t = Math.min(1, (now - startTime) / durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        updateCamera({
          scale: start.scale + (target.scale - start.scale) * eased,
          tx: start.tx + (target.tx - start.tx) * eased,
          ty: start.ty + (target.ty - start.ty) * eased,
        });
        if (t < 1) {
          animFrameRef.current = requestAnimationFrame(tick);
        } else {
          animFrameRef.current = null;
        }
      };

      animFrameRef.current = requestAnimationFrame(tick);
    },
    [cancelCameraAnimation, updateCamera]
  );

  useEffect(() => () => cancelCameraAnimation(), [cancelCameraAnimation]);

  const activeSupplies = useMemo(
    () => supplies.filter((s) => !s.isArchived),
    [supplies]
  );

  const searchablePool = useMemo(
    () => (includeArchived ? supplies : activeSupplies),
    [includeArchived, supplies, activeSupplies]
  );

  const visibleSupplyByCat = useMemo(() => {
    const map = new Map<string, (typeof supplies)[number]>();
    searchablePool.forEach((s) => {
      const exact = s.catalogNo.trim().toLowerCase();
      map.set(exact, s);
      const base = normalizeCatalogBase(s.catalogNo);
      if (base && !map.has(base)) {
        map.set(base, s);
      }
    });
    return map;
  }, [searchablePool]);

  const findVisibleSupply = useCallback(
    (catalogNo: string) => {
      const exact = catalogNo.trim().toLowerCase();
      return (
        visibleSupplyByCat.get(exact) ||
        visibleSupplyByCat.get(normalizeCatalogBase(catalogNo))
      );
    },
    [visibleSupplyByCat]
  );

  const allActiveLocationsByCat = useMemo(() => {
    const map = new Map<string, (typeof locations)[number][]>();
    const pushUnique = (key: string, loc: (typeof locations)[number]) => {
      if (!key) return;
      const list = map.get(key) || [];
      if (!list.some((existing) => existing.id === loc.id)) {
        list.push(loc);
        map.set(key, list);
      }
    };
    locations.forEach((l) => {
      if (!l.active) return;
      pushUnique(l.catalogNo.trim().toLowerCase(), l);
      const base = normalizeCatalogBase(l.catalogNo);
      if (base) pushUnique(base, l);
    });
    return map;
  }, [locations]);

  const getActiveLocationsForCatalog = useCallback(
    (catalogNo: string) => {
      const exact = catalogNo.trim().toLowerCase();
      return (
        allActiveLocationsByCat.get(exact) ||
        allActiveLocationsByCat.get(normalizeCatalogBase(catalogNo)) ||
        []
      );
    },
    [allActiveLocationsByCat]
  );

  const doors: FloorMapDoor[] = useMemo(() => {
    const rawMap = floorMapLayout as Record<string, EditableZoneCoord>;
    const meta = rawMap[FLOOR_MAP_DOORS_META_KEY] || rawMap[LEGACY_FLOOR_MAP_DOORS_META_KEY];
    return Array.isArray(meta?.doors) ? meta.doors : [];
  }, [floorMapLayout]);

  const updateDoors = useCallback(
    (updater: (prev: FloorMapDoor[]) => FloorMapDoor[]) => {
      setFloorMapLayout((prev) => {
        const prevMap = { ...(prev as Record<string, EditableZoneCoord>) };
        const prevMeta =
          prevMap[FLOOR_MAP_DOORS_META_KEY] || prevMap[LEGACY_FLOOR_MAP_DOORS_META_KEY];
        const prevDoors = Array.isArray(prevMeta?.doors) ? prevMeta.doors : [];
        delete prevMap[LEGACY_FLOOR_MAP_DOORS_META_KEY];
        const nextDoors = updater(prevDoors);
        return {
          ...prevMap,
          [FLOOR_MAP_DOORS_META_KEY]: {
            x: 0,
            y: 0,
            w: 0,
            h: 0,
            shortLabel: 'blueprintDoors',
            color: 'transparent',
            hidden: true,
            doors: nextDoors,
          },
        };
      });
    },
    [setFloorMapLayout]
  );

  const zoneCoords = useMemo(() => {
    const rawMap = floorMapLayout as Record<string, EditableZoneCoord>;
    const coords: Record<string, EditableZoneCoord> = {};

    Object.entries(DEFAULT_ZONE_LAYOUT).forEach(([areaName, baseCoord]) => {
      const override = rawMap[areaName];
      if (override?.hidden) return;
      const merged = override ? { ...baseCoord, ...override } : { ...baseCoord, boxAligned: true };
      coords[areaName] = normalizeZoneCoord(merged);
    });

    Object.entries(rawMap).forEach(([areaName, customCoord]) => {
      if (
        areaName === FLOOR_MAP_DOORS_META_KEY ||
        areaName === LEGACY_FLOOR_MAP_DOORS_META_KEY
      ) {
        return;
      }
      if (customCoord?.hidden || coords[areaName]) return;
      coords[areaName] = normalizeZoneCoord({
        shape: 'rect',
        rotation: 0,
        uArmThickness: 28,
        ...customCoord,
      });
    });

    let customIdx = 0;
    areas.forEach((areaName) => {
      const override = rawMap[areaName];
      if (override?.hidden || coords[areaName]) return;
      const col = customIdx % 3;
      const row = Math.floor(customIdx / 3);
      coords[areaName] = {
        x: 40 + col * 180,
        y: 450 + row * 75,
        w: 165,
        h: 60,
        shortLabel: areaName.slice(0, 18),
        color: '#E5E7EB',
        shape: 'rect',
        rotation: 0,
        uArmThickness: 28,
        boxAligned: true,
      };
      customIdx++;
    });

    return coords;
  }, [areas, floorMapLayout]);

  const allZoneEntries = useMemo(() => Object.entries(zoneCoords), [zoneCoords]);

  const skuCountByArea = useMemo(() => {
    const skuSets = new Map<string, Set<string>>();
    locations.forEach((loc) => {
      if (!loc.active) return;
      const sup = findVisibleSupply(loc.catalogNo);
      if (!sup) return;
      const areaKey = loc.area.trim().toLowerCase();
      let set = skuSets.get(areaKey);
      if (!set) {
        set = new Set<string>();
        skuSets.set(areaKey, set);
      }
      set.add(sup.catalogNo.trim().toLowerCase());
    });
    const counts = new Map<string, number>();
    skuSets.forEach((set, areaKey) => counts.set(areaKey, set.size));
    return counts;
  }, [locations, findVisibleSupply]);

  // Count unique visible SKUs mapped to specific interior fixtures across ALL active locations
  const skuCountByFixtureKey = useMemo(() => {
    const skuSets = new Map<string, Set<string>>();
    locations.forEach((loc) => {
      if (!loc.active) return;
      const sup = findVisibleSupply(loc.catalogNo);
      if (!sup) return;
      const resolved = resolveLocationOnBlueprint({
        area: loc.area,
        assetName: loc.asset,
        zoneCoords,
      });
      if (resolved?.fixture) {
        const key = `${resolved.mapZone}::${resolved.fixture.id}`;
        let set = skuSets.get(key);
        if (!set) {
          set = new Set<string>();
          skuSets.set(key, set);
        }
        set.add(sup.catalogNo.trim().toLowerCase());
      }
    });
    const map = new Map<string, number>();
    skuSets.forEach((set, key) => map.set(key, set.size));
    return map;
  }, [locations, findVisibleSupply, zoneCoords]);

  // Available asset/unit names per inventory area for linking interior cart/rack fixtures
  const availableAssetsForArea = useCallback(
    (areaName: string): string[] => {
      const coord = zoneCoords[areaName];
      const inventoryArea = coord?.parentArea || areaName;
      const areaLower = inventoryArea.toLowerCase();
      const set = new Set<string>();
      assets.forEach((a) => {
        if (a.active && a.area.toLowerCase() === areaLower && a.asset.trim()) {
          set.add(a.asset.trim());
        }
      });
      locations.forEach((l) => {
        if (l.active && l.area.toLowerCase() === areaLower && l.asset.trim()) {
          set.add(l.asset.trim());
        }
      });
      return Array.from(set).sort((a, b) => a.localeCompare(b));
    },
    [assets, locations, zoneCoords]
  );

  const searchMatches = useMemo(() => {
    if (!pickQuery.trim()) return [];
    return searchSupplies(searchablePool, pickQuery)
      .filter((s) => !pickCatalogs.includes(s.catalogNo))
      .slice(0, 6);
  }, [searchablePool, pickQuery, pickCatalogs]);

  // Dynamic Multi-Location Door-Aware Pull Route with Optimal Stop Selection & Alternate Pins
  const routePlan = useMemo(() => {
    const itemGroups: MultiLocationCandidateGroup[] = [];
    const unmappedItems: { catalogNo: string; description: string }[] = [];

    pickCatalogs.forEach((cat) => {
      const sup = supplies.find((s) => s.catalogNo.toLowerCase() === cat.toLowerCase());
      if (!sup) return;
      const activeLocs = getActiveLocationsForCatalog(sup.catalogNo);
      if (activeLocs.length === 0) {
        unmappedItems.push({ catalogNo: sup.catalogNo, description: sup.description });
        return;
      }

      const candidates: PullRouteItemTarget[] = [];
      activeLocs.forEach((loc) => {
        const resolved = resolveLocationOnBlueprint({
          area: loc.area,
          assetName: loc.asset,
          zoneCoords,
        });
        if (!resolved) return;
        candidates.push({
          catalogNo: sup.catalogNo,
          description: sup.description,
          address: formatDynamicAddress(loc),
          qtyOnHand: sup.quantityOnHand,
          inventoryArea: loc.area,
          mapZone: resolved.mapZone,
          fixtureId: resolved.fixture?.id,
          fixtureLabel: resolved.fixture?.label,
          point: resolved.point,
        });
      });

      if (candidates.length === 0) {
        unmappedItems.push({ catalogNo: sup.catalogNo, description: sup.description });
        return;
      }

      itemGroups.push({
        catalogNo: sup.catalogNo,
        description: sup.description,
        candidates,
      });
    });

    return computeOptimalMultiLocationRoute({
      startArea,
      zoneCoords,
      doors,
      itemGroups,
      unmappedItems,
    });
  }, [pickCatalogs, supplies, getActiveLocationsForCatalog, zoneCoords, doors, startArea]);

  const routePolylineString = useMemo(() => {
    if (routePlan.walkPathPoints.length < 2) return '';
    return routePlan.walkPathPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  }, [routePlan.walkPathPoints]);

  // Stock Inspector supplies (supports full room, parent-linked Control Room, or tapped Cart/Rack!)
  const zoneSupplies = useMemo(() => {
    if (!selectedZone) return [];
    const coord = zoneCoords[selectedZone];
    const effectiveInventoryArea = coord?.parentArea || selectedZone;
    const areaLower = effectiveInventoryArea.toLowerCase();

    const activeFixtureObj =
      selectedFixture && selectedFixture.areaName === selectedZone
        ? (coord?.fixtures || []).find((f) => f.id === selectedFixture.fixtureId) || null
        : null;

    const items: {
      locationId: string;
      supply: (typeof supplies)[number];
      address: string;
      otherAddresses: string[];
    }[] = [];
    locations.forEach((loc) => {
      if (!loc.active || loc.area.trim().toLowerCase() !== areaLower) return;
      const supply = findVisibleSupply(loc.catalogNo);
      if (!supply) return;

      if (activeFixtureObj) {
        const resolved = resolveLocationOnBlueprint({
          area: loc.area,
          assetName: loc.asset,
          zoneCoords,
        });
        if (!resolved?.fixture || resolved.fixture.id !== activeFixtureObj.id) {
          return;
        }
      }
      const siblingLocs = getActiveLocationsForCatalog(supply.catalogNo);
      const otherAddresses = Array.from(
        new Set(
          siblingLocs
            .filter((other) => other.id !== loc.id)
            .map((other) => formatDynamicAddress(other))
        )
      );
      items.push({
        locationId: loc.id,
        supply,
        address: formatDynamicAddress(loc),
        otherAddresses,
      });
    });
    return items;
  }, [selectedZone, selectedFixture, zoneCoords, locations, findVisibleSupply, getActiveLocationsForCatalog]);

  const fitMapToViewport = useCallback(
    (animate = false) => {
      const el = viewportRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const coordsList = Object.values(zoneCoords);
      if (coordsList.length === 0) {
        updateCamera({ scale: 1, tx: 0, ty: 0 });
        return;
      }

      const minX = Math.min(...coordsList.map((c) => c.x));
      const minY = Math.min(...coordsList.map((c) => c.y));
      const maxX = Math.max(...coordsList.map((c) => c.x + c.w));
      const maxY = Math.max(...coordsList.map((c) => c.y + c.h));

      const padding = 28;
      const contentW = Math.max(120, maxX - minX + padding * 2);
      const contentH = Math.max(120, maxY - minY + padding * 2);

      const fitScale = clampScale(Math.min(rect.width / contentW, rect.height / contentH, 1.35));
      const tx = (rect.width - (maxX - minX) * fitScale) / 2 - minX * fitScale;
      const ty = (rect.height - (maxY - minY) * fitScale) / 2 - minY * fitScale;

      if (animate) {
        animateCameraTo({ scale: fitScale, tx, ty });
      } else {
        cancelCameraAnimation();
        updateCamera({ scale: fitScale, tx, ty });
      }
    },
    [zoneCoords, updateCamera, animateCameraTo, cancelCameraAnimation]
  );

  // View Mode single-tap: smart fit-entire-room zoom so large shapes like the Outer Core U-shape stay 100% visible
  const focusZoneInView = useCallback(
    (areaName: string) => {
      const el = viewportRef.current;
      const coord = zoneCoords[areaName];
      if (!el || !coord) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const pad = Math.max(24, Math.round(Math.min(coord.w, coord.h) * 0.08));
      const targetScale = clampScale(
        Math.min(
          rect.width / Math.max(80, coord.w + pad * 2),
          rect.height / Math.max(80, coord.h + pad * 2),
          1.35
        )
      );
      const cx = coord.x + coord.w / 2;
      const cy = coord.y + coord.h / 2;
      const tx = rect.width / 2 - cx * targetScale;
      const ty = rect.height / 2 - cy * targetScale;
      animateCameraTo({ scale: targetScale, tx, ty }, 240);
    },
    [zoneCoords, animateCameraTo]
  );

  const resolvedFocusedTarget = useMemo(() => {
    if (!focusedMapTarget) return null;
    const resolved = resolveLocationOnBlueprint({
      area: focusedMapTarget.area,
      assetName: focusedMapTarget.asset,
      zoneCoords,
    });
    if (!resolved) return null;
    return {
      ...focusedMapTarget,
      mapZone: resolved.mapZone,
      fixtureId: resolved.fixture?.id,
      x: resolved.point.x,
      y: resolved.point.y,
    };
  }, [focusedMapTarget, zoneCoords]);

  const lastFocusedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!resolvedFocusedTarget) {
      lastFocusedKeyRef.current = null;
      return;
    }
    const key = `${resolvedFocusedTarget.catalogNo}|${resolvedFocusedTarget.area}|${resolvedFocusedTarget.asset}|${resolvedFocusedTarget.address}`;
    if (lastFocusedKeyRef.current === key) return;
    lastFocusedKeyRef.current = key;

    setEditMode(false);
    setSelectedZone(resolvedFocusedTarget.mapZone);
    setSelectedDoorId(null);
    setSelectedLabelId(null);
    if (resolvedFocusedTarget.fixtureId) {
      setSelectedFixture({
        areaName: resolvedFocusedTarget.mapZone,
        fixtureId: resolvedFocusedTarget.fixtureId,
      });
    } else {
      setSelectedFixture(null);
    }

    // Wait briefly so viewportRef has measured dimensions before focusing camera
    const timer = window.setTimeout(() => {
      hasAutoFittedRef.current = true;
      focusZoneInView(resolvedFocusedTarget.mapZone);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [resolvedFocusedTarget, focusZoneInView]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (!hasAutoFittedRef.current) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          hasAutoFittedRef.current = true;
          fitMapToViewport(false);
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [fitMapToViewport]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelCameraAnimation();
      const rect = el.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      const zoomFactor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      updateCamera((prev) => {
        const nextScale = clampScale(prev.scale * zoomFactor);
        const worldX = (localX - prev.tx) / prev.scale;
        const worldY = (localY - prev.ty) / prev.scale;
        return {
          scale: nextScale,
          tx: localX - worldX * nextScale,
          ty: localY - worldY * nextScale,
        };
      });
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [updateCamera, cancelCameraAnimation]);

  const handleZoomStep = useCallback(
    (factor: number) => {
      const el = viewportRef.current;
      if (!el) return;
      cancelCameraAnimation();
      const rect = el.getBoundingClientRect();
      const centerX = rect.width / 2;
      const centerY = rect.height / 2;
      updateCamera((prev) => {
        const nextScale = clampScale(prev.scale * factor);
        const worldX = (centerX - prev.tx) / prev.scale;
        const worldY = (centerY - prev.ty) / prev.scale;
        return {
          scale: nextScale,
          tx: centerX - worldX * nextScale,
          ty: centerY - worldY * nextScale,
        };
      });
    },
    [updateCamera, cancelCameraAnimation]
  );

  const clientToWorld = (clientX: number, clientY: number) => {
    const el = viewportRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const cam = cameraRef.current;
    return {
      x: (clientX - rect.left - cam.tx) / cam.scale,
      y: (clientY - rect.top - cam.ty) / cam.scale,
    };
  };

  const applyZoneUpdate = useCallback(
    (areaName: string, updates: Partial<EditableZoneCoord>, recordUndo = false) => {
      if (recordUndo) {
        recordDiscreteUndo();
      }
      setFloorMapLayout((prev) => {
        const prevMap = prev as Record<string, EditableZoneCoord>;
        const base =
          zoneCoords[areaName] ||
          normalizeZoneCoord(
            prevMap[areaName] ||
              DEFAULT_ZONE_LAYOUT[areaName] || {
                x: 40,
                y: 450,
                w: 165,
                h: 60,
                shortLabel: areaName.slice(0, 18),
                color: '#E5E7EB',
                shape: 'rect',
                rotation: 0,
                uArmThickness: 28,
              }
          );
        return {
          ...prev,
          [areaName]: {
            ...base,
            ...updates,
            boxAligned: true,
          },
        };
      });
    },
    [setFloorMapLayout, zoneCoords, recordDiscreteUndo]
  );

  // Label management helpers (movable, rotatable, multi-instance per zone)
  const ensureZoneLabels = (areaName: string): FloorMapLabelPlacement[] => {
    const coord = zoneCoords[areaName];
    if (!coord) return [];
    return getZoneLabelPlacements(coord);
  };

  const handleDuplicateLabel = (areaName: string) => {
    const coord = zoneCoords[areaName];
    if (!coord) return;
    const currentLabels = ensureZoneLabels(areaName);
    const shape: ZoneShapeType = coord.shape || 'rect';
    const t = getClampedWallThickness(coord);
    const idx = currentLabels.length;

    // Smart initial placement for U-shape wrap-around corridors (arms + rotated spine)
    let offsetX = Math.round(coord.w / 2);
    let offsetY = Math.round(coord.h / 2);
    let rotation: FloorMapRotationDeg = 0;

    if (shape === 'u_shape') {
      const rot = coord.rotation || 0;
      if (rot === 90 || rot === 270) {
        if (idx === 1) {
          offsetX = Math.round(coord.w * 0.5);
          offsetY = Math.round(t / 2);
          rotation = 0;
        } else if (idx === 2) {
          offsetX = Math.round(coord.w * 0.5);
          offsetY = Math.round(coord.h - t / 2);
          rotation = 0;
        } else {
          offsetX = Math.round(rot === 270 ? coord.w - t / 2 : t / 2);
          offsetY = Math.round(coord.h * 0.5);
          rotation = 90;
        }
      } else {
        if (idx === 1) {
          offsetX = Math.round(t / 2);
          offsetY = Math.round(coord.h * 0.45);
          rotation = 90;
        } else if (idx === 2) {
          offsetX = Math.round(coord.w - t / 2);
          offsetY = Math.round(coord.h * 0.45);
          rotation = 90;
        } else {
          offsetX = Math.round(coord.w * 0.5);
          offsetY = Math.round(rot === 180 ? t / 2 : coord.h - t / 2);
          rotation = 0;
        }
      }
    } else {
      offsetX = Math.min(coord.w - 14, Math.round(coord.w / 2 + idx * 14));
      offsetY = Math.min(coord.h - 10, Math.round(coord.h / 2 + idx * 12));
    }

    const newLabel: FloorMapLabelPlacement = {
      id: makeId('lbl'),
      offsetX,
      offsetY,
      rotation,
    };
    applyZoneUpdate(areaName, { labels: [...currentLabels, newLabel] }, true);
    setSelectedLabelId(newLabel.id);
    setSelectedDoorId(null);
    setSelectedFixture(null);
  };

  const handleUpdateLabel = (
    areaName: string,
    labelId: string,
    updates: Partial<FloorMapLabelPlacement>,
    recordUndo = false
  ) => {
    const currentLabels = ensureZoneLabels(areaName);
    const nextLabels = currentLabels.map((lbl) =>
      lbl.id === labelId ? { ...lbl, ...updates } : lbl
    );
    applyZoneUpdate(areaName, { labels: nextLabels }, recordUndo);
  };

  const handleDeleteLabel = (areaName: string, labelId: string) => {
    const currentLabels = ensureZoneLabels(areaName);
    if (currentLabels.length <= 1) return;
    const nextLabels = currentLabels.filter((lbl) => lbl.id !== labelId);
    applyZoneUpdate(areaName, { labels: nextLabels }, true);
    setSelectedLabelId(nextLabels[0]?.id || null);
  };

  // Architectural Door management helpers
  const handleAddDoor = (kind: FloorMapDoorKind) => {
    recordDiscreteUndo();
    const meta = DOOR_TYPE_META.find((m) => m.id === kind) || DOOR_TYPE_META[0];
    let spawnX = 300;
    let spawnY = 200;

    if (selectedZone && zoneCoords[selectedZone]) {
      const z = zoneCoords[selectedZone];
      spawnX = snap2(z.x + z.w / 2);
      spawnY = snap2(z.y + z.h);
    } else if (viewportRef.current) {
      const rect = viewportRef.current.getBoundingClientRect();
      const centerWorld = clientToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
      spawnX = snap2(centerWorld.x);
      spawnY = snap2(centerWorld.y);
    }

    const nextDoor: FloorMapDoor = {
      id: makeId('door'),
      kind,
      x: Math.max(10, Math.min(WORLD_MAX_COORD - 10, spawnX)),
      y: Math.max(10, Math.min(WORLD_MAX_COORD - 10, spawnY)),
      width: meta.defaultWidth,
      rotation: 0,
      routable: true,
    };
    updateDoors((prev) => [...prev, nextDoor]);
    setSelectedDoorId(nextDoor.id);
    setSelectedFixture(null);
    setSelectedLabelId(null);
  };

  const handleUpdateDoor = (
    doorId: string,
    updates: Partial<FloorMapDoor>,
    recordUndo = false
  ) => {
    if (recordUndo) recordDiscreteUndo();
    updateDoors((prev) => prev.map((d) => (d.id === doorId ? { ...d, ...updates } : d)));
  };

  const handleDeleteDoor = (doorId: string) => {
    recordDiscreteUndo();
    updateDoors((prev) => prev.filter((d) => d.id !== doorId));
    if (selectedDoorId === doorId) setSelectedDoorId(null);
  };

  // Interior Fixture (Cart / Rack / Aisle / Cabinet) helpers — edited inside Full-Screen Room Pop-Out
  const handleAddFixture = (
    areaName: string,
    kind: FloorMapFixtureKind,
    linkedAssetName?: string
  ): string | null => {
    const coord = zoneCoords[areaName];
    if (!coord) return null;
    const meta = FIXTURE_TYPE_META.find((m) => m.id === kind) || FIXTURE_TYPE_META[0];
    const existing = coord.fixtures || [];
    const sameKindCount = existing.filter((f) => f.kind === kind).length;
    const fw = Math.min(meta.defaultW, Math.max(18, coord.w - 16));
    const fh = Math.min(meta.defaultH, Math.max(14, coord.h - 16));
    const offsetX = Math.max(4, Math.min(coord.w - fw - 4, snap2(8 + (existing.length % 3) * 16)));
    const offsetY = Math.max(
      4,
      Math.min(coord.h - fh - 4, snap2(8 + Math.floor(existing.length / 3) * 16))
    );
    const cleanLinkedName = linkedAssetName?.trim() || undefined;

    const newFix: FloorMapFixture = {
      id: makeId('fix'),
      kind,
      label: cleanLinkedName || `${meta.label} ${sameKindCount + 1}`,
      ...(cleanLinkedName ? { assetName: cleanLinkedName } : {}),
      offsetX,
      offsetY,
      w: fw,
      h: fh,
      rotation: 0,
    };
    applyZoneUpdate(areaName, { fixtures: [...existing, newFix] }, true);
    setSelectedFixture({ areaName, fixtureId: newFix.id });
    setSelectedDoorId(null);
    setSelectedLabelId(null);
    return newFix.id;
  };

  const handleUpdateFixture = (
    areaName: string,
    fixtureId: string,
    updates: Partial<FloorMapFixture>,
    recordUndo = false
  ) => {
    const coord = zoneCoords[areaName];
    if (!coord) return;
    const nextFixtures = (coord.fixtures || []).map((f) =>
      f.id === fixtureId ? { ...f, ...updates } : f
    );
    applyZoneUpdate(areaName, { fixtures: nextFixtures }, recordUndo);
  };

  const handleDeleteFixture = (areaName: string, fixtureId: string) => {
    const coord = zoneCoords[areaName];
    if (!coord) return;
    const nextFixtures = (coord.fixtures || []).filter((f) => f.id !== fixtureId);
    applyZoneUpdate(areaName, { fixtures: nextFixtures }, true);
    if (selectedFixture?.fixtureId === fixtureId) setSelectedFixture(null);
  };

  // Unified Multi-Touch Pinch/Pan & Edit Pointer State Machine
  const beginPinchFromActivePointers = () => {
    const pts = Array.from(activePointersRef.current.values());
    if (pts.length < 2) return;
    const [p1, p2] = pts;
    const midX = (p1.x + p2.x) / 2;
    const midY = (p1.y + p2.y) / 2;
    const d = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    interactionRef.current = {
      mode: 'pinch',
      lastMidX: midX,
      lastMidY: midY,
      lastDist: d,
    };
  };

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const el = viewportRef.current;
    if (!el) return;
    cancelCameraAnimation();

    const rect = el.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported
    }

    activePointersRef.current.set(e.pointerId, {
      x: localX,
      y: localY,
      pointerType: e.pointerType,
    });

    if (activePointersRef.current.size >= 2) {
      cancelGestureSnapshot();
      beginPinchFromActivePointers();
      return;
    }

    const targetEl = e.target as Element | null;
    const handleEl = targetEl?.closest('[data-resize-handle]') as Element | null;
    const doorEl = targetEl?.closest('[data-door-id]') as Element | null;
    const labelEl = targetEl?.closest('[data-label-id]') as Element | null;
    const fixtureEl = targetEl?.closest('[data-fixture-id]') as Element | null;
    const zoneEl = targetEl?.closest('[data-zone-area]') as Element | null;

    if (editMode && canCustomizeMap) {
      // Strict Single-Layer Edit Mode ("Edit One Thing at a Time")
      if (editLayer === 'rooms') {
        if (handleEl) {
          const handle = handleEl.getAttribute('data-resize-handle') as ResizeHandle | null;
          const areaName = handleEl.getAttribute('data-handle-area');
          if (handle && areaName && zoneCoords[areaName]) {
            setSelectedZone(areaName);
            setSelectedDoorId(null);
            setSelectedFixture(null);
            const startCoord = zoneCoords[areaName];
            beginGestureSnapshot();
            interactionRef.current = {
              mode: 'resize_zone',
              pointerId: e.pointerId,
              handle,
              areaName,
              startCoord,
              moved: false,
            };
            return;
          }
        }

        if (zoneEl) {
          const areaName = zoneEl.getAttribute('data-zone-area');
          if (areaName && zoneCoords[areaName]) {
            setSelectedZone(areaName);
            setSelectedDoorId(null);
            setSelectedFixture(null);
            setSelectedLabelId(null);
            const startCoord = zoneCoords[areaName];
            const worldPt = clientToWorld(e.clientX, e.clientY);
            beginGestureSnapshot();
            interactionRef.current = {
              mode: 'move_zone',
              pointerId: e.pointerId,
              areaName,
              startClientX: e.clientX,
              startClientY: e.clientY,
              grabOffsetX: worldPt.x - startCoord.x,
              grabOffsetY: worldPt.y - startCoord.y,
              startCoord,
              moved: false,
            };
            return;
          }
        }
      } else if (editLayer === 'doors') {
        if (doorEl) {
          const doorId = doorEl.getAttribute('data-door-id');
          const doorObj = doorId ? doors.find((d) => d.id === doorId) : null;
          if (doorObj) {
            setSelectedDoorId(doorObj.id);
            setSelectedFixture(null);
            setSelectedLabelId(null);
            const worldPt = clientToWorld(e.clientX, e.clientY);
            beginGestureSnapshot();
            interactionRef.current = {
              mode: 'move_door',
              pointerId: e.pointerId,
              doorId: doorObj.id,
              startClientX: e.clientX,
              startClientY: e.clientY,
              grabOffsetX: worldPt.x - doorObj.x,
              grabOffsetY: worldPt.y - doorObj.y,
              moved: false,
            };
            return;
          }
        }
      } else if (editLayer === 'labels') {
        if (labelEl) {
          const labelId = labelEl.getAttribute('data-label-id');
          const areaName = labelEl.getAttribute('data-label-area');
          if (labelId && areaName && zoneCoords[areaName]) {
            const coord = zoneCoords[areaName];
            const labelsList = getZoneLabelPlacements(coord);
            const lblObj = labelsList.find((l) => l.id === labelId);
            if (lblObj) {
              setSelectedZone(areaName);
              setSelectedLabelId(labelId);
              setSelectedDoorId(null);
              setSelectedFixture(null);
              const worldPt = clientToWorld(e.clientX, e.clientY);
              beginGestureSnapshot();
              interactionRef.current = {
                mode: 'move_label',
                pointerId: e.pointerId,
                areaName,
                labelId,
                startClientX: e.clientX,
                startClientY: e.clientY,
                grabOffsetX: worldPt.x - (coord.x + lblObj.offsetX),
                grabOffsetY: worldPt.y - (coord.y + lblObj.offsetY),
                moved: false,
              };
              return;
            }
          }
        }
      } else if (editLayer === 'fixtures') {
        if (zoneEl) {
          const areaName = zoneEl.getAttribute('data-zone-area');
          if (areaName && zoneCoords[areaName]) {
            interactionRef.current = {
              mode: 'tap_open_popout',
              pointerId: e.pointerId,
              areaName,
              startX: localX,
              startY: localY,
              moved: false,
            };
            return;
          }
        }
      }

      // Empty map space in Edit Mode: mouse pans for desktop convenience; touch uses 2 fingers
      if (e.pointerType === 'mouse') {
        interactionRef.current = {
          mode: 'pan',
          pointerId: e.pointerId,
          startX: localX,
          startY: localY,
          lastX: localX,
          lastY: localY,
          moved: false,
          tappedZone: null,
          tappedFixture: null,
        };
      } else {
        interactionRef.current = null;
      }
      return;
    }

    // View Mode: 1-finger drag pans anywhere; single-tap focuses room at 120%; double-tap opens pop-out
    const tappedFixtureId = fixtureEl?.getAttribute('data-fixture-id');
    const tappedFixtureArea = fixtureEl?.getAttribute('data-fixture-area');
    const tappedZone =
      tappedFixtureArea || zoneEl?.getAttribute('data-zone-area') || null;
    interactionRef.current = {
      mode: 'pan',
      pointerId: e.pointerId,
      startX: localX,
      startY: localY,
      lastX: localX,
      lastY: localY,
      moved: false,
      tappedZone,
      tappedFixture:
        tappedFixtureId && tappedFixtureArea
          ? { areaName: tappedFixtureArea, fixtureId: tappedFixtureId }
          : null,
    };
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = viewportRef.current;
    if (!el || !activePointersRef.current.has(e.pointerId)) return;

    const rect = el.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    const prevPointer = activePointersRef.current.get(e.pointerId)!;
    activePointersRef.current.set(e.pointerId, {
      ...prevPointer,
      x: localX,
      y: localY,
    });

    const active = interactionRef.current;
    if (!active) return;

    if (active.mode === 'pinch' && activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const [p1, p2] = pts;
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      const currDist = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const scaleRatio = currDist / active.lastDist;

      updateCamera((prev) => {
        const nextScale = clampScale(prev.scale * scaleRatio);
        const worldMidX = (active.lastMidX - prev.tx) / prev.scale;
        const worldMidY = (active.lastMidY - prev.ty) / prev.scale;
        return {
          scale: nextScale,
          tx: midX - worldMidX * nextScale,
          ty: midY - worldMidY * nextScale,
        };
      });

      active.lastMidX = midX;
      active.lastMidY = midY;
      active.lastDist = currDist;
      return;
    }

    if (active.mode === 'pan' && active.pointerId === e.pointerId) {
      const totalDist = Math.hypot(localX - active.startX, localY - active.startY);
      if (!active.moved && totalDist > 5) {
        active.moved = true;
      }
      if (active.moved) {
        const dx = localX - active.lastX;
        const dy = localY - active.lastY;
        updateCamera((prev) => ({
          ...prev,
          tx: prev.tx + dx,
          ty: prev.ty + dy,
        }));
      }
      active.lastX = localX;
      active.lastY = localY;
      return;
    }

    if (active.mode === 'tap_open_popout' && active.pointerId === e.pointerId) {
      if (Math.hypot(localX - active.startX, localY - active.startY) > 7) {
        active.moved = true;
      }
      return;
    }

    if (!editMode || !canCustomizeMap) return;

    if (active.mode === 'move_door' && active.pointerId === e.pointerId) {
      if (!active.moved) {
        if (Math.hypot(e.clientX - active.startClientX, e.clientY - active.startClientY) < 3) return;
        active.moved = true;
        commitGestureSnapshot();
      }
      const pt = clientToWorld(e.clientX, e.clientY);
      const nextX = Math.max(WORLD_MIN_COORD, Math.min(WORLD_MAX_COORD, snap2(pt.x - active.grabOffsetX)));
      const nextY = Math.max(WORLD_MIN_COORD, Math.min(WORLD_MAX_COORD, snap2(pt.y - active.grabOffsetY)));
      handleUpdateDoor(active.doorId, { x: nextX, y: nextY });
      return;
    }

    if (active.mode === 'move_label' && active.pointerId === e.pointerId) {
      if (!active.moved) {
        if (Math.hypot(e.clientX - active.startClientX, e.clientY - active.startClientY) < 3) return;
        active.moved = true;
        commitGestureSnapshot();
      }
      const coord = zoneCoords[active.areaName];
      if (!coord) return;
      const pt = clientToWorld(e.clientX, e.clientY);
      const nextOffsetX = Math.max(
        6,
        Math.min(coord.w - 6, snap2(pt.x - active.grabOffsetX - coord.x))
      );
      const nextOffsetY = Math.max(
        6,
        Math.min(coord.h - 6, snap2(pt.y - active.grabOffsetY - coord.y))
      );
      handleUpdateLabel(active.areaName, active.labelId, {
        offsetX: nextOffsetX,
        offsetY: nextOffsetY,
      });
      return;
    }

    if (active.mode === 'move_zone' && active.pointerId === e.pointerId) {
      if (!active.moved) {
        const movedPx = Math.hypot(
          e.clientX - active.startClientX,
          e.clientY - active.startClientY
        );
        if (movedPx < 3) return;
        active.moved = true;
        commitGestureSnapshot();
      }
      const pt = clientToWorld(e.clientX, e.clientY);
      const snappedX = Math.max(
        WORLD_MIN_COORD,
        Math.min(WORLD_MAX_COORD - active.startCoord.w, snap5(pt.x - active.grabOffsetX))
      );
      const snappedY = Math.max(
        WORLD_MIN_COORD,
        Math.min(WORLD_MAX_COORD - active.startCoord.h, snap5(pt.y - active.grabOffsetY))
      );
      applyZoneUpdate(active.areaName, { x: snappedX, y: snappedY });
      return;
    }

    if (active.mode === 'resize_zone' && active.pointerId === e.pointerId) {
      if (!active.moved) {
        active.moved = true;
        commitGestureSnapshot();
      }
      const pt = clientToWorld(e.clientX, e.clientY);
      const start = active.startCoord;
      const shape: ZoneShapeType = start.shape || 'rect';
      const { minW, minH } = getMinZoneSize(shape);

      if (active.handle === 'wall') {
        const current = zoneCoords[active.areaName] || start;
        const spec = getWallHandleSpec(current);
        const maxT = getMaxWallThickness(current);
        const rawT = spec.measureThickness(pt, current);
        const nextWall = Math.max(12, Math.min(maxT, Math.round(rawT / 2) * 2));
        applyZoneUpdate(active.areaName, { uArmThickness: nextWall });
        return;
      }

      const sx = snap5(pt.x);
      const sy = snap5(pt.y);
      const anchorRight = start.x + start.w;
      const anchorBottom = start.y + start.h;

      let nextX = start.x;
      let nextY = start.y;
      let nextW = start.w;
      let nextH = start.h;

      const h = active.handle;
      if (h === 'w' || h === 'nw' || h === 'sw') {
        nextX = Math.max(WORLD_MIN_COORD, Math.min(anchorRight - minW, sx));
        nextW = anchorRight - nextX;
      }
      if (h === 'e' || h === 'ne' || h === 'se') {
        nextW = Math.max(minW, Math.min(WORLD_MAX_COORD - start.x, sx - start.x));
      }
      if (h === 'n' || h === 'nw' || h === 'ne') {
        nextY = Math.max(WORLD_MIN_COORD, Math.min(anchorBottom - minH, sy));
        nextH = anchorBottom - nextY;
      }
      if (h === 's' || h === 'sw' || h === 'se') {
        nextH = Math.max(minH, Math.min(WORLD_MAX_COORD - start.y, sy - start.y));
      }

      applyZoneUpdate(active.areaName, {
        x: nextX,
        y: nextY,
        w: nextW,
        h: nextH,
      });
    }
  };

  const handleViewportPointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = viewportRef.current;
    if (el && el.hasPointerCapture(e.pointerId)) {
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
    }

    const active = interactionRef.current;
    activePointersRef.current.delete(e.pointerId);
    cancelGestureSnapshot();

    if (
      active?.mode === 'tap_open_popout' &&
      active.pointerId === e.pointerId &&
      !active.moved
    ) {
      setSelectedZone(active.areaName);
      setPopoutRoom({ areaName: active.areaName, mode: 'edit' });
    }

    if (active?.mode === 'pan' && active.pointerId === e.pointerId && !active.moved) {
      if (!editMode) {
        if (active.tappedZone) {
          const now = Date.now();
          const lastTap = lastRoomTapRef.current;
          if (
            lastTap &&
            lastTap.areaName === active.tappedZone &&
            now - lastTap.timestamp <= DOUBLE_TAP_WINDOW_MS
          ) {
            // Double tap / double click opens full-screen Room Pop-Out in View Mode!
            lastRoomTapRef.current = null;
            setSelectedZone(active.tappedZone);
            setPopoutRoom({ areaName: active.tappedZone, mode: 'view' });
          } else {
            // Single tap selects and fits the entire room cleanly inside the viewport
            lastRoomTapRef.current = { areaName: active.tappedZone, timestamp: now };
            setSelectedZone(active.tappedZone);
            setSelectedFixture(active.tappedFixture || null);
            focusZoneInView(active.tappedZone);
          }
        }
      } else if (!active.tappedZone) {
        if (editLayer === 'rooms') setSelectedZone(null);
        if (editLayer === 'doors') setSelectedDoorId(null);
        if (editLayer === 'labels') setSelectedLabelId(null);
      }
    }

    if (activePointersRef.current.size >= 2) {
      beginPinchFromActivePointers();
      return;
    }

    if (activePointersRef.current.size === 1) {
      if (active?.mode === 'pinch') {
        if (!editMode) {
          const [remainingId, remainingPt] = Array.from(activePointersRef.current.entries())[0];
          interactionRef.current = {
            mode: 'pan',
            pointerId: remainingId,
            startX: remainingPt.x,
            startY: remainingPt.y,
            lastX: remainingPt.x,
            lastY: remainingPt.y,
            moved: true,
            tappedZone: null,
            tappedFixture: null,
          };
        } else {
          interactionRef.current = { mode: 'pinch_cooldown' };
        }
        return;
      }
    }

    interactionRef.current = null;
  };

  const handleNudgeZone = (areaName: string, dx: number, dy: number) => {
    const current = zoneCoords[areaName];
    if (!current) return;
    applyZoneUpdate(
      areaName,
      {
        x: Math.max(WORLD_MIN_COORD, Math.min(WORLD_MAX_COORD - current.w, current.x + dx)),
        y: Math.max(WORLD_MIN_COORD, Math.min(WORLD_MAX_COORD - current.h, current.y + dy)),
      },
      true
    );
  };

  const handleAddZone = (e: React.FormEvent) => {
    e.preventDefault();
    setZoneError(null);
    const clean = newZoneName.trim();
    if (!clean) return;

    if (zoneCoords[clean]) {
      setZoneError(`A zone named "${clean}" already exists on the map.`);
      return;
    }

    // Only register as a standalone inventory area when NOT linked as a sub-room (e.g. Control Room)
    if (!newZoneParentArea) {
      const added = addHierarchyOption('areas', clean);
      if (!added.success && !areas.some((a) => a.toLowerCase() === clean.toLowerCase())) {
        setZoneError(added.error || 'Could not add zone.');
        return;
      }
    }

    recordDiscreteUndo();

    const parentCoord = newZoneParentArea ? zoneCoords[newZoneParentArea] : null;
    const existingCount = Object.keys(zoneCoords).length;
    const col = existingCount % 3;
    const row = Math.floor(existingCount / 3);

    const spawnX = parentCoord ? parentCoord.x + parentCoord.w + 4 : 40 + col * 180;
    const spawnY = parentCoord ? parentCoord.y : 440 + row * 85;
    const spawnW = parentCoord ? 85 : 165;
    const spawnH = parentCoord ? parentCoord.h : 70;

    setFloorMapLayout((prev) => ({
      ...prev,
      [clean]: {
        x: spawnX,
        y: spawnY,
        w: spawnW,
        h: spawnH,
        shortLabel: clean.slice(0, 22),
        color: parentCoord ? parentCoord.color : '#DBEAFE',
        shape: 'rect',
        rotation: 0,
        uArmThickness: 24,
        hidden: false,
        boxAligned: true,
        ...(newZoneParentArea ? { parentArea: newZoneParentArea } : {}),
      },
    }));

    // Auto-place a doorless open doorway bridging a newly created sub-room to its parent Lab!
    if (parentCoord && newZoneParentArea) {
      const openingDoor: FloorMapDoor = {
        id: makeId('door'),
        kind: 'opening',
        x: snap2(parentCoord.x + parentCoord.w + 2),
        y: snap2(parentCoord.y + parentCoord.h / 2),
        width: Math.min(34, Math.max(20, Math.round(parentCoord.h * 0.45))),
        rotation: 90,
        routable: true,
        zoneA: newZoneParentArea,
        zoneB: clean,
      };
      updateDoors((prev) => [...prev, openingDoor]);
    }

    setNewZoneName('');
    setNewZoneParentArea('');
    setSelectedZone(clean);
    setSelectedDoorId(null);
    setSelectedFixture(null);
    setSelectedLabelId(null);
  };

  const handleRemoveZone = (areaName: string) => {
    recordDiscreteUndo();
    const isDefaultZone = Boolean(DEFAULT_ZONE_LAYOUT[areaName]);
    const isSubRoom = Boolean(zoneCoords[areaName]?.parentArea);
    setFloorMapLayout((prev) => {
      const next = { ...(prev as Record<string, EditableZoneCoord>) };
      if (isDefaultZone) {
        next[areaName] = {
          ...DEFAULT_ZONE_LAYOUT[areaName],
          ...(next[areaName] || {}),
          hidden: true,
        };
      } else {
        delete next[areaName];
      }
      return next as Record<string, FloorMapZoneLayout>;
    });

    if (!isDefaultZone && !isSubRoom) {
      removeHierarchyOption('areas', areaName);
    }

    if (selectedZone === areaName) {
      setSelectedZone(null);
      setSelectedLabelId(null);
      setSelectedFixture(null);
    }
    if (startArea === areaName) {
      setStartArea('');
    }
  };

  const handleRotateZone = (areaName: string, nextDeg?: FloorMapRotationDeg) => {
    const current = zoneCoords[areaName];
    if (!current) return;
    const rotations: FloorMapRotationDeg[] = [0, 90, 180, 270];
    const oldRotation: FloorMapRotationDeg = current.rotation || 0;
    const currentIdx = rotations.indexOf(oldRotation);
    const resolved =
      nextDeg !== undefined ? nextDeg : rotations[(currentIdx + 1) % rotations.length];

    const quarterTurnDelta = Math.abs(resolved - oldRotation) % 180 === 90;
    if (quarterTurnDelta) {
      const cx = current.x + current.w / 2;
      const cy = current.y + current.h / 2;
      const nextW = current.h;
      const nextH = current.w;
      const nextX = Math.max(WORLD_MIN_COORD, snap5(cx - nextW / 2));
      const nextY = Math.max(WORLD_MIN_COORD, snap5(cy - nextH / 2));
      applyZoneUpdate(
        areaName,
        {
          x: nextX,
          y: nextY,
          w: nextW,
          h: nextH,
          rotation: resolved,
        },
        true
      );
    } else {
      applyZoneUpdate(areaName, { rotation: resolved }, true);
    }
  };

  const handleResetAllZones = () => {
    recordDiscreteUndo();
    setFloorMapLayout({});
    setSelectedDoorId(null);
    setSelectedFixture(null);
    setSelectedLabelId(null);
    setZoneError(null);
    setTimeout(() => fitMapToViewport(true), 60);
  };

  const handleAddToPickList = (catalogNo: string) => {
    if (!startArea) {
      setPendingPickCatalog(catalogNo);
      setShowStartPickerModal(true);
      setPickQuery('');
      return;
    }
    setPickCatalogs((prev) => (prev.includes(catalogNo) ? prev : [...prev, catalogNo]));
    setPickQuery('');
  };

  const handleConfirmStartArea = (chosenRoom: string) => {
    setStartArea(chosenRoom);
    if (pendingPickCatalog) {
      setPickCatalogs((prev) =>
        prev.includes(pendingPickCatalog) ? prev : [...prev, pendingPickCatalog]
      );
      setPendingPickCatalog(null);
    }
    setShowStartPickerModal(false);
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
        area: s.displayLabel,
        items: s.items,
      })),
    };
    navigator.clipboard?.writeText(JSON.stringify(payload, null, 2));
    setCopiedRoute(true);
    setTimeout(() => setCopiedRoute(false), 2200);
  };

  const activeEditorCoord =
    selectedZone && zoneCoords[selectedZone] ? zoneCoords[selectedZone] : null;
  const activeShape: ZoneShapeType = activeEditorCoord?.shape || 'rect';
  const activeRotation: FloorMapRotationDeg = activeEditorCoord?.rotation || 0;
  const activeZoneLabels = activeEditorCoord ? getZoneLabelPlacements(activeEditorCoord) : [];
  const activeSelectedLabel =
    activeZoneLabels.find((l) => l.id === selectedLabelId) || null;
  const activeDoor = selectedDoorId ? doors.find((d) => d.id === selectedDoorId) || null : null;
  const activeFixtureObj =
    selectedFixture && zoneCoords[selectedFixture.areaName]
      ? (zoneCoords[selectedFixture.areaName].fixtures || []).find(
          (f) => f.id === selectedFixture.fixtureId
        ) || null
      : null;

  const autoShorthand = activeEditorCoord
    ? deriveSmartShorthand(activeEditorCoord.shortLabel || selectedZone || '')
    : { shortCode: '', microCode: '' };

  // Progressive interior fixture opacity: hidden when zoomed out, smoothly reveals when zooming in or editing
  const fixtureOpacity = editMode
    ? 1
    : Math.max(0, Math.min(1, (camera.scale - 0.95) / 0.35));

  const invScale = Math.max(0.42, Math.min(1.5, 1 / camera.scale));

  // Primary inventory areas for parent-room linking dropdown
  const primaryInventoryAreas = useMemo(() => {
    const set = new Set<string>(areas);
    Object.entries(zoneCoords).forEach(([name, c]) => {
      if (!c.parentArea) set.add(name);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [areas, zoneCoords]);

  const allRouteDots = useMemo(() => {
    const dots: {
      key: string;
      mapZone: string;
      x: number;
      y: number;
      reachable: boolean;
      alternate?: boolean;
      label: string;
    }[] = [];
    routePlan.orderedStops.forEach((stop) => {
      stop.items.forEach((item, idx) => {
        const angle = (idx * Math.PI * 2) / Math.max(1, stop.items.length);
        const spread = stop.items.length > 1 ? 6 : 0;
        dots.push({
          key: `reach_${item.catalogNo}`,
          mapZone: stop.mapZone,
          x: item.point.x + Math.cos(angle) * spread,
          y: item.point.y + Math.sin(angle) * spread,
          reachable: true,
          alternate: false,
          label: item.catalogNo,
        });
      });
    });
    routePlan.unreachableStops.forEach((stop) => {
      stop.items.forEach((item, idx) => {
        const angle = (idx * Math.PI * 2) / Math.max(1, stop.items.length);
        const spread = stop.items.length > 1 ? 6 : 0;
        dots.push({
          key: `unreach_${item.catalogNo}`,
          mapZone: stop.mapZone,
          x: item.point.x + Math.cos(angle) * spread,
          y: item.point.y + Math.sin(angle) * spread,
          reachable: false,
          alternate: false,
          label: item.catalogNo,
        });
      });
    });
    (routePlan.alternateDots || []).forEach((alt, idx) => {
      dots.push({
        key: `alt_${alt.catalogNo}_${alt.mapZone}_${alt.fixtureId || idx}`,
        mapZone: alt.mapZone,
        x: alt.point.x,
        y: alt.point.y,
        reachable: true,
        alternate: true,
        label: alt.catalogNo,
      });
    });
    return dots;
  }, [routePlan]);

  // Supplies & pull-route dots scoped to the currently open Full-Screen Room Pop-Out (includes all visible locations)
  const popoutRoomSupplies = useMemo(() => {
    if (!popoutRoom) return [];
    const coord = zoneCoords[popoutRoom.areaName];
    if (!coord) return [];
    const effectiveInventoryArea = coord.parentArea || popoutRoom.areaName;
    const areaLower = effectiveInventoryArea.trim().toLowerCase();

    const items: {
      locationId: string;
      supply: (typeof supplies)[number];
      address: string;
      fixtureId: string | undefined;
      otherAddresses: string[];
    }[] = [];

    locations.forEach((loc) => {
      if (!loc.active || loc.area.trim().toLowerCase() !== areaLower) return;
      const supply = findVisibleSupply(loc.catalogNo);
      if (!supply) return;
      const resolved = resolveLocationOnBlueprint({
        area: loc.area,
        assetName: loc.asset,
        zoneCoords,
      });
      const fixtureId =
        resolved?.mapZone === popoutRoom.areaName ? resolved.fixture?.id : undefined;
      const siblingLocs = getActiveLocationsForCatalog(supply.catalogNo);
      const otherAddresses = Array.from(
        new Set(
          siblingLocs
            .filter((other) => other.id !== loc.id)
            .map((other) => formatDynamicAddress(other))
        )
      );
      items.push({
        locationId: loc.id,
        supply,
        address: formatDynamicAddress(loc),
        fixtureId,
        otherAddresses,
      });
    });

    return items;
  }, [popoutRoom, zoneCoords, locations, findVisibleSupply, getActiveLocationsForCatalog]);

  const popoutRouteDots = useMemo(() => {
    if (!popoutRoom) return [];
    return allRouteDots
      .filter((d) => d.mapZone === popoutRoom.areaName)
      .map(({ key, x, y, reachable, alternate, label }) => ({
        key,
        x,
        y,
        reachable,
        alternate,
        label,
      }));
  }, [popoutRoom, allRouteDots]);

  const editLayerMeta: Record<EditLayer, { label: string; lockHint: string; mapHint: string }> = {
    rooms: {
      label: 'Rooms',
      lockHint: 'Only rooms can be moved or resized — Doors, Labels & Carts locked',
      mapHint: 'Editing Rooms Only • Drag rooms or blue/dark/amber handles',
    },
    doors: {
      label: 'Doors',
      lockHint: 'Only doors & openings can be selected or moved — Rooms, Labels & Carts locked',
      mapHint: 'Editing Doors Only • Drag or tap doorways • Red X = No-Route',
    },
    labels: {
      label: 'Labels',
      lockHint: 'Only room & corridor names can be moved or rotated — Rooms, Doors & Carts locked',
      mapHint: 'Editing Labels Only • Drag any room name directly on the map',
    },
    fixtures: {
      label: 'Carts & Racks',
      lockHint: 'Tap any room to open the Full-Screen Room Editor for carts, racks & aisles',
      mapHint: 'Carts & Racks Mode • Tap any room to open full-screen interior editor',
    },
  };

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
              {editMode
                ? `1 finger: ${editLayerMeta[editLayer].label.toLowerCase()} only • 2 fingers: pan & pinch-zoom`
                : 'Single tap room to focus (120%) • Double tap to open full-screen • Drag to pan • Pinch to zoom'}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {editMode && canCustomizeMap && (
              <div className="inline-flex items-center rounded-xl border border-gray-200 bg-slate-50 p-0.5 shadow-2xs">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={undoCount === 0}
                  title="Undo last edit (Ctrl+Z)"
                  className="px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 text-gray-700 hover:bg-white hover:text-[#0078D4] disabled:opacity-40 disabled:pointer-events-none transition"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Undo</span>
                </button>
                <div className="w-px h-4 bg-gray-200 mx-0.5" />
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={redoCount === 0}
                  title="Redo edit (Ctrl+Y)"
                  className="px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 text-gray-700 hover:bg-white hover:text-[#0078D4] disabled:opacity-40 disabled:pointer-events-none transition"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                  <span>Redo</span>
                </button>
              </div>
            )}

            {canCustomizeMap && (
              <button
                type="button"
                onClick={() => {
                  setEditMode((prev) => !prev);
                  setPopoutRoom(null);
                  setSelectedDoorId(null);
                  setSelectedLabelId(null);
                  setSelectedFixture(null);
                }}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition ${
                  editMode
                    ? 'bg-[#0078D4] text-white border-[#0078D4] shadow-2xs'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                }`}
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>{editMode ? 'Done Editing' : 'Edit Layout'}</span>
              </button>
            )}

            {routePlan.orderedStops.length > 0 && !editMode && (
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
        </div>

        {/* Layout Builder Controls when Edit Mode is active */}
        {editMode && canCustomizeMap && (
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-blue-200/90 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-extrabold text-gray-900 flex items-center gap-1.5">
                <Move className="w-4 h-4 text-[#0078D4]" />
                <span>Floor Plan Blueprint Builder</span>
              </span>
              <button
                type="button"
                onClick={handleResetAllZones}
                className="text-[11px] font-bold text-gray-600 hover:text-red-600 flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset Default Map</span>
              </button>
            </div>

            {/* Strict Single-Layer Edit Mode Switcher ("Edit One Thing at a Time") */}
            <div className="space-y-1.5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-white p-1 rounded-xl border border-gray-200">
                {(
                  [
                    { id: 'rooms', label: 'Rooms', icon: Square },
                    { id: 'doors', label: 'Doors', icon: DoorOpen },
                    { id: 'labels', label: 'Labels', icon: Tag },
                    { id: 'fixtures', label: 'Carts & Racks', icon: LayoutGrid },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = editLayer === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => switchEditLayer(tab.id)}
                      className={`px-2.5 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                        active
                          ? 'bg-[#0078D4] text-white shadow-2xs'
                          : 'text-gray-700 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 px-1">
                <Lock className="w-3 h-3 text-[#0078D4] shrink-0" />
                <span>{editLayerMeta[editLayer].lockHint}</span>
              </div>
            </div>

            {/* LAYER 1 PANEL: ROOMS */}
            {editLayer === 'rooms' && (
              <div className="space-y-3">
                {/* Add Room / Linked Sub-Room (e.g., Control Room) */}
                <form onSubmit={handleAddZone} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <input
                    type="text"
                    value={newZoneName}
                    onChange={(e) => setNewZoneName(e.target.value)}
                    placeholder="Add room or sub-room (e.g., Lab 2 Control, Hybrid OR)..."
                    className="sm:col-span-6 px-3 py-1.5 bg-white border border-gray-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                  />
                  <select
                    value={newZoneParentArea}
                    onChange={(e) => setNewZoneParentArea(e.target.value)}
                    aria-label="Optional parent inventory area"
                    className="sm:col-span-4 px-2.5 py-1.5 bg-white border border-gray-200 rounded-xl text-xs font-semibold text-gray-700"
                  >
                    <option value="">Standalone Area</option>
                    {primaryInventoryAreas.map((areaName) => (
                      <option key={areaName} value={areaName}>
                        Sub-room of: {areaName}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="sm:col-span-2 px-3 py-1.5 bg-[#0078D4] hover:bg-[#106EBE] text-white font-bold rounded-xl flex items-center justify-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Zone</span>
                  </button>
                </form>
                {zoneError && <p className="text-[11px] font-semibold text-red-600">{zoneError}</p>}

                {activeEditorCoord && selectedZone ? (
                  <div className="p-3 rounded-xl bg-white border border-gray-200/90 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-extrabold text-gray-900">
                        Editing Room: <span className="text-[#0078D4]">{selectedZone}</span>
                        {activeEditorCoord.parentArea && (
                          <span className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                            Sub-room of {activeEditorCoord.parentArea}
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-2 flex-wrap">
                        <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-[11px] font-bold">
                          {(
                            [
                              { id: 'rect', label: 'Rect' },
                              { id: 'u_shape', label: 'U-Shape' },
                              { id: 'l_shape', label: 'L-Shape' },
                            ] as { id: ZoneShapeType; label: string }[]
                          ).map((sOpt) => (
                            <button
                              key={sOpt.id}
                              type="button"
                              onClick={() => {
                                applyZoneUpdate(
                                  selectedZone,
                                  {
                                    shape: sOpt.id,
                                    uArmThickness: activeEditorCoord.uArmThickness ?? 24,
                                  },
                                  true
                                );
                              }}
                              className={`px-2.5 py-0.5 rounded-md transition ${
                                activeShape === sOpt.id
                                  ? 'bg-white text-gray-900 shadow-2xs'
                                  : 'text-gray-600'
                              }`}
                            >
                              {sOpt.label}
                            </button>
                          ))}
                        </div>

                        {(activeShape === 'u_shape' || activeShape === 'l_shape') && (
                          <div className="inline-flex items-center gap-1">
                            <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-[10px] font-bold">
                              {([0, 90, 180, 270] as FloorMapRotationDeg[]).map((deg) => (
                                <button
                                  key={deg}
                                  type="button"
                                  onClick={() => handleRotateZone(selectedZone, deg)}
                                  className={`px-2 py-0.5 rounded-md transition ${
                                    activeRotation === deg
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
                              onClick={() => handleRotateZone(selectedZone)}
                              title="Rotate 90° clockwise"
                              className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#0078D4] border border-blue-200 text-[11px] font-bold flex items-center gap-1 transition"
                            >
                              <RotateCw className="w-3 h-3" />
                              <span>+90°</span>
                            </button>
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            setPopoutRoom({ areaName: selectedZone, mode: 'edit' })
                          }
                          className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-bold flex items-center gap-1 transition"
                        >
                          <LayoutGrid className="w-3 h-3" />
                          <span>
                            Edit Carts ({(activeEditorCoord.fixtures || []).length})
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleRemoveZone(selectedZone)}
                          className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-[11px] font-bold flex items-center gap-1 transition"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>

                    {/* Parent Link + Dimensions & Coordinates */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      <label className="space-y-1 col-span-2 sm:col-span-1">
                        <span className="text-[10px] font-bold uppercase text-gray-500 block">
                          Parent Area
                        </span>
                        <select
                          value={activeEditorCoord.parentArea || ''}
                          onChange={(e) =>
                            applyZoneUpdate(
                              selectedZone,
                              { parentArea: e.target.value || undefined },
                              true
                            )
                          }
                          className="w-full px-2 py-1 bg-gray-50 border border-gray-200 rounded-lg text-xs font-semibold"
                        >
                          <option value="">None (Primary)</option>
                          {primaryInventoryAreas
                            .filter((a) => a !== selectedZone)
                            .map((a) => (
                              <option key={a} value={a}>
                                {a}
                              </option>
                            ))}
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-gray-500 block">
                          X Pos
                        </span>
                        <BufferedNumberInput
                          ariaLabel="Room X position"
                          min={WORLD_MIN_COORD}
                          max={WORLD_MAX_COORD}
                          value={activeEditorCoord.x}
                          onCommit={(nextX) => {
                            applyZoneUpdate(selectedZone, { x: nextX }, true);
                          }}
                          className="w-full px-2 py-1 bg-gray-50 border border-gray-200 rounded-lg text-xs font-mono focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-gray-500 block">
                          Y Pos
                        </span>
                        <BufferedNumberInput
                          ariaLabel="Room Y position"
                          min={WORLD_MIN_COORD}
                          max={WORLD_MAX_COORD}
                          value={activeEditorCoord.y}
                          onCommit={(nextY) => {
                            applyZoneUpdate(selectedZone, { y: nextY }, true);
                          }}
                          className="w-full px-2 py-1 bg-gray-50 border border-gray-200 rounded-lg text-xs font-mono focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-gray-500 block">
                          Width
                        </span>
                        <BufferedNumberInput
                          ariaLabel="Room width"
                          min={getMinZoneSize(activeShape).minW}
                          max={WORLD_MAX_COORD}
                          value={activeEditorCoord.w}
                          onCommit={(nextW) => {
                            applyZoneUpdate(selectedZone, { w: nextW }, true);
                          }}
                          className="w-full px-2 py-1 bg-gray-50 border border-gray-200 rounded-lg text-xs font-mono focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-gray-500 block">
                          Height
                        </span>
                        <BufferedNumberInput
                          ariaLabel="Room height"
                          min={getMinZoneSize(activeShape).minH}
                          max={WORLD_MAX_COORD}
                          value={activeEditorCoord.h}
                          onCommit={(nextH) => {
                            applyZoneUpdate(selectedZone, { h: nextH }, true);
                          }}
                          className="w-full px-2 py-1 bg-gray-50 border border-gray-200 rounded-lg text-xs font-mono focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                        />
                      </label>
                    </div>

                    {/* Nudge & Wall Width */}
                    <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
                      <div className="inline-flex items-center gap-1">
                        <span className="text-[10px] font-bold uppercase text-gray-500 mr-1">
                          Nudge:
                        </span>
                        <button
                          type="button"
                          onClick={() => handleNudgeZone(selectedZone, -5, 0)}
                          className="p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700"
                          title="Move Left 5px"
                        >
                          <ArrowLeft className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleNudgeZone(selectedZone, 0, -5)}
                          className="p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700"
                          title="Move Up 5px"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleNudgeZone(selectedZone, 0, 5)}
                          className="p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700"
                          title="Move Down 5px"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleNudgeZone(selectedZone, 5, 0)}
                          className="p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700"
                          title="Move Right 5px"
                        >
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>

                      {(activeShape === 'u_shape' || activeShape === 'l_shape') && (
                        <div className="flex items-center gap-2 flex-1 max-w-xs">
                          <span className="text-[10px] font-bold uppercase text-gray-500 shrink-0">
                            Wall Width:
                          </span>
                          <input
                            type="range"
                            min={12}
                            max={getMaxWallThickness(activeEditorCoord)}
                            step={2}
                            value={getClampedWallThickness(activeEditorCoord)}
                            onPointerDown={beginGestureSnapshot}
                            onChange={(e) => {
                              commitGestureSnapshot();
                              applyZoneUpdate(selectedZone, {
                                uArmThickness: Number(e.target.value),
                              });
                            }}
                            onPointerUp={cancelGestureSnapshot}
                            className="flex-1 accent-[#0078D4]"
                          />
                          <span className="font-mono text-[11px] font-bold text-gray-700 shrink-0">
                            {getClampedWallThickness(activeEditorCoord)}px
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Zone Color Swatches */}
                    <div className="flex items-center gap-1.5 flex-wrap pt-1">
                      <span className="text-[10px] font-bold uppercase text-gray-500 mr-1">
                        Zone Color:
                      </span>
                      {ZONE_COLOR_SWATCHES.map((sw) => {
                        const selectedSwatch =
                          activeEditorCoord.color.toLowerCase() === sw.hex.toLowerCase();
                        return (
                          <button
                            key={sw.hex}
                            type="button"
                            title={sw.label}
                            onClick={() => {
                              applyZoneUpdate(selectedZone, { color: sw.hex }, true);
                            }}
                            style={{ backgroundColor: sw.hex }}
                            className={`w-6 h-6 rounded-lg border transition ${
                              selectedSwatch
                                ? 'border-slate-900 ring-2 ring-[#0078D4] scale-105'
                                : 'border-gray-300'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-gray-500">
                    Tap any room on the floor plan below to move, resize any edge/corner, rotate, or change its shape.
                  </p>
                )}
              </div>
            )}

            {/* LAYER 2 PANEL: DOORS & OPENINGS */}
            {editLayer === 'doors' && (
              <div className="space-y-3">
                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  <span className="text-[10px] font-bold uppercase text-gray-500 flex items-center gap-1 mr-1">
                    <DoorOpen className="w-3.5 h-3.5 text-[#0078D4]" />
                    <span>Place Door / Opening:</span>
                  </span>
                  {DOOR_TYPE_META.map((dMeta) => (
                    <button
                      key={dMeta.id}
                      type="button"
                      onClick={() => handleAddDoor(dMeta.id)}
                      className="px-2.5 py-1 rounded-lg bg-white hover:bg-blue-50 text-gray-800 hover:text-[#0078D4] border border-gray-200 hover:border-blue-300 text-[11px] font-bold flex items-center gap-1 transition"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{dMeta.label}</span>
                    </button>
                  ))}
                  {doors.length > 0 && (
                    <span className="text-[10px] font-semibold text-gray-500 ml-auto">
                      {doors.length} doorway{doors.length === 1 ? '' : 's'} placed
                    </span>
                  )}
                </div>

                {activeDoor ? (() => {
                  const detected = detectDoorZones(activeDoor, zoneCoords);
                  return (
                    <div className="p-3 rounded-xl bg-white border border-blue-300/90 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-extrabold text-gray-900 flex items-center gap-1.5">
                          <DoorOpen className="w-4 h-4 text-[#0078D4]" />
                          <span>Editing Door / Opening</span>
                        </span>
                        <div className="flex items-center gap-2 flex-wrap">
                          <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-[11px] font-bold">
                            {DOOR_TYPE_META.map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => handleUpdateDoor(activeDoor.id, { kind: m.id }, true)}
                                className={`px-2 py-0.5 rounded-md transition ${
                                  activeDoor.kind === m.id
                                    ? 'bg-white text-gray-900 shadow-2xs'
                                    : 'text-gray-600'
                                }`}
                              >
                                {m.label}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteDoor(activeDoor.id)}
                            className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-[11px] font-bold flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>

                      {/* Routable vs Sterile No-Route Toggle */}
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateDoor(
                              activeDoor.id,
                              { routable: !activeDoor.routable },
                              true
                            )
                          }
                          className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition ${
                            activeDoor.routable
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                              : 'bg-red-50 border-red-300 text-red-800 hover:bg-red-100'
                          }`}
                        >
                          {activeDoor.routable ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              <span>Routable (Walk-Through Allowed)</span>
                            </>
                          ) : (
                            <>
                              <Ban className="w-3.5 h-3.5 text-red-600" />
                              <span>No-Route (Sterile / Restricted)</span>
                            </>
                          )}
                        </button>

                        <div className="inline-flex items-center gap-1">
                          <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-[10px] font-bold">
                            {([0, 90, 180, 270] as FloorMapRotationDeg[]).map((deg) => (
                              <button
                                key={deg}
                                type="button"
                                onClick={() =>
                                  handleUpdateDoor(activeDoor.id, { rotation: deg }, true)
                                }
                                className={`px-2 py-0.5 rounded-md transition ${
                                  activeDoor.rotation === deg
                                    ? 'bg-[#0078D4] text-white'
                                    : 'text-gray-600'
                                }`}
                              >
                                {deg}°
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateDoor(
                                activeDoor.id,
                                {
                                  rotation: (((activeDoor.rotation || 0) + 90) %
                                    360) as FloorMapRotationDeg,
                                },
                                true
                              )
                            }
                            className="px-2 py-1 rounded-lg bg-blue-50 text-[#0078D4] border border-blue-200 text-[11px] font-bold flex items-center gap-1"
                          >
                            <RotateCw className="w-3 h-3" />
                            <span>+90°</span>
                          </button>
                        </div>
                      </div>

                      {/* Single-Door Hinge Side (Left/Right) & Swing Direction (Out/In) */}
                      {activeDoor.kind === 'single' && (
                        <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-blue-100/80">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold uppercase text-gray-500">
                              Opens From:
                            </span>
                            <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-[11px] font-bold">
                              {(['left', 'right'] as const).map((side) => {
                                const isActive = (activeDoor.hingeSide || 'left') === side;
                                return (
                                  <button
                                    key={side}
                                    type="button"
                                    onClick={() =>
                                      handleUpdateDoor(activeDoor.id, { hingeSide: side }, true)
                                    }
                                    className={`px-2.5 py-1 rounded-md capitalize transition ${
                                      isActive
                                        ? 'bg-[#0078D4] text-white shadow-2xs'
                                        : 'text-gray-600 hover:text-gray-900'
                                    }`}
                                  >
                                    {side}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold uppercase text-gray-500">
                              Swing:
                            </span>
                            <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-[11px] font-bold">
                              {([
                                { id: 'out', label: 'Swing Out' },
                                { id: 'in', label: 'Swing In' },
                              ] as const).map((opt) => {
                                const isActive = (activeDoor.swingDirection || 'out') === opt.id;
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() =>
                                      handleUpdateDoor(
                                        activeDoor.id,
                                        { swingDirection: opt.id },
                                        true
                                      )
                                    }
                                    className={`px-2.5 py-1 rounded-md transition ${
                                      isActive
                                        ? 'bg-[#0078D4] text-white shadow-2xs'
                                        : 'text-gray-600 hover:text-gray-900'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Door Width + Connected Zones */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                        <label className="space-y-1">
                          <span className="text-[10px] font-bold uppercase text-gray-500 block">
                            Door Width ({activeDoor.width}px)
                          </span>
                          <input
                            type="range"
                            min={18}
                            max={84}
                            step={2}
                            value={activeDoor.width}
                            onPointerDown={beginGestureSnapshot}
                            onChange={(e) => {
                              commitGestureSnapshot();
                              handleUpdateDoor(activeDoor.id, { width: Number(e.target.value) });
                            }}
                            onPointerUp={cancelGestureSnapshot}
                            className="w-full accent-[#0078D4]"
                          />
                        </label>

                        <label className="space-y-1">
                          <span className="text-[10px] font-bold uppercase text-gray-500 block">
                            Connects Room A
                          </span>
                          <select
                            value={activeDoor.zoneA || ''}
                            onChange={(e) =>
                              handleUpdateDoor(
                                activeDoor.id,
                                { zoneA: e.target.value || undefined },
                                true
                              )
                            }
                            className="w-full px-2 py-1 bg-gray-50 border border-gray-200 rounded-lg text-xs font-semibold"
                          >
                            <option value="">
                              Auto ({detected.zoneA || 'None detected'})
                            </option>
                            {Object.keys(zoneCoords).map((zName) => (
                              <option key={zName} value={zName}>
                                {zName}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="space-y-1">
                          <span className="text-[10px] font-bold uppercase text-gray-500 block">
                            Connects Room B
                          </span>
                          <select
                            value={activeDoor.zoneB || ''}
                            onChange={(e) =>
                              handleUpdateDoor(
                                activeDoor.id,
                                { zoneB: e.target.value || undefined },
                                true
                              )
                            }
                            className="w-full px-2 py-1 bg-gray-50 border border-gray-200 rounded-lg text-xs font-semibold"
                          >
                            <option value="">
                              Auto ({detected.zoneB || 'None detected'})
                            </option>
                            {Object.keys(zoneCoords).map((zName) => (
                              <option key={zName} value={zName}>
                                {zName}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>
                  );
                })() : (
                  <p className="text-[11px] text-gray-500">
                    Place a new door above, or tap and drag any existing doorway on the map. Rooms, labels, and carts stay locked.
                  </p>
                )}
              </div>
            )}

            {/* LAYER 3 PANEL: LABELS & SHORTHAND */}
            {editLayer === 'labels' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-bold text-gray-700 flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-[#0078D4]" />
                    <span>Select Room Label to Customize:</span>
                  </span>
                  <select
                    value={selectedZone || ''}
                    onChange={(e) => {
                      const zName = e.target.value || null;
                      setSelectedZone(zName);
                      if (zName && zoneCoords[zName]) {
                        const firstLbl = getZoneLabelPlacements(zoneCoords[zName])[0];
                        setSelectedLabelId(firstLbl?.id || null);
                      } else {
                        setSelectedLabelId(null);
                      }
                    }}
                    className="px-2.5 py-1 bg-white border border-gray-200 rounded-lg text-xs font-semibold text-gray-800"
                  >
                    <option value="">Tap any label on map or pick room...</option>
                    {Object.keys(zoneCoords).map((zName) => (
                      <option key={zName} value={zName}>
                        {zName}
                      </option>
                    ))}
                  </select>
                </div>

                {activeEditorCoord && selectedZone ? (
                  <div className="p-3 rounded-xl bg-white border border-blue-200/90 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-gray-500 block">
                          Full Name (Zoomed In)
                        </span>
                        <input
                          type="text"
                          value={activeEditorCoord.shortLabel}
                          onChange={(e) => {
                            applyZoneUpdate(
                              selectedZone,
                              { shortLabel: e.target.value },
                              true
                            );
                          }}
                          className="w-full px-2 py-1 bg-gray-50 border border-gray-200 rounded-lg text-xs font-semibold"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-gray-500 block">
                          Short (Mid Zoom)
                        </span>
                        <input
                          type="text"
                          value={activeEditorCoord.shortCode ?? ''}
                          placeholder={`Auto: ${autoShorthand.shortCode || 'None'}`}
                          onChange={(e) => {
                            applyZoneUpdate(
                              selectedZone,
                              {
                                shortCode: e.target.value === '' ? undefined : e.target.value,
                              },
                              true
                            );
                          }}
                          className="w-full px-2 py-1 bg-gray-50 border border-gray-200 rounded-lg text-xs font-semibold"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-gray-500 block">
                          Micro (Zoomed Out)
                        </span>
                        <input
                          type="text"
                          value={activeEditorCoord.microCode ?? ''}
                          placeholder={`Auto: ${autoShorthand.microCode || 'Hide'}`}
                          onChange={(e) => {
                            applyZoneUpdate(
                              selectedZone,
                              {
                                microCode: e.target.value === '' ? undefined : e.target.value,
                              },
                              true
                            );
                          }}
                          className="w-full px-2 py-1 bg-gray-50 border border-gray-200 rounded-lg text-xs font-semibold"
                        />
                      </label>
                    </div>

                    {/* Multi-Label Placement & Rotation Controls */}
                    <div className="p-2 rounded-lg bg-slate-50 border border-gray-200/80 flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-bold uppercase text-gray-500 flex items-center gap-1">
                          <Tag className="w-3 h-3 text-[#0078D4]" />
                          <span>Instances ({activeZoneLabels.length}):</span>
                        </span>
                        {activeZoneLabels.map((lbl, idx) => (
                          <button
                            key={lbl.id}
                            type="button"
                            onClick={() => setSelectedLabelId(lbl.id)}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition ${
                              selectedLabelId === lbl.id
                                ? 'bg-[#0078D4] text-white border-[#0078D4]'
                                : 'bg-white text-gray-700 border-gray-200 hover:border-blue-300'
                            }`}
                          >
                            #{idx + 1} ({lbl.rotation}°)
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => handleDuplicateLabel(selectedZone)}
                          className="px-2 py-0.5 rounded-md bg-blue-50 hover:bg-blue-100 text-[#0078D4] border border-blue-200 text-[10px] font-bold flex items-center gap-1"
                        >
                          <Copy className="w-3 h-3" />
                          <span>+ Duplicate Label</span>
                        </button>
                      </div>

                      {activeSelectedLabel && (
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="text-[10px] font-bold text-gray-500">Rotate:</span>
                          {([0, 90, 180, 270] as FloorMapRotationDeg[]).map((deg) => (
                            <button
                              key={deg}
                              type="button"
                              onClick={() =>
                                handleUpdateLabel(
                                  selectedZone,
                                  activeSelectedLabel.id,
                                  { rotation: deg },
                                  true
                                )
                              }
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                activeSelectedLabel.rotation === deg
                                  ? 'bg-[#0078D4] text-white'
                                  : 'bg-white border border-gray-200 text-gray-700'
                              }`}
                            >
                              {deg}°
                            </button>
                          ))}
                          {activeZoneLabels.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                handleDeleteLabel(selectedZone, activeSelectedLabel.id)
                              }
                              className="ml-1 px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-gray-500">
                    Tap or drag any room name directly on the floor plan to reposition, rotate, duplicate, or set zoom shorthand.
                  </p>
                )}
              </div>
            )}

            {/* LAYER 4 PANEL: CARTS & RACKS (FULL-SCREEN ROOM POP-OUT LAUNCHER) */}
            {editLayer === 'fixtures' && (
              <div className="p-3 rounded-xl bg-white border border-indigo-200/90 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-extrabold text-gray-900 flex items-center gap-1.5">
                    <LayoutGrid className="w-4 h-4 text-indigo-600" />
                    <span>Full-Screen Room Cart &amp; Rack Editor</span>
                  </span>
                  {selectedZone && zoneCoords[selectedZone] && (
                    <button
                      type="button"
                      onClick={() => setPopoutRoom({ areaName: selectedZone, mode: 'edit' })}
                      className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold flex items-center gap-1.5 transition shadow-2xs"
                    >
                      <Maximize2 className="w-3 h-3" />
                      <span>Open {selectedZone}</span>
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-gray-600">
                  Tap any room directly on the floor plan below—or choose one here—to open it full-screen. Inside the pop-out, room walls, doors, and labels are locked so you can cleanly place, drag, and resize carts, racks, aisles, and cabinets.
                </p>
                <div className="flex items-center gap-1.5 flex-wrap max-h-24 overflow-y-auto pt-0.5">
                  {allZoneEntries.map(([zName, coord]) => {
                    const count = (coord.fixtures || []).length;
                    return (
                      <button
                        key={zName}
                        type="button"
                        onClick={() => {
                          setSelectedZone(zName);
                          setPopoutRoom({ areaName: zName, mode: 'edit' });
                        }}
                        className="px-2.5 py-1 rounded-lg bg-indigo-50/70 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 text-[11px] font-bold transition"
                      >
                        {zName}{' '}
                        <span className="text-indigo-500 font-semibold">({count})</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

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
                <div className="absolute left-0 right-0 top-full mt-1.5 bg-white rounded-xl shadow-2xl border border-gray-200 divide-y divide-gray-100 max-h-72 overflow-y-auto z-40">
                  {searchMatches.map((item) => {
                    const itemLocs = getActiveLocationsForCatalog(item.catalogNo);
                    return (
                      <button
                        key={item.catalogNo}
                        type="button"
                        onClick={() => handleAddToPickList(item.catalogNo)}
                        className="w-full text-left px-3 py-2 hover:bg-blue-50 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-[#0078D4]">
                              {item.catalogNo}
                            </span>
                            {item.isArchived && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                                Archived
                              </span>
                            )}
                            {itemLocs.length > 1 && (
                              <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200">
                                {itemLocs.length} Locations
                              </span>
                            )}
                          </div>
                          <span className="font-semibold text-gray-900 block truncate">
                            {item.description}
                          </span>
                          {itemLocs.length === 0 ? (
                            <div className="text-[10px] text-gray-400">Unmapped location</div>
                          ) : (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {itemLocs.map((loc) => (
                                <span
                                  key={loc.id}
                                  className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200/70 font-medium"
                                >
                                  {formatDynamicAddress(loc)}
                                </span>
                              ))}
                            </div>
                          )}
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
              className={`w-full px-3 py-2.5 rounded-xl text-xs font-bold focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4] ${
                !startArea
                  ? 'bg-amber-50/70 border border-amber-300 text-amber-900'
                  : 'bg-gray-50 border border-gray-200 text-gray-700'
              }`}
            >
              <option value="">Choose starting room...</option>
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

      {/* 2D Interactive Google Maps-Style Architectural Blueprint */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
          <span className="font-bold text-gray-800 flex items-center gap-1.5">
            <MapPin className="w-4 h-4 text-[#0078D4]" />
            <span>Interactive EP / Cath / IR Floor Plan</span>
          </span>
          <span className="text-[11px] text-gray-500">
            {editMode
              ? editLayerMeta[editLayer].mapHint
              : 'Single tap room to fit in view • Double tap room to open full-screen'}
          </span>
        </div>

        {focusedMapTarget && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 flex items-center justify-between gap-3 flex-wrap text-xs">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <MapPin className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-extrabold text-emerald-950">Located Item:</span>
                  <span className="font-mono font-bold text-[#0078D4]">
                    {focusedMapTarget.catalogNo}
                  </span>
                  <span className="font-semibold text-gray-800 truncate">
                    {focusedMapTarget.description}
                  </span>
                </div>
                <div className="text-[11px] font-semibold text-emerald-800 mt-0.5">
                  {focusedMapTarget.address}
                  {!resolvedFocusedTarget && (
                    <span className="text-amber-700 ml-2">
                      (Room &ldquo;{focusedMapTarget.area}&rdquo; is not placed on the floor plan yet)
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {resolvedFocusedTarget && (
                <button
                  type="button"
                  onClick={() =>
                    setPopoutRoom({
                      areaName: resolvedFocusedTarget.mapZone,
                      mode: 'view',
                    })
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] flex items-center gap-1 transition"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Open Room Blueprint</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onClearFocusedMapTarget?.()}
                aria-label="Clear located item pin"
                className="p-1.5 rounded-lg text-emerald-800 hover:bg-emerald-100 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <div className="relative w-full h-[460px] sm:h-[540px] rounded-xl border border-gray-200 bg-slate-50 overflow-hidden">
          <div
            ref={viewportRef}
            onPointerDown={handleViewportPointerDown}
            onPointerMove={handleViewportPointerMove}
            onPointerUp={handleViewportPointerUpOrCancel}
            onPointerCancel={handleViewportPointerUpOrCancel}
            className={`w-full h-full select-none touch-none ${
              editMode ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
            }`}
          >
            <svg className="w-full h-full block">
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

              <g transform={`translate(${camera.tx}, ${camera.ty}) scale(${camera.scale})`}>
                {/* Expansive blueprint background grid */}
                <rect x={-2000} y={-2000} width={5600} height={5600} fill="url(#floorGrid)" />

                {/* Layer 1: Floor Zones (Shapes) */}
                {allZoneEntries.map(([areaName, coord]) => {
                  const isSelected = selectedZone === areaName && !selectedDoorId;
                  const isStart = startArea === areaName;
                  const stopInfo = routePlan.orderedStops.find((s) => s.mapZone === areaName);
                  const shapeType: ZoneShapeType = coord.shape || 'rect';
                  const zoneInteractive =
                    !editMode || editLayer === 'rooms' || editLayer === 'fixtures';
                  const strokeColor = stopInfo
                    ? '#0078D4'
                    : isSelected
                    ? '#0F172A'
                    : isStart
                    ? '#059669'
                    : '#94A3B8';
                  const strokeWidth = stopInfo || isSelected ? 2.4 : 1.5;

                  return (
                    <g
                      key={areaName}
                      data-zone-area={zoneInteractive ? areaName : undefined}
                      className={
                        !zoneInteractive
                          ? 'pointer-events-none'
                          : editMode && editLayer === 'rooms'
                          ? 'cursor-move'
                          : 'cursor-pointer'
                      }
                    >
                      {shapeType === 'u_shape' ? (
                        <path
                          d={buildUShapePath(coord)}
                          fill={coord.color}
                          stroke={strokeColor}
                          strokeWidth={strokeWidth}
                          strokeLinejoin="round"
                        />
                      ) : shapeType === 'l_shape' ? (
                        <path
                          d={buildLShapePath(coord)}
                          fill={coord.color}
                          stroke={strokeColor}
                          strokeWidth={strokeWidth}
                          strokeLinejoin="round"
                        />
                      ) : (
                        <rect
                          x={coord.x}
                          y={coord.y}
                          width={coord.w}
                          height={coord.h}
                          rx={coord.parentArea ? 6 : 10}
                          fill={coord.color}
                          stroke={strokeColor}
                          strokeWidth={strokeWidth}
                          strokeDasharray={coord.parentArea ? '5 3' : undefined}
                        />
                      )}
                    </g>
                  );
                })}

                {/* Layer 2: Interior Blueprint Fixtures (Locked on main map during Edit Mode; edited in Full-Screen Room Pop-Out) */}
                {fixtureOpacity > 0.02 && (
                  <g className={editMode ? 'pointer-events-none' : undefined}>
                    {allZoneEntries.map(([areaName, coord]) =>
                      (coord.fixtures || []).map((fix) => (
                        <FloorMapFixtureSvg
                          key={`${areaName}_${fix.id}`}
                          areaName={areaName}
                          zoneX={coord.x}
                          zoneY={coord.y}
                          fixture={fix}
                          skuCount={skuCountByFixtureKey.get(`${areaName}::${fix.id}`) || 0}
                          isSelected={
                            !editMode &&
                            selectedFixture?.areaName === areaName &&
                            selectedFixture?.fixtureId === fix.id
                          }
                          editMode={false}
                          opacity={fixtureOpacity}
                          invScale={invScale}
                        />
                      ))
                    )}
                  </g>
                )}

                {/* Layer 3: Architectural Doors & Doorless Openings (Editable ONLY in Doors layer) */}
                <g
                  className={
                    editMode && editLayer !== 'doors'
                      ? 'pointer-events-none opacity-70'
                      : undefined
                  }
                >
                  {doors.map((door) => (
                    <FloorMapDoorSvg
                      key={door.id}
                      door={door}
                      isSelected={editMode && editLayer === 'doors' && selectedDoorId === door.id}
                      editMode={editMode && editLayer === 'doors'}
                      invScale={invScale}
                    />
                  ))}
                </g>

                {/* Layer 4: Multi-Instance, Movable, Rotatable, Zoom-Responsive (LOD) Labels (Editable ONLY in Labels layer) */}
                {allZoneEntries.map(([areaName, coord]) => {
                  const count = coord.parentArea
                    ? 0
                    : skuCountByArea.get(areaName.trim().toLowerCase()) || 0;
                  const placements = getZoneLabelPlacements(coord);
                  const isLabelLayerActive =
                    editMode && canCustomizeMap && editLayer === 'labels';

                  return (
                    <g key={`labels_${areaName}`}>
                      {placements.map((placement) => {
                        const resolved = resolveDynamicLabelDisplay(
                          coord,
                          areaName,
                          placement,
                          camera.scale
                        );
                        const isLabelSelected =
                          isLabelLayerActive &&
                          selectedZone === areaName &&
                          selectedLabelId === placement.id;
                        const lx = coord.x + placement.offsetX;
                        const ly = coord.y + placement.offsetY;

                        if (!resolved.visible && !isLabelLayerActive) {
                          return null;
                        }

                        const linesToRender = resolved.visible
                          ? resolved.lines
                          : [
                              coord.microCode ||
                                deriveSmartShorthand(coord.shortLabel || areaName).shortCode ||
                                coord.shortLabel.slice(0, 6),
                            ];
                        const fontSize = resolved.visible ? resolved.fontSizeWorld : 8 * invScale;
                        const lineH = fontSize * 1.15;
                        const totalTextH = linesToRender.length * lineH;
                        const showSkuSub =
                          resolved.visible &&
                          resolved.tier === 'full' &&
                          (coord.shape || 'rect') === 'rect' &&
                          !coord.parentArea &&
                          placement.id === placements[0]?.id &&
                          camera.scale < 1.15 &&
                          coord.h * camera.scale >= 44;

                        return (
                          <g
                            key={placement.id}
                            transform={`translate(${lx}, ${ly}) rotate(${placement.rotation})`}
                            data-label-id={isLabelLayerActive ? placement.id : undefined}
                            data-label-area={isLabelLayerActive ? areaName : undefined}
                            className={
                              isLabelLayerActive ? 'cursor-move' : 'pointer-events-none'
                            }
                          >
                            {isLabelLayerActive && (
                              <rect
                                x={-Math.max(22, (linesToRender[0]?.length || 4) * fontSize * 0.36)}
                                y={-totalTextH / 2 - 4 * invScale}
                                width={Math.max(44, (linesToRender[0]?.length || 4) * fontSize * 0.72)}
                                height={totalTextH + 8 * invScale}
                                rx={4 * invScale}
                                fill={isLabelSelected ? '#DBEAFE' : '#FFFFFF'}
                                fillOpacity={isLabelSelected ? 0.9 : 0.65}
                                stroke={isLabelSelected ? '#0078D4' : '#64748B'}
                                strokeWidth={1.1 * invScale}
                                strokeDasharray={`${3 * invScale} ${2 * invScale}`}
                              />
                            )}

                            <text
                              x={0}
                              y={-totalTextH / 2 + fontSize * 0.85 - (showSkuSub ? 4 : 0)}
                              textAnchor="middle"
                              fontSize={fontSize}
                              fontWeight={800}
                              fill={resolved.visible ? '#0F172A' : '#64748B'}
                              className="select-none"
                            >
                              {linesToRender.map((line, i) => (
                                <tspan key={i} x={0} dy={i === 0 ? 0 : lineH}>
                                  {line}
                                </tspan>
                              ))}
                            </text>

                            {showSkuSub && (
                              <text
                                x={0}
                                y={totalTextH / 2 + fontSize * 0.6}
                                textAnchor="middle"
                                fontSize={Math.max(6.5, fontSize * 0.78)}
                                fontWeight={600}
                                fill="#475569"
                                className="select-none"
                              >
                                {count} SKU{count === 1 ? '' : 's'}
                              </text>
                            )}
                          </g>
                        );
                      })}
                    </g>
                  );
                })}

                {/* Layer 5: Strict Door-Aware Pull Route Polyline & Exact Item Dots */}
                {!editMode && routePolylineString && (
                  <polyline
                    points={routePolylineString}
                    fill="none"
                    stroke="#0078D4"
                    strokeWidth={3.5 * Math.max(0.55, Math.min(1.1, invScale))}
                    strokeDasharray="7 4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="pointer-events-none"
                  />
                )}

                {/* Start pin */}
                {!editMode &&
                  (routePlan.orderedStops.length > 0 ||
                    routePlan.unreachableStops.length > 0) && (
                    <g className="pointer-events-none">
                      <circle
                        cx={routePlan.startPoint.x}
                        cy={routePlan.startPoint.y}
                        r={10 * Math.max(0.6, Math.min(1.1, invScale))}
                        fill="#059669"
                        stroke="#FFFFFF"
                        strokeWidth={2 * Math.max(0.6, Math.min(1.1, invScale))}
                      />
                      <text
                        x={routePlan.startPoint.x}
                        y={routePlan.startPoint.y + 3 * Math.max(0.6, Math.min(1.1, invScale))}
                        textAnchor="middle"
                        fontSize={8.5 * Math.max(0.6, Math.min(1.1, invScale))}
                        fontWeight={900}
                        fill="#FFFFFF"
                      >
                        S
                      </text>
                    </g>
                  )}

                {/* Individual Pull-Item Location Dots (optimal chosen stops + alternate stocked locations) */}
                {!editMode &&
                  allRouteDots.map((dot) => (
                    <g key={dot.key} className="pointer-events-none">
                      <circle
                        cx={dot.x}
                        cy={dot.y}
                        r={
                          (dot.alternate ? 4.4 : 5.2) *
                          Math.max(0.55, Math.min(1.15, invScale))
                        }
                        fill={
                          dot.alternate ? '#FFFFFF' : dot.reachable ? '#0284C7' : '#D97706'
                        }
                        stroke={dot.alternate ? '#0D9488' : '#FFFFFF'}
                        strokeWidth={
                          (dot.alternate ? 2.0 : 1.6) *
                          Math.max(0.55, Math.min(1.15, invScale))
                        }
                      />
                    </g>
                  ))}

                {/* Numbered Reachable Stop Badges */}
                {!editMode &&
                  routePlan.orderedStops.map((stop) => (
                    <g key={`${stop.mapZone}_${stop.step}`} className="pointer-events-none">
                      <circle
                        cx={stop.point.x}
                        cy={stop.point.y - 11 * Math.max(0.55, Math.min(1.1, invScale))}
                        r={9.5 * Math.max(0.55, Math.min(1.1, invScale))}
                        fill="#0078D4"
                        stroke="#FFFFFF"
                        strokeWidth={2 * Math.max(0.55, Math.min(1.1, invScale))}
                      />
                      <text
                        x={stop.point.x}
                        y={stop.point.y - 7.8 * Math.max(0.55, Math.min(1.1, invScale))}
                        textAnchor="middle"
                        fontSize={9 * Math.max(0.55, Math.min(1.1, invScale))}
                        fontWeight={900}
                        fill="#FFFFFF"
                      >
                        {stop.step}
                      </text>
                    </g>
                  ))}

                {/* Layer 6: Top-most Flush 8-Handle + Wall Handle Resize Overlay (Rooms Layer Only) */}
                {editMode &&
                  canCustomizeMap &&
                  editLayer === 'rooms' &&
                  selectedZone &&
                  zoneCoords[selectedZone] &&
                  (() => {
                    const coord = zoneCoords[selectedZone];
                    const shapeType: ZoneShapeType = coord.shape || 'rect';

                    const cornerSize = 12 * invScale;
                    const cornerHit = 26 * invScale;
                    const edgeThick = 7 * invScale;
                    const edgeHit = 22 * invScale;
                    const edgeCornerGap = 14 * invScale;

                    const horizEdgeLen = Math.max(14 * invScale, coord.w - edgeCornerGap * 2);
                    const vertEdgeLen = Math.max(14 * invScale, coord.h - edgeCornerGap * 2);
                    const horizEdgeX = coord.x + (coord.w - horizEdgeLen) / 2;
                    const vertEdgeY = coord.y + (coord.h - vertEdgeLen) / 2;

                    const wallSpec =
                      shapeType === 'u_shape' || shapeType === 'l_shape'
                        ? getWallHandleSpec(coord)
                        : null;
                    const wallBarLong = Math.max(
                      16 * invScale,
                      Math.min(30 * invScale, Math.min(coord.w, coord.h) * 0.32)
                    );
                    const wallBarThick = 8 * invScale;

                    return (
                      <g>
                        <rect
                          x={coord.x}
                          y={coord.y}
                          width={coord.w}
                          height={coord.h}
                          fill="none"
                          stroke="#0078D4"
                          strokeWidth={1.5 * invScale}
                          strokeDasharray={`${5 * invScale} ${3 * invScale}`}
                          pointerEvents="none"
                        />

                        {/* North Edge */}
                        <g
                          data-resize-handle="n"
                          data-handle-area={selectedZone}
                          className="cursor-ns-resize"
                        >
                          <rect
                            x={horizEdgeX}
                            y={coord.y - edgeHit / 2}
                            width={horizEdgeLen}
                            height={edgeHit}
                            fill="transparent"
                          />
                          <rect
                            x={horizEdgeX}
                            y={coord.y - edgeThick / 2}
                            width={horizEdgeLen}
                            height={edgeThick}
                            rx={3.5 * invScale}
                            fill="#0078D4"
                            stroke="#FFFFFF"
                            strokeWidth={1.2 * invScale}
                          />
                        </g>

                        {/* South Edge */}
                        <g
                          data-resize-handle="s"
                          data-handle-area={selectedZone}
                          className="cursor-ns-resize"
                        >
                          <rect
                            x={horizEdgeX}
                            y={coord.y + coord.h - edgeHit / 2}
                            width={horizEdgeLen}
                            height={edgeHit}
                            fill="transparent"
                          />
                          <rect
                            x={horizEdgeX}
                            y={coord.y + coord.h - edgeThick / 2}
                            width={horizEdgeLen}
                            height={edgeThick}
                            rx={3.5 * invScale}
                            fill="#0078D4"
                            stroke="#FFFFFF"
                            strokeWidth={1.2 * invScale}
                          />
                        </g>

                        {/* West Edge */}
                        <g
                          data-resize-handle="w"
                          data-handle-area={selectedZone}
                          className="cursor-ew-resize"
                        >
                          <rect
                            x={coord.x - edgeHit / 2}
                            y={vertEdgeY}
                            width={edgeHit}
                            height={vertEdgeLen}
                            fill="transparent"
                          />
                          <rect
                            x={coord.x - edgeThick / 2}
                            y={vertEdgeY}
                            width={edgeThick}
                            height={vertEdgeLen}
                            rx={3.5 * invScale}
                            fill="#0078D4"
                            stroke="#FFFFFF"
                            strokeWidth={1.2 * invScale}
                          />
                        </g>

                        {/* East Edge */}
                        <g
                          data-resize-handle="e"
                          data-handle-area={selectedZone}
                          className="cursor-ew-resize"
                        >
                          <rect
                            x={coord.x + coord.w - edgeHit / 2}
                            y={vertEdgeY}
                            width={edgeHit}
                            height={vertEdgeLen}
                            fill="transparent"
                          />
                          <rect
                            x={coord.x + coord.w - edgeThick / 2}
                            y={vertEdgeY}
                            width={edgeThick}
                            height={vertEdgeLen}
                            rx={3.5 * invScale}
                            fill="#0078D4"
                            stroke="#FFFFFF"
                            strokeWidth={1.2 * invScale}
                          />
                        </g>

                        {/* 4 Corners */}
                        {(
                          [
                            { id: 'nw', cx: coord.x, cy: coord.y, cursor: 'cursor-nwse-resize' },
                            {
                              id: 'ne',
                              cx: coord.x + coord.w,
                              cy: coord.y,
                              cursor: 'cursor-nesw-resize',
                            },
                            {
                              id: 'sw',
                              cx: coord.x,
                              cy: coord.y + coord.h,
                              cursor: 'cursor-nesw-resize',
                            },
                            {
                              id: 'se',
                              cx: coord.x + coord.w,
                              cy: coord.y + coord.h,
                              cursor: 'cursor-nwse-resize',
                            },
                          ] as const
                        ).map((corner) => (
                          <g
                            key={corner.id}
                            data-resize-handle={corner.id}
                            data-handle-area={selectedZone}
                            className={corner.cursor}
                          >
                            <rect
                              x={corner.cx - cornerHit / 2}
                              y={corner.cy - cornerHit / 2}
                              width={cornerHit}
                              height={cornerHit}
                              fill="transparent"
                            />
                            <rect
                              x={corner.cx - cornerSize / 2}
                              y={corner.cy - cornerSize / 2}
                              width={cornerSize}
                              height={cornerSize}
                              rx={3 * invScale}
                              fill="#0F172A"
                              stroke="#FFFFFF"
                              strokeWidth={1.5 * invScale}
                            />
                          </g>
                        ))}

                        {/* Orientation-Aware Amber Wall Thickness Handle */}
                        {wallSpec && (
                          <g
                            data-resize-handle="wall"
                            data-handle-area={selectedZone}
                            className={
                              wallSpec.orientation === 'vertical'
                                ? 'cursor-ew-resize'
                                : 'cursor-ns-resize'
                            }
                          >
                            <rect
                              x={
                                wallSpec.cx -
                                (wallSpec.orientation === 'vertical'
                                  ? edgeHit
                                  : wallBarLong + 10 * invScale) /
                                  2
                              }
                              y={
                                wallSpec.cy -
                                (wallSpec.orientation === 'vertical'
                                  ? wallBarLong + 10 * invScale
                                  : edgeHit) /
                                  2
                              }
                              width={
                                wallSpec.orientation === 'vertical'
                                  ? edgeHit
                                  : wallBarLong + 10 * invScale
                              }
                              height={
                                wallSpec.orientation === 'vertical'
                                  ? wallBarLong + 10 * invScale
                                  : edgeHit
                              }
                              fill="transparent"
                            />
                            <rect
                              x={
                                wallSpec.cx -
                                (wallSpec.orientation === 'vertical' ? wallBarThick : wallBarLong) /
                                  2
                              }
                              y={
                                wallSpec.cy -
                                (wallSpec.orientation === 'vertical' ? wallBarLong : wallBarThick) /
                                  2
                              }
                              width={
                                wallSpec.orientation === 'vertical' ? wallBarThick : wallBarLong
                              }
                              height={
                                wallSpec.orientation === 'vertical' ? wallBarLong : wallBarThick
                              }
                              rx={3.5 * invScale}
                              fill="#D97706"
                              stroke="#FFFFFF"
                              strokeWidth={1.4 * invScale}
                            />
                          </g>
                        )}
                      </g>
                    );
                  })()}

                {/* Located Item Pin Marker (jumped from Product Detail green map icon) */}
                {!editMode && resolvedFocusedTarget && (
                  <g
                    transform={`translate(${resolvedFocusedTarget.x}, ${resolvedFocusedTarget.y})`}
                    className="pointer-events-none"
                  >
                    {/* Soft beacon halo */}
                    <circle
                      cx={0}
                      cy={0}
                      r={16 * invScale}
                      fill="#16A34A"
                      fillOpacity={0.22}
                    />
                    <circle
                      cx={0}
                      cy={0}
                      r={10 * invScale}
                      fill="#16A34A"
                      fillOpacity={0.35}
                    />
                    {/* Crisp map pin teardrop */}
                    <path
                      d={`M 0 0 C ${-6.5 * invScale} ${-7.5 * invScale}, ${-9.5 * invScale} ${
                        -12 * invScale
                      }, ${-9.5 * invScale} ${-17 * invScale} A ${9.5 * invScale} ${
                        9.5 * invScale
                      } 0 1 1 ${9.5 * invScale} ${-17 * invScale} C ${9.5 * invScale} ${
                        -12 * invScale
                      }, ${6.5 * invScale} ${-7.5 * invScale}, 0 0 Z`}
                      fill="#16A34A"
                      stroke="#FFFFFF"
                      strokeWidth={1.8 * invScale}
                    />
                    <circle
                      cx={0}
                      cy={-17 * invScale}
                      r={3.5 * invScale}
                      fill="#FFFFFF"
                    />
                    {/* Floating Catalog Pill */}
                    <g transform={`translate(0, ${-31 * invScale})`}>
                      <rect
                        x={-Math.max(30, resolvedFocusedTarget.catalogNo.length * 3.8 + 10) * invScale}
                        y={-9 * invScale}
                        width={Math.max(60, resolvedFocusedTarget.catalogNo.length * 7.6 + 20) * invScale}
                        height={15 * invScale}
                        rx={4 * invScale}
                        fill="#064E3B"
                        stroke="#FFFFFF"
                        strokeWidth={1.1 * invScale}
                      />
                      <text
                        x={0}
                        y={1.5 * invScale}
                        textAnchor="middle"
                        fontSize={8.5 * invScale}
                        fontWeight={800}
                        fill="#FFFFFF"
                      >
                        {resolvedFocusedTarget.catalogNo}
                      </text>
                    </g>
                  </g>
                )}
              </g>
            </svg>
          </div>

          {/* Floating Gesture Guide */}
          <div className="absolute bottom-3 left-3 pointer-events-none">
            <div className="px-2.5 py-1 rounded-lg bg-white/90 backdrop-blur-xs border border-gray-200/80 shadow-xs text-[10px] font-semibold text-gray-600">
              {editMode
                ? `Layer: ${editLayerMeta[editLayer].label} • 2 fingers: pan & zoom`
                : 'Single tap: 120% focus • Double tap: full-screen room • Pinch to zoom'}
            </div>
          </div>

          {/* Floating Google Maps-Style Zoom & Fit Controls */}
          <div className="absolute bottom-3 right-3 z-10 flex flex-col bg-white/95 backdrop-blur-xs rounded-xl border border-gray-200/90 shadow-md overflow-hidden">
            <button
              type="button"
              onClick={() => handleZoomStep(1.28)}
              aria-label="Zoom in"
              title="Zoom in"
              className="w-9 h-9 flex items-center justify-center text-gray-700 hover:bg-blue-50 hover:text-[#0078D4] active:bg-blue-100 transition border-b border-gray-200/80"
            >
              <Plus className="w-4 h-4" />
            </button>
            <div className="px-1 py-0.5 text-center text-[9px] font-mono font-bold text-gray-500 bg-slate-50 border-b border-gray-200/80 select-none">
              {Math.round(camera.scale * 100)}%
            </div>
            <button
              type="button"
              onClick={() => handleZoomStep(1 / 1.28)}
              aria-label="Zoom out"
              title="Zoom out"
              className="w-9 h-9 flex items-center justify-center text-gray-700 hover:bg-blue-50 hover:text-[#0078D4] active:bg-blue-100 transition border-b border-gray-200/80"
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => fitMapToViewport(true)}
              aria-label="Reset and fit floor map"
              title="Reset / Fit View"
              className="w-9 h-9 flex items-center justify-center text-gray-700 hover:bg-blue-50 hover:text-[#0078D4] active:bg-blue-100 transition"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Step-by-Step Door-Aware Pull Route Directions */}
      {(routePlan.orderedStops.length > 0 ||
        routePlan.unreachableStops.length > 0 ||
        routePlan.unmappedItems.length > 0) && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-blue-200 shadow-xs space-y-3">
          <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
            <Navigation className="w-4 h-4 text-[#0078D4]" />
            <span>
              Door-Aware Pull Route ({routePlan.orderedStops.length} Routable Stop
              {routePlan.orderedStops.length === 1 ? '' : 's'})
            </span>
          </h2>

          {routePlan.orderedStops.length > 0 && (
            <div className="space-y-2.5">
              {routePlan.orderedStops.map((stop) => (
                <div
                  key={`${stop.mapZone}_${stop.step}`}
                  className="p-3.5 rounded-xl bg-slate-50 border border-gray-200/90 space-y-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-[#0078D4] text-white font-black text-xs flex items-center justify-center shrink-0">
                      {stop.step}
                    </span>
                    <span className="font-extrabold text-gray-900">{stop.displayLabel}</span>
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
                          {item.alternateAddresses && item.alternateAddresses.length > 0 && (
                            <div className="text-[10px] text-teal-700 font-medium mt-0.5">
                              Closest stop from {startArea} • Also stocked in:{' '}
                              {item.alternateAddresses.join(' • ')}
                            </div>
                          )}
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
          )}

          {/* Unreachable Stops Alert (Strict Door-Graph Enforcement) */}
          {routePlan.unreachableStops.length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2 text-xs text-amber-950">
              <div className="font-extrabold flex items-center gap-1.5 text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  Unreachable Rooms — No Routable Door Path from {startArea}
                </span>
              </div>
              <p className="text-[11px] text-amber-800">
                Pull routes strictly follow routable doors and open doorways (avoiding sterile
                no-route doors). Enter <strong>Edit Layout</strong> to place or enable routable
                doors connecting these rooms:
              </p>
              <div className="space-y-1.5">
                {routePlan.unreachableStops.map((stop) => (
                  <div
                    key={stop.displayLabel}
                    className="p-2 rounded-lg bg-white/80 border border-amber-200 flex items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-bold text-gray-900">{stop.displayLabel}</span>
                      <div className="text-[11px] text-gray-600">
                        {stop.items.map((i) => i.catalogNo).join(', ')}
                      </div>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900">
                      No Door Path
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {routePlan.unmappedItems.length > 0 && (
            <div className="p-3 rounded-xl bg-slate-50 border border-gray-200 text-xs text-gray-800">
              <strong>Unmapped Items (Not on Floor Map):</strong>{' '}
              {routePlan.unmappedItems.map((u) => u.catalogNo).join(', ')}
            </div>
          )}
        </div>
      )}

      {/* Selected Zone / Cart Fixture Inventory Inspector */}
      {selectedZone && !editMode && (
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200/80 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2 flex-wrap">
                <Boxes className="w-4 h-4 text-emerald-600" />
                <span>
                  {activeFixtureObj
                    ? `${selectedZone} • ${activeFixtureObj.label}`
                    : selectedZone}{' '}
                  ({zoneSupplies.length} mapped SKU{zoneSupplies.length === 1 ? '' : 's'})
                </span>
                {zoneCoords[selectedZone]?.parentArea && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                    Inventory Area: {zoneCoords[selectedZone].parentArea}
                  </span>
                )}
              </h2>
              {activeFixtureObj && (
                <div className="mt-1 flex items-center gap-2 flex-wrap text-[11px] text-gray-500">
                  <span className="inline-flex items-center gap-1 text-indigo-700 font-semibold">
                    <Camera className="w-3 h-3" />
                    <span>Street-view cart photo slot ready for future update</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedFixture(null)}
                    className="font-bold text-[#0078D4] hover:underline"
                  >
                    Show all room items
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setPopoutRoom({ areaName: selectedZone, mode: 'view' })}
                className="px-3 py-1.5 rounded-lg bg-[#0078D4] hover:bg-[#106EBE] text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Open Room Blueprint</span>
              </button>
              <button
                type="button"
                onClick={() => fitMapToViewport(true)}
                className="text-xs font-bold text-[#0078D4] hover:underline"
              >
                Zoom Out
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedZone(null);
                  setSelectedFixture(null);
                }}
                className="text-xs font-bold text-gray-500 hover:text-gray-800"
              >
                Close
              </button>
            </div>
          </div>

          {/* Quick-tap cart/rack pills if the room has interior fixtures */}
          {(zoneCoords[selectedZone]?.fixtures || []).length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setSelectedFixture(null)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                  !activeFixtureObj
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-gray-700 border-gray-200 hover:border-blue-300'
                }`}
              >
                All Room Stock
              </button>
              {(zoneCoords[selectedZone]?.fixtures || []).map((fix) => {
                const isThisFix = activeFixtureObj?.id === fix.id;
                const fixCount = skuCountByFixtureKey.get(`${selectedZone}::${fix.id}`) || 0;
                return (
                  <button
                    key={fix.id}
                    type="button"
                    onClick={() =>
                      setSelectedFixture({ areaName: selectedZone, fixtureId: fix.id })
                    }
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                      isThisFix
                        ? 'bg-[#0078D4] text-white border-[#0078D4]'
                        : 'bg-blue-50/70 text-blue-900 border-blue-200 hover:bg-blue-100'
                    }`}
                  >
                    {fix.label} ({fixCount})
                  </button>
                );
              })}
            </div>
          )}

          {zoneSupplies.length === 0 ? (
            <p className="text-xs text-gray-500 italic">
              No {includeArchived ? '' : 'active '}items mapped in{' '}
              {activeFixtureObj ? activeFixtureObj.label : selectedZone}.
            </p>
          ) : (
            <div className="divide-y divide-gray-100 max-h-64 overflow-y-auto text-xs">
              {zoneSupplies.map(({ locationId, supply, address, otherAddresses }) => (
                <div
                  key={locationId}
                  className="py-2 flex items-center justify-between gap-2"
                >
                  <div
                    onClick={() => onOpenProduct(supply.catalogNo)}
                    className="min-w-0 cursor-pointer flex-1"
                  >
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-bold text-[#0078D4]">
                        {supply.catalogNo}
                      </span>
                      {supply.isArchived && (
                        <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                          Archived
                        </span>
                      )}
                      <span className="font-semibold text-gray-900">{supply.description}</span>
                    </div>
                    <div className="text-[11px] text-emerald-700">{address}</div>
                    {otherAddresses.length > 0 && (
                      <div className="text-[10px] text-teal-700 font-medium mt-0.5">
                        Also in: {otherAddresses.join(' • ')}
                      </div>
                    )}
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

      {/* Full-Screen Room Pop-Out (Edit Mode: Carts & Racks Only; View Mode: Interactive Room Blueprint) */}
      {popoutRoom && zoneCoords[popoutRoom.areaName] && (
        <FloorMapRoomPopout
          areaName={popoutRoom.areaName}
          coord={zoneCoords[popoutRoom.areaName]}
          zoneCoords={zoneCoords}
          doors={doors}
          mode={popoutRoom.mode}
          availableAssets={availableAssetsForArea(popoutRoom.areaName)}
          skuCountByFixtureKey={skuCountByFixtureKey}
          roomSupplies={popoutRoomSupplies}
          routeDots={popoutRouteDots}
          initialFixtureId={
            resolvedFocusedTarget && resolvedFocusedTarget.mapZone === popoutRoom.areaName
              ? resolvedFocusedTarget.fixtureId || null
              : null
          }
          highlightedCatalogNo={
            resolvedFocusedTarget && resolvedFocusedTarget.mapZone === popoutRoom.areaName
              ? resolvedFocusedTarget.catalogNo
              : null
          }
          canUndo={undoCount > 0}
          canRedo={redoCount > 0}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onBeginFixtureGesture={beginGestureSnapshot}
          onCommitFixtureGesture={commitGestureSnapshot}
          onAddFixture={(kind) => handleAddFixture(popoutRoom.areaName, kind)}
          onAddLinkedAsset={(assetName, kind) =>
            handleAddFixture(popoutRoom.areaName, kind, assetName)
          }
          onUpdateFixture={(fixtureId, updates, recordUndo) =>
            handleUpdateFixture(popoutRoom.areaName, fixtureId, updates, recordUndo)
          }
          onDeleteFixture={(fixtureId) => handleDeleteFixture(popoutRoom.areaName, fixtureId)}
          onOpenProduct={(catalogNo) => {
            setPopoutRoom(null);
            onOpenProduct(catalogNo);
          }}
          onAddToPickList={handleAddToPickList}
          onClose={() => setPopoutRoom(null)}
        />
      )}

      {/* Mandatory Starting Room Picker Modal when adding first item to Pull Route */}
      {showStartPickerModal && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Choose Starting Location"
        >
          <div className="bg-white rounded-2xl shadow-2xl border border-gray-200 max-w-md w-full p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-gray-900 flex items-center gap-1.5">
                  <Compass className="w-4 h-4 text-[#0078D4]" />
                  <span>Where are you starting from?</span>
                </h3>
                <p className="text-xs text-gray-500 mt-1">
                  Pick your current room so multi-location items automatically route to the closest
                  pull stop{pendingPickCatalog ? ` for ${pendingPickCatalog}` : ''}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowStartPickerModal(false);
                  setPendingPickCatalog(null);
                }}
                aria-label="Cancel starting room picker"
                className="p-1 text-gray-400 hover:text-gray-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
              {Object.keys(zoneCoords).map((areaName) => (
                <button
                  key={areaName}
                  type="button"
                  onClick={() => handleConfirmStartArea(areaName)}
                  className="px-3 py-2.5 rounded-xl bg-slate-50 hover:bg-blue-50 border border-gray-200 hover:border-[#0078D4] text-left text-xs font-bold text-gray-800 hover:text-[#0078D4] transition flex items-center justify-between gap-1"
                >
                  <span className="truncate">{areaName}</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};