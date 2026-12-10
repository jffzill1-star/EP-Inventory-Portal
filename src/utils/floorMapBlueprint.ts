/**
 * Floor Map Blueprint Engine
 * Pure geometry, smart zoom-responsive (LOD) shorthand labels, architectural door
 * adjacency detection, corridor-spine waypoints, and strict door-graph Dijkstra routing.
 */
import type {
  FloorMapDoor,
  FloorMapFixture,
  FloorMapLabelPlacement,
  FloorMapRotationDeg,
  FloorMapZoneLayout,
} from '../context/InventoryContext';

export const FLOOR_MAP_DOORS_META_KEY = 'blueprintMetaDoors';
export const LEGACY_FLOOR_MAP_DOORS_META_KEY = '__blueprint_doors__';

/**
 * Migrates any legacy reserved Firestore key (e.g. __blueprint_doors__) into the
 * Firestore-safe blueprintMetaDoors key and strips invalid __*__ field names.
 */
export function sanitizeFloorMapLayout(
  raw: Record<string, FloorMapZoneLayout> | null | undefined
): Record<string, FloorMapZoneLayout> {
  if (!raw || typeof raw !== 'object') return {};
  const next: Record<string, FloorMapZoneLayout> = {};
  let migratedDoors: FloorMapDoor[] | undefined;

  for (const [key, value] of Object.entries(raw)) {
    if (key === LEGACY_FLOOR_MAP_DOORS_META_KEY) {
      if (Array.isArray(value?.doors)) {
        migratedDoors = value.doors;
      }
      continue;
    }
    if (key.startsWith('__') && key.endsWith('__')) {
      continue;
    }
    next[key] = value;
  }

  if (migratedDoors && migratedDoors.length > 0) {
    const existingDoors = Array.isArray(next[FLOOR_MAP_DOORS_META_KEY]?.doors)
      ? next[FLOOR_MAP_DOORS_META_KEY].doors!
      : [];
    const seen = new Set(existingDoors.map((d) => d.id));
    const merged = [...existingDoors, ...migratedDoors.filter((d) => !seen.has(d.id))];
    next[FLOOR_MAP_DOORS_META_KEY] = {
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      shortLabel: 'blueprintDoors',
      color: 'transparent',
      hidden: true,
      doors: merged,
    };
  }

  return next;
}

export type ZoneShapeType = 'rect' | 'u_shape' | 'l_shape';

export interface EditableZoneCoord extends FloorMapZoneLayout {
  shape?: ZoneShapeType;
  rotation?: FloorMapRotationDeg;
  uArmThickness?: number;
  hidden?: boolean;
  boxAligned?: boolean;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface Rect2D {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function snap5(val: number): number {
  return Math.round(val / 5) * 5;
}

export function snap2(val: number): number {
  return Math.round(val / 2) * 2;
}

/**
 * Normalize legacy 90°/270° rotated U-shape and L-shape coordinates so (x, y, w, h)
 * is always the exact flush visual bounding box of the rendered shape.
 */
export function normalizeZoneCoord(raw: EditableZoneCoord): EditableZoneCoord {
  const shape: ZoneShapeType = raw.shape || 'rect';
  const rotation: FloorMapRotationDeg = raw.rotation || 0;
  if (
    (shape === 'u_shape' || shape === 'l_shape') &&
    (rotation === 90 || rotation === 270) &&
    !raw.boxAligned
  ) {
    const cx = raw.x + raw.w / 2;
    const cy = raw.y + raw.h / 2;
    const nextW = raw.h;
    const nextH = raw.w;
    return {
      ...raw,
      x: Math.round(cx - nextW / 2),
      y: Math.round(cy - nextH / 2),
      w: nextW,
      h: nextH,
      boxAligned: true,
    };
  }
  return raw;
}

export function getMinZoneSize(shape: ZoneShapeType): { minW: number; minH: number } {
  if (shape === 'u_shape' || shape === 'l_shape') {
    return { minW: 50, minH: 50 };
  }
  return { minW: 40, minH: 35 };
}

export function getMaxWallThickness(coord: EditableZoneCoord): number {
  const shape: ZoneShapeType = coord.shape || 'rect';
  const rotation: FloorMapRotationDeg = coord.rotation || 0;
  if (shape === 'u_shape') {
    const twoArmAxis = rotation === 90 || rotation === 270 ? coord.h : coord.w;
    const singleSpineAxis = rotation === 90 || rotation === 270 ? coord.w : coord.h;
    const maxByTwoArms = Math.floor((twoArmAxis - 12) / 2);
    const maxBySpine = Math.floor(singleSpineAxis * 0.48);
    return Math.max(12, Math.min(64, maxByTwoArms, maxBySpine));
  }
  const maxByDim = Math.floor(Math.min(coord.w, coord.h) * 0.48);
  return Math.max(12, Math.min(64, maxByDim));
}

export function getClampedWallThickness(coord: EditableZoneCoord): number {
  const maxT = getMaxWallThickness(coord);
  return Math.max(12, Math.min(coord.uArmThickness ?? 24, maxT));
}

function pointsToClosedPath(pts: Point2D[]): string {
  if (pts.length === 0) return '';
  return `${pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')} Z`;
}

export function buildUShapePath(coord: EditableZoneCoord): string {
  const { x, y, w, h } = coord;
  const rotation: FloorMapRotationDeg = coord.rotation || 0;
  const t = getClampedWallThickness(coord);

  if (rotation === 90) {
    return pointsToClosedPath([
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + t },
      { x: x + t, y: y + t },
      { x: x + t, y: y + h - t },
      { x: x + w, y: y + h - t },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ]);
  }

  if (rotation === 180) {
    return pointsToClosedPath([
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x: x + w - t, y: y + h },
      { x: x + w - t, y: y + t },
      { x: x + t, y: y + t },
      { x: x + t, y: y + h },
      { x, y: y + h },
    ]);
  }

  if (rotation === 270) {
    return pointsToClosedPath([
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
      { x, y: y + h - t },
      { x: x + w - t, y: y + h - t },
      { x: x + w - t, y: y + t },
      { x, y: y + t },
    ]);
  }

  return pointsToClosedPath([
    { x, y },
    { x: x + t, y },
    { x: x + t, y: y + h - t },
    { x: x + w - t, y: y + h - t },
    { x: x + w - t, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ]);
}

export function buildLShapePath(coord: EditableZoneCoord): string {
  const { x, y, w, h } = coord;
  const rotation: FloorMapRotationDeg = coord.rotation || 0;
  const t = getClampedWallThickness(coord);

  if (rotation === 90) {
    return pointsToClosedPath([
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + t },
      { x: x + t, y: y + t },
      { x: x + t, y: y + h },
      { x, y: y + h },
    ]);
  }

  if (rotation === 180) {
    return pointsToClosedPath([
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x: x + w - t, y: y + h },
      { x: x + w - t, y: y + t },
      { x, y: y + t },
    ]);
  }

  if (rotation === 270) {
    return pointsToClosedPath([
      { x: x + w - t, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
      { x, y: y + h - t },
      { x: x + w - t, y: y + h - t },
    ]);
  }

  return pointsToClosedPath([
    { x, y },
    { x: x + t, y },
    { x: x + t, y: y + h - t },
    { x: x + w, y: y + h - t },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ]);
}

/**
 * Returns the solid rectangular segments that compose a zone (1 for rect, 2 for L, 3 for U).
 * Used for exact door adjacency detection, label box measurement, and corridor routing.
 */
export function getZoneSolidRects(coord: EditableZoneCoord): Rect2D[] {
  const shape: ZoneShapeType = coord.shape || 'rect';
  const rotation: FloorMapRotationDeg = coord.rotation || 0;
  const { x, y, w, h } = coord;
  const t = getClampedWallThickness(coord);

  if (shape === 'u_shape') {
    if (rotation === 90) {
      return [
        { x, y, w, h: t }, // top arm
        { x, y: y + h - t, w, h: t }, // bottom arm
        { x, y, w: t, h }, // left spine
      ];
    }
    if (rotation === 180) {
      return [
        { x, y, w: t, h }, // left arm
        { x: x + w - t, y, w: t, h }, // right arm
        { x, y, w, h: t }, // top spine
      ];
    }
    if (rotation === 270) {
      return [
        { x, y, w, h: t }, // top arm
        { x, y: y + h - t, w, h: t }, // bottom arm
        { x: x + w - t, y, w: t, h }, // right spine
      ];
    }
    return [
      { x, y, w: t, h }, // left arm
      { x: x + w - t, y, w: t, h }, // right arm
      { x, y: y + h - t, w, h: t }, // bottom spine
    ];
  }

  if (shape === 'l_shape') {
    if (rotation === 90) {
      return [
        { x, y, w, h: t }, // top
        { x, y, w: t, h }, // left
      ];
    }
    if (rotation === 180) {
      return [
        { x, y, w, h: t }, // top
        { x: x + w - t, y, w: t, h }, // right
      ];
    }
    if (rotation === 270) {
      return [
        { x, y: y + h - t, w, h: t }, // bottom
        { x: x + w - t, y, w: t, h }, // right
      ];
    }
    return [
      { x, y, w: t, h }, // left
      { x, y: y + h - t, w, h: t }, // bottom
    ];
  }

  return [{ x, y, w, h }];
}

export function isPointInRect(px: number, py: number, r: Rect2D, margin = 0): boolean {
  return (
    px >= r.x - margin &&
    px <= r.x + r.w + margin &&
    py >= r.y - margin &&
    py <= r.y + r.h + margin
  );
}

export function isPointInZone(
  px: number,
  py: number,
  coord: EditableZoneCoord,
  margin = 0
): boolean {
  return getZoneSolidRects(coord).some((r) => isPointInRect(px, py, r, margin));
}

export function getZoneCenter(coord: EditableZoneCoord): { cx: number; cy: number } {
  const shape: ZoneShapeType = coord.shape || 'rect';
  const rotation: FloorMapRotationDeg = coord.rotation || 0;
  const { x, y, w, h } = coord;
  const t = getClampedWallThickness(coord);

  if (shape === 'u_shape') {
    if (rotation === 90) return { cx: x + t / 2, cy: y + h / 2 };
    if (rotation === 180) return { cx: x + w / 2, cy: y + t / 2 };
    if (rotation === 270) return { cx: x + w - t / 2, cy: y + h / 2 };
    return { cx: x + w / 2, cy: y + h - t / 2 };
  }

  if (shape === 'l_shape') {
    if (rotation === 90) return { cx: x + t / 2, cy: y + t / 2 };
    if (rotation === 180) return { cx: x + w - t / 2, cy: y + t / 2 };
    if (rotation === 270) return { cx: x + w - t / 2, cy: y + h - t / 2 };
    return { cx: x + t / 2, cy: y + h - t / 2 };
  }

  return { cx: x + w / 2, cy: y + h / 2 };
}

export interface WallHandleSpec {
  cx: number;
  cy: number;
  orientation: 'vertical' | 'horizontal';
  measureThickness: (worldPt: Point2D, coord: EditableZoneCoord) => number;
}

export function getWallHandleSpec(coord: EditableZoneCoord): WallHandleSpec {
  const shape: ZoneShapeType = coord.shape || 'rect';
  const rotation: FloorMapRotationDeg = coord.rotation || 0;
  const { x, y, w, h } = coord;
  const t = getClampedWallThickness(coord);

  if (shape === 'u_shape') {
    if (rotation === 90) {
      return {
        cx: x + (w + t) / 2,
        cy: y + t,
        orientation: 'horizontal',
        measureThickness: (pt, c) => pt.y - c.y,
      };
    }
    if (rotation === 180) {
      return {
        cx: x + t,
        cy: y + (h + t) / 2,
        orientation: 'vertical',
        measureThickness: (pt, c) => pt.x - c.x,
      };
    }
    if (rotation === 270) {
      return {
        cx: x + (w - t) / 2,
        cy: y + t,
        orientation: 'horizontal',
        measureThickness: (pt, c) => pt.y - c.y,
      };
    }
    return {
      cx: x + t,
      cy: y + (h - t) / 2,
      orientation: 'vertical',
      measureThickness: (pt, c) => pt.x - c.x,
    };
  }

  if (rotation === 90) {
    return {
      cx: x + (w + t) / 2,
      cy: y + t,
      orientation: 'horizontal',
      measureThickness: (pt, c) => pt.y - c.y,
    };
  }
  if (rotation === 180) {
    return {
      cx: x + w - t,
      cy: y + (h + t) / 2,
      orientation: 'vertical',
      measureThickness: (pt, c) => c.x + c.w - pt.x,
    };
  }
  if (rotation === 270) {
    return {
      cx: x + (w - t) / 2,
      cy: y + h - t,
      orientation: 'horizontal',
      measureThickness: (pt, c) => c.y + c.h - pt.y,
    };
  }
  return {
    cx: x + t,
    cy: y + (h - t) / 2,
    orientation: 'vertical',
    measureThickness: (pt, c) => pt.x - c.x,
  };
}

// ---------------------------------------------------------------------------
// Smart Shorthand & Dynamic Zoom-Responsive (LOD) Label System
// ---------------------------------------------------------------------------

export function deriveSmartShorthand(fullName: string): {
  shortCode: string;
  microCode: string;
} {
  const clean = fullName.trim();
  if (!clean) return { shortCode: '', microCode: '' };

  // Lab 12 Vestibule / Lab 12 Vest. -> Short: "12 V", Micro: "" (hides when tiny)
  const vestMatch = clean.match(/lab\s*(\d+[a-z]?)\s+vest(?:ibule|\.)?/i);
  if (vestMatch) {
    return { shortCode: `${vestMatch[1]} V`, microCode: '' };
  }

  // Lab 2 Control / Lab 2 Control Room -> Short: "2 Ctrl", Micro: "2C"
  const ctrlMatch = clean.match(/lab\s*(\d+[a-z]?)\s+ctrl|lab\s*(\d+[a-z]?)\s+control/i);
  if (ctrlMatch) {
    const num = ctrlMatch[1] || ctrlMatch[2];
    return { shortCode: `${num} Ctrl`, microCode: `${num}C` };
  }

  // Lab 12 -> Short: "Lab 12", Micro: "12"
  const labMatch = clean.match(/^(?:ep\s+|cath\s+)?lab\s*(\d+[a-z]?)$/i);
  if (labMatch) {
    return { shortCode: `Lab ${labMatch[1]}`, microCode: labMatch[1] };
  }

  // EP Supply Room 1 / EP Supply 1 -> Short: "EP 1", Micro: "S1"
  const epSupplyMatch = clean.match(/ep\s+supply(?:\s+room)?\s*(\d+[a-z]?)/i);
  if (epSupplyMatch) {
    return { shortCode: `EP ${epSupplyMatch[1]}`, microCode: `S${epSupplyMatch[1]}` };
  }

  if (/^sterile\s+core$/i.test(clean)) {
    return { shortCode: 'Sterile', microCode: 'SC' };
  }
  if (/^outer\s+core$/i.test(clean)) {
    return { shortCode: 'Outer', microCode: 'OC' };
  }
  if (/cath.*stor/i.test(clean)) {
    return { shortCode: 'Cath St.', microCode: 'CS' };
  }
  if (/ir.*hold/i.test(clean)) {
    return { shortCode: 'IR Hold', microCode: 'IR' };
  }

  // Generic smart abbreviation for any custom zone name
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    const w = words[0];
    return {
      shortCode: w.length <= 7 ? w : w.slice(0, 6),
      microCode: w.slice(0, 3).toUpperCase(),
    };
  }

  const digits = clean.match(/\d+/)?.[0] || '';
  const firstWord = words[0].length <= 5 ? words[0] : words[0].slice(0, 4);
  const lastWord = words[words.length - 1];
  const shortCode = digits
    ? `${firstWord} ${digits}`
    : `${firstWord} ${lastWord.slice(0, 3)}`;
  const initials = words
    .map((w) => (/^\d+$/.test(w) ? w : w[0].toUpperCase()))
    .join('')
    .slice(0, 4);

  return { shortCode: shortCode.trim(), microCode: initials };
}

export function getZoneLabelPlacements(coord: EditableZoneCoord): FloorMapLabelPlacement[] {
  if (coord.labels && coord.labels.length > 0) {
    return coord.labels;
  }
  const center = getZoneCenter(coord);
  const shape: ZoneShapeType = coord.shape || 'rect';
  if (shape === 'rect') {
    return [
      {
        id: 'primary',
        offsetX: Math.round(coord.w / 2),
        offsetY: Math.round(coord.h / 2),
        rotation: 0,
      },
    ];
  }
  // Place default label centered on the solid spine of U/L shapes
  const rotation: FloorMapRotationDeg =
    shape === 'u_shape' && (coord.rotation === 90 || coord.rotation === 270) ? 90 : 0;
  return [
    {
      id: 'primary',
      offsetX: Math.round(center.cx - coord.x),
      offsetY: Math.round(center.cy - coord.y),
      rotation,
    },
  ];
}

function wrapTextLines(text: string, maxCharsPerLine: number, maxLines: number): string[] | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (word.length > maxCharsPerLine) {
      return null;
    }
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxCharsPerLine) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines) return null;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) return null;
  return lines;
}

export interface ResolvedLabelDisplay {
  visible: boolean;
  lines: string[];
  fontSizeWorld: number;
  tier: 'full' | 'short' | 'micro' | 'hidden';
}

/**
 * Evaluates the live on-screen box dimensions around a label placement at the current
 * camera zoom scale and chooses Full (with clean wrapping) -> Short -> Micro -> Hidden.
 */
export function resolveDynamicLabelDisplay(
  coord: EditableZoneCoord,
  areaName: string,
  placement: FloorMapLabelPlacement,
  cameraScale: number
): ResolvedLabelDisplay {
  const fullText = (coord.shortLabel || areaName).trim();
  const auto = deriveSmartShorthand(fullText || areaName);
  const shortText = (coord.shortCode !== undefined ? coord.shortCode : auto.shortCode).trim();
  const microText = (coord.microCode !== undefined ? coord.microCode : auto.microCode).trim();

  // Determine the enclosing solid segment (e.g., corridor arm vs full rect)
  const worldX = coord.x + placement.offsetX;
  const worldY = coord.y + placement.offsetY;
  const solidRects = getZoneSolidRects(coord);
  const enclosingRect =
    solidRects.find((r) => isPointInRect(worldX, worldY, r, 4)) ||
    solidRects[0] || { x: coord.x, y: coord.y, w: coord.w, h: coord.h };

  const isVertical = placement.rotation === 90 || placement.rotation === 270;
  const availWorldW = Math.max(12, (isVertical ? enclosingRect.h : enclosingRect.w) - 10);
  const availWorldH = Math.max(12, (isVertical ? enclosingRect.w : enclosingRect.h) - 8);

  const availScreenW = availWorldW * cameraScale;
  const availScreenH = availWorldH * cameraScale;

  // Helper: check if candidate text fits at a readable screen font size
  const tryFit = (
    text: string,
    minScreenFont: number,
    idealWorldFont: number,
    maxLines: number
  ): { lines: string[]; fontSizeWorld: number } | null => {
    if (!text) return null;
    // Target font size in world units stays balanced across zoom levels
    const targetWorldFont = Math.max(
      minScreenFont / Math.max(0.35, cameraScale),
      Math.min(idealWorldFont, 12.5 / Math.max(0.75, Math.min(cameraScale, 1.5)))
    );
    const screenFont = targetWorldFont * cameraScale;
    if (screenFont < minScreenFont) return null;

    const charScreenW = screenFont * 0.62;
    const lineScreenH = screenFont * 1.18;
    const maxChars = Math.floor(availScreenW / charScreenW);
    if (maxChars < 1) return null;

    const possibleLines = Math.min(maxLines, Math.floor(availScreenH / lineScreenH));
    if (possibleLines < 1) return null;

    const lines = wrapTextLines(text, maxChars, possibleLines);
    if (!lines || lines.length === 0) return null;

    return { lines, fontSizeWorld: targetWorldFont };
  };

  // Tier 1: Full Name (with smart wrapping up to 2–3 lines when zoomed in)
  const fullFit = tryFit(fullText, 9.5, 11, 3);
  if (fullFit) {
    return {
      visible: true,
      lines: fullFit.lines,
      fontSizeWorld: fullFit.fontSizeWorld,
      tier: 'full',
    };
  }

  // Tier 2: Short label (e.g., "12 V", "EP 1")
  if (shortText && shortText.toLowerCase() !== fullText.toLowerCase()) {
    const shortFit = tryFit(shortText, 8.8, 10.5, 2);
    if (shortFit) {
      return {
        visible: true,
        lines: shortFit.lines,
        fontSizeWorld: shortFit.fontSizeWorld,
        tier: 'short',
      };
    }
  }

  // Tier 3: Micro label (e.g., "12", "OC")
  if (microText) {
    const microFit = tryFit(microText, 8.2, 10, 1);
    if (microFit) {
      return {
        visible: true,
        lines: microFit.lines,
        fontSizeWorld: microFit.fontSizeWorld,
        tier: 'micro',
      };
    }
  }

  return { visible: false, lines: [], fontSizeWorld: 10, tier: 'hidden' };
}

// ---------------------------------------------------------------------------
// Architectural Door Adjacency & Strict Door-Graph Corridor Pathfinding
// ---------------------------------------------------------------------------

/**
 * Detects which two zones a door bridges by probing perpendicularly on both sides
 * of the door threshold. Manual zoneA/zoneB overrides take priority when provided.
 */
export function detectDoorZones(
  door: FloorMapDoor,
  zoneCoords: Record<string, EditableZoneCoord>
): { zoneA: string | null; zoneB: string | null } {
  const entries = Object.entries(zoneCoords);
  const isVerticalWall = door.rotation === 90 || door.rotation === 270;

  const findZoneAt = (px: number, py: number, exclude?: string | null): string | null => {
    // Prefer exact hit first, then slightly expanded margin for touching walls
    for (const margin of [0, 4, 10]) {
      for (const [name, coord] of entries) {
        if (exclude && name === exclude) continue;
        if (isPointInZone(px, py, coord, margin)) return name;
      }
    }
    return null;
  };

  let side1: string | null = door.zoneA && zoneCoords[door.zoneA] ? door.zoneA : null;
  let side2: string | null = door.zoneB && zoneCoords[door.zoneB] ? door.zoneB : null;

  if (!side1 || !side2) {
    const probeDistances = [10, 18, 28, 38];
    for (const d of probeDistances) {
      const p1 = isVerticalWall ? { x: door.x - d, y: door.y } : { x: door.x, y: door.y - d };
      const p2 = isVerticalWall ? { x: door.x + d, y: door.y } : { x: door.x, y: door.y + d };

      if (!side1) {
        side1 = findZoneAt(p1.x, p1.y, side2);
      }
      if (!side2) {
        side2 = findZoneAt(p2.x, p2.y, side1);
      }
      if (side1 && side2) break;
    }
  }

  return { zoneA: side1, zoneB: side2 };
}

/**
 * Generates walkable internal corridor spine points for a zone so paths through
 * U-shape and L-shape hallways walk cleanly around corners instead of cutting across labs.
 */
function getZoneWalkableSpine(coord: EditableZoneCoord): Point2D[] {
  const shape: ZoneShapeType = coord.shape || 'rect';
  const rotation: FloorMapRotationDeg = coord.rotation || 0;
  const { x, y, w, h } = coord;
  const t = getClampedWallThickness(coord);
  const halfT = t / 2;

  if (shape === 'u_shape') {
    if (rotation === 90) {
      // Open right: top arm -> top-left corner -> bottom-left corner -> bottom arm
      return [
        { x: x + w - halfT, y: y + halfT },
        { x: x + halfT, y: y + halfT },
        { x: x + halfT, y: y + h - halfT },
        { x: x + w - halfT, y: y + h - halfT },
      ];
    }
    if (rotation === 180) {
      // Open bottom: left arm -> top-left corner -> top-right corner -> right arm
      return [
        { x: x + halfT, y: y + h - halfT },
        { x: x + halfT, y: y + halfT },
        { x: x + w - halfT, y: y + halfT },
        { x: x + w - halfT, y: y + h - halfT },
      ];
    }
    if (rotation === 270) {
      // Open left: top arm -> top-right corner -> bottom-right corner -> bottom arm
      return [
        { x: x + halfT, y: y + halfT },
        { x: x + w - halfT, y: y + halfT },
        { x: x + w - halfT, y: y + h - halfT },
        { x: x + halfT, y: y + h - halfT },
      ];
    }
    // 0° open top: left arm -> bottom-left corner -> bottom-right corner -> right arm
    return [
      { x: x + halfT, y: y + halfT },
      { x: x + halfT, y: y + h - halfT },
      { x: x + w - halfT, y: y + h - halfT },
      { x: x + w - halfT, y: y + halfT },
    ];
  }

  if (shape === 'l_shape') {
    if (rotation === 90) {
      return [
        { x: x + w - halfT, y: y + halfT },
        { x: x + halfT, y: y + halfT },
        { x: x + halfT, y: y + h - halfT },
      ];
    }
    if (rotation === 180) {
      return [
        { x: x + halfT, y: y + halfT },
        { x: x + w - halfT, y: y + halfT },
        { x: x + w - halfT, y: y + h - halfT },
      ];
    }
    if (rotation === 270) {
      return [
        { x: x + w - halfT, y: y + halfT },
        { x: x + w - halfT, y: y + h - halfT },
        { x: x + halfT, y: y + h - halfT },
      ];
    }
    return [
      { x: x + halfT, y: y + halfT },
      { x: x + halfT, y: y + h - halfT },
      { x: x + w - halfT, y: y + h - halfT },
    ];
  }

  return [{ x: x + w / 2, y: y + h / 2 }];
}

function projectPointToSegment(p: Point2D, a: Point2D, b: Point2D): { pt: Point2D; t: number; dist: number } {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 0.0001) {
    return { pt: { x: a.x, y: a.y }, t: 0, dist: Math.hypot(p.x - a.x, p.y - a.y) };
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq));
  const px = a.x + t * vx;
  const py = a.y + t * vy;
  return { pt: { x: px, y: py }, t, dist: Math.hypot(p.x - px, p.y - py) };
}

export interface PullRouteItemTarget {
  catalogNo: string;
  description: string;
  address: string;
  qtyOnHand: number;
  inventoryArea: string;
  mapZone: string;
  fixtureId?: string;
  fixtureLabel?: string;
  point: Point2D;
  alternateLocationCount?: number;
  alternateAddresses?: string[];
}

export interface AlternateRouteDot {
  catalogNo: string;
  mapZone: string;
  fixtureId?: string;
  address: string;
  point: Point2D;
}

export interface MultiLocationCandidateGroup {
  catalogNo: string;
  description: string;
  candidates: PullRouteItemTarget[];
}

export interface PullRouteStop {
  step: number;
  mapZone: string;
  displayLabel: string;
  point: Point2D;
  items: PullRouteItemTarget[];
}

export interface UnreachablePullStop {
  mapZone: string;
  displayLabel: string;
  point: Point2D;
  reason: string;
  items: PullRouteItemTarget[];
}

export interface DoorAwareRouteResult {
  startPoint: Point2D;
  orderedStops: PullRouteStop[];
  unreachableStops: UnreachablePullStop[];
  unmappedItems: { catalogNo: string; description: string }[];
  walkPathPoints: Point2D[];
  alternateDots?: AlternateRouteDot[];
}

interface GraphNode {
  id: string;
  x: number;
  y: number;
  zone?: string;
  edges: { to: string; weight: number }[];
}

function runDijkstra(
  nodes: Map<string, GraphNode>,
  startId: string
): { dist: Map<string, number>; prev: Map<string, string | null> } {
  const distMap = new Map<string, number>();
  const prevMap = new Map<string, string | null>();
  const visited = new Set<string>();

  nodes.forEach((_, id) => {
    distMap.set(id, Infinity);
    prevMap.set(id, null);
  });
  distMap.set(startId, 0);

  while (visited.size < nodes.size) {
    let bestId: string | null = null;
    let bestDist = Infinity;
    distMap.forEach((d, id) => {
      if (!visited.has(id) && d < bestDist) {
        bestDist = d;
        bestId = id;
      }
    });

    if (!bestId || bestDist === Infinity) break;
    visited.add(bestId);

    const node = nodes.get(bestId);
    if (!node) continue;
    for (const edge of node.edges) {
      if (visited.has(edge.to)) continue;
      const alt = bestDist + edge.weight;
      if (alt < (distMap.get(edge.to) ?? Infinity)) {
        distMap.set(edge.to, alt);
        prevMap.set(edge.to, bestId);
      }
    }
  }

  return { dist: distMap, prev: prevMap };
}

function reconstructPath(
  nodes: Map<string, GraphNode>,
  prev: Map<string, string | null>,
  targetId: string
): Point2D[] {
  const path: Point2D[] = [];
  let curr: string | null = targetId;
  while (curr) {
    const n = nodes.get(curr);
    if (n) path.push({ x: n.x, y: n.y });
    curr = prev.get(curr) ?? null;
  }
  return path.reverse();
}

/**
 * Computes a strict door-aware pull route across rooms, linked control rooms, and interior
 * cart/rack fixtures. Only routable doors and open doorways are traversed; disconnected
 * destinations are explicitly flagged as unreachable rather than cutting through walls.
 */
export function computeDoorAwareRoute(params: {
  startArea: string;
  zoneCoords: Record<string, EditableZoneCoord>;
  doors: FloorMapDoor[];
  itemTargets: PullRouteItemTarget[];
  unmappedItems: { catalogNo: string; description: string }[];
}): DoorAwareRouteResult {
  const { startArea, zoneCoords, doors, itemTargets, unmappedItems } = params;

  const startCoord =
    zoneCoords[startArea] || zoneCoords['Sterile Core'] || Object.values(zoneCoords)[0];
  const startZoneName = zoneCoords[startArea]
    ? startArea
    : zoneCoords['Sterile Core']
    ? 'Sterile Core'
    : Object.keys(zoneCoords)[0] || '';
  const startCenter = startCoord ? getZoneCenter(startCoord) : { cx: 200, cy: 150 };
  const startPoint: Point2D = { x: startCenter.cx, y: startCenter.cy };

  if (itemTargets.length === 0 || !startZoneName) {
    return {
      startPoint,
      orderedStops: [],
      unreachableStops: [],
      unmappedItems,
      walkPathPoints: [],
    };
  }

  // Group items by (mapZone + fixtureId) so items in the same cart/zone form one stop
  const stopGroupMap = new Map<string, PullRouteItemTarget[]>();
  itemTargets.forEach((item) => {
    const key = `${item.mapZone}::${item.fixtureId || 'zone'}`;
    const list = stopGroupMap.get(key) || [];
    list.push(item);
    stopGroupMap.set(key, list);
  });

  // Build navigable graph strictly from zone internal spines + routable doors
  const nodes = new Map<string, GraphNode>();
  const addNode = (id: string, x: number, y: number, zone?: string) => {
    if (!nodes.has(id)) {
      nodes.set(id, { id, x, y, zone, edges: [] });
    }
    return nodes.get(id)!;
  };
  const connect = (aId: string, bId: string) => {
    const a = nodes.get(aId);
    const b = nodes.get(bId);
    if (!a || !b || aId === bId) return;
    const w = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    a.edges.push({ to: bId, weight: w });
    b.edges.push({ to: aId, weight: w });
  };

  // Track ordered spine segments per zone so doors/targets split segments cleanly
  interface ZoneSpineData {
    vertices: { id: string; pt: Point2D }[];
    attachments: { segIdx: number; t: number; nodeId: string }[];
  }
  const zoneSpines = new Map<string, ZoneSpineData>();

  Object.entries(zoneCoords).forEach(([zoneName, coord]) => {
    const spinePts = getZoneWalkableSpine(coord);
    const vertices = spinePts.map((pt, idx) => {
      const id = `spine::${zoneName}::${idx}`;
      addNode(id, pt.x, pt.y, zoneName);
      return { id, pt };
    });
    zoneSpines.set(zoneName, { vertices, attachments: [] });
  });

  // Attach any point inside a zone onto the nearest point on its internal walkable spine
  const attachPointToZone = (zoneName: string, nodeId: string, pt: Point2D) => {
    const spine = zoneSpines.get(zoneName);
    if (!spine || spine.vertices.length === 0) return;

    if (spine.vertices.length === 1) {
      connect(nodeId, spine.vertices[0].id);
      return;
    }

    let bestSegIdx = 0;
    let bestProj = projectPointToSegment(pt, spine.vertices[0].pt, spine.vertices[1].pt);
    for (let i = 1; i < spine.vertices.length - 1; i++) {
      const candidate = projectPointToSegment(pt, spine.vertices[i].pt, spine.vertices[i + 1].pt);
      if (candidate.dist < bestProj.dist) {
        bestProj = candidate;
        bestSegIdx = i;
      }
    }

    const projId = `proj::${zoneName}::${nodeId}`;
    addNode(projId, bestProj.pt.x, bestProj.pt.y, zoneName);
    connect(nodeId, projId);
    spine.attachments.push({ segIdx: bestSegIdx, t: bestProj.t, nodeId: projId });
  };

  // Add start node
  const startNodeId = 'route::start';
  addNode(startNodeId, startPoint.x, startPoint.y, startZoneName);
  attachPointToZone(startZoneName, startNodeId, startPoint);

  // Add all stop target nodes
  const pendingStops: {
    key: string;
    nodeId: string;
    mapZone: string;
    displayLabel: string;
    point: Point2D;
    items: PullRouteItemTarget[];
  }[] = [];

  stopGroupMap.forEach((items, key) => {
    const first = items[0];
    const nodeId = `stop::${key}`;
    addNode(nodeId, first.point.x, first.point.y, first.mapZone);
    attachPointToZone(first.mapZone, nodeId, first.point);
    const displayLabel = first.fixtureLabel
      ? `${first.mapZone} • ${first.fixtureLabel}`
      : first.mapZone;
    pendingStops.push({
      key,
      nodeId,
      mapZone: first.mapZone,
      displayLabel,
      point: first.point,
      items,
    });
  });

  // Add ONLY routable doors & open doorways to the graph
  doors.forEach((door) => {
    if (!door.routable) return;
    const { zoneA, zoneB } = detectDoorZones(door, zoneCoords);
    if (!zoneA || !zoneB || zoneA === zoneB) return;
    const doorNodeId = `door::${door.id}`;
    addNode(doorNodeId, door.x, door.y);
    attachPointToZone(zoneA, doorNodeId, { x: door.x, y: door.y });
    attachPointToZone(zoneB, doorNodeId, { x: door.x, y: door.y });
  });

  // Stitch each zone's spine segments sequentially through all projected attachment points
  zoneSpines.forEach((spine) => {
    for (let segIdx = 0; segIdx < spine.vertices.length - 1; segIdx++) {
      const segAttachments = spine.attachments
        .filter((a) => a.segIdx === segIdx)
        .sort((a, b) => a.t - b.t);
      let prevId = spine.vertices[segIdx].id;
      for (const att of segAttachments) {
        connect(prevId, att.nodeId);
        prevId = att.nodeId;
      }
      connect(prevId, spine.vertices[segIdx + 1].id);
    }
  });

  // Greedy nearest-walkable-stop traversal using exact Dijkstra distances
  const remaining = [...pendingStops];
  const orderedStops: PullRouteStop[] = [];
  const unreachableStops: UnreachablePullStop[] = [];
  const walkPathPoints: Point2D[] = [];

  let currentNodeId = startNodeId;

  while (remaining.length > 0) {
    const { dist: distMap, prev: prevMap } = runDijkstra(nodes, currentNodeId);

    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = distMap.get(remaining[i].nodeId) ?? Infinity;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    if (bestIdx === -1 || bestDist === Infinity) {
      // Remaining stops have no routable door path from current location
      remaining.forEach((stop) => {
        unreachableStops.push({
          mapZone: stop.mapZone,
          displayLabel: stop.displayLabel,
          point: stop.point,
          reason: `No routable door path connecting ${startZoneName} to ${stop.mapZone}`,
          items: stop.items,
        });
      });
      break;
    }

    const chosen = remaining.splice(bestIdx, 1)[0];
    const legPoints = reconstructPath(nodes, prevMap, chosen.nodeId);
    if (legPoints.length > 0) {
      if (walkPathPoints.length > 0) {
        walkPathPoints.push(...legPoints.slice(1));
      } else {
        walkPathPoints.push(...legPoints);
      }
    }

    orderedStops.push({
      step: orderedStops.length + 1,
      mapZone: chosen.mapZone,
      displayLabel: chosen.displayLabel,
      point: chosen.point,
      items: chosen.items,
    });
    currentNodeId = chosen.nodeId;
  }

  return {
    startPoint,
    orderedStops,
    unreachableStops,
    unmappedItems,
    walkPathPoints,
    alternateDots: [],
  };
}

/**
 * Multi-location door-aware pull route optimizer.
 * For each SKU with 1 or more stocked locations, dynamically chooses the most efficient
 * reachable stop from `startArea` using the exact corridor-spine + routable-door graph,
 * preferring stops that are closest and consolidate multiple unpicked SKUs.
 * Non-chosen stocked locations are returned as `alternateDots` so users can see all
 * tagged locations on the map alongside the recommended pull path.
 */
export function computeOptimalMultiLocationRoute(params: {
  startArea: string;
  zoneCoords: Record<string, EditableZoneCoord>;
  doors: FloorMapDoor[];
  itemGroups: MultiLocationCandidateGroup[];
  unmappedItems: { catalogNo: string; description: string }[];
}): DoorAwareRouteResult {
  const { startArea, zoneCoords, doors, itemGroups, unmappedItems } = params;

  const startCoord = startArea ? zoneCoords[startArea] : undefined;
  const startCenter = startCoord ? getZoneCenter(startCoord) : { cx: 200, cy: 150 };
  const startPoint: Point2D = { x: startCenter.cx, y: startCenter.cy };

  if (!startArea || !startCoord || itemGroups.length === 0) {
    return {
      startPoint,
      orderedStops: [],
      unreachableStops: [],
      unmappedItems,
      walkPathPoints: [],
      alternateDots: [],
    };
  }

  // Build navigable graph strictly from zone internal spines + routable doors
  const nodes = new Map<string, GraphNode>();
  const addNode = (id: string, x: number, y: number, zone?: string) => {
    if (!nodes.has(id)) {
      nodes.set(id, { id, x, y, zone, edges: [] });
    }
    return nodes.get(id)!;
  };
  const connect = (aId: string, bId: string) => {
    const a = nodes.get(aId);
    const b = nodes.get(bId);
    if (!a || !b || aId === bId) return;
    const w = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    a.edges.push({ to: bId, weight: w });
    b.edges.push({ to: aId, weight: w });
  };

  interface ZoneSpineData {
    vertices: { id: string; pt: Point2D }[];
    attachments: { segIdx: number; t: number; nodeId: string }[];
  }
  const zoneSpines = new Map<string, ZoneSpineData>();

  Object.entries(zoneCoords).forEach(([zoneName, coord]) => {
    const spinePts = getZoneWalkableSpine(coord);
    const vertices = spinePts.map((pt, idx) => {
      const id = `spine::${zoneName}::${idx}`;
      addNode(id, pt.x, pt.y, zoneName);
      return { id, pt };
    });
    zoneSpines.set(zoneName, { vertices, attachments: [] });
  });

  const attachPointToZone = (zoneName: string, nodeId: string, pt: Point2D) => {
    const spine = zoneSpines.get(zoneName);
    if (!spine || spine.vertices.length === 0) return;

    if (spine.vertices.length === 1) {
      connect(nodeId, spine.vertices[0].id);
      return;
    }

    let bestSegIdx = 0;
    let bestProj = projectPointToSegment(pt, spine.vertices[0].pt, spine.vertices[1].pt);
    for (let i = 1; i < spine.vertices.length - 1; i++) {
      const candidate = projectPointToSegment(pt, spine.vertices[i].pt, spine.vertices[i + 1].pt);
      if (candidate.dist < bestProj.dist) {
        bestProj = candidate;
        bestSegIdx = i;
      }
    }

    const projId = `proj::${zoneName}::${nodeId}`;
    addNode(projId, bestProj.pt.x, bestProj.pt.y, zoneName);
    connect(nodeId, projId);
    spine.attachments.push({ segIdx: bestSegIdx, t: bestProj.t, nodeId: projId });
  };

  const startNodeId = 'route::start';
  addNode(startNodeId, startPoint.x, startPoint.y, startArea);
  attachPointToZone(startArea, startNodeId, startPoint);

  // Group all candidate targets across all SKUs by physical stop key (mapZone + fixtureId)
  interface CandidateStopBucket {
    key: string;
    nodeId: string;
    mapZone: string;
    displayLabel: string;
    point: Point2D;
    candidatesByCat: Map<string, PullRouteItemTarget>;
  }

  const stopBuckets = new Map<string, CandidateStopBucket>();
  const groupByCat = new Map<string, MultiLocationCandidateGroup>();

  itemGroups.forEach((group) => {
    const catKey = group.catalogNo.toLowerCase();
    groupByCat.set(catKey, group);
    group.candidates.forEach((cand) => {
      const stopKey = `${cand.mapZone}::${cand.fixtureId || 'zone'}`;
      let bucket = stopBuckets.get(stopKey);
      if (!bucket) {
        const nodeId = `stop::${stopKey}`;
        addNode(nodeId, cand.point.x, cand.point.y, cand.mapZone);
        attachPointToZone(cand.mapZone, nodeId, cand.point);
        bucket = {
          key: stopKey,
          nodeId,
          mapZone: cand.mapZone,
          displayLabel: cand.fixtureLabel
            ? `${cand.mapZone} • ${cand.fixtureLabel}`
            : cand.mapZone,
          point: cand.point,
          candidatesByCat: new Map<string, PullRouteItemTarget>(),
        };
        stopBuckets.set(stopKey, bucket);
      }
      if (!bucket.candidatesByCat.has(catKey)) {
        bucket.candidatesByCat.set(catKey, cand);
      }
    });
  });

  // Add ONLY routable doors & open doorways to the graph
  doors.forEach((door) => {
    if (!door.routable) return;
    const { zoneA, zoneB } = detectDoorZones(door, zoneCoords);
    if (!zoneA || !zoneB || zoneA === zoneB) return;
    const doorNodeId = `door::${door.id}`;
    addNode(doorNodeId, door.x, door.y);
    attachPointToZone(zoneA, doorNodeId, { x: door.x, y: door.y });
    attachPointToZone(zoneB, doorNodeId, { x: door.x, y: door.y });
  });

  // Stitch each zone's spine segments sequentially
  zoneSpines.forEach((spine) => {
    for (let segIdx = 0; segIdx < spine.vertices.length - 1; segIdx++) {
      const segAttachments = spine.attachments
        .filter((a) => a.segIdx === segIdx)
        .sort((a, b) => a.t - b.t);
      let prevId = spine.vertices[segIdx].id;
      for (const att of segAttachments) {
        connect(prevId, att.nodeId);
        prevId = att.nodeId;
      }
      connect(prevId, spine.vertices[segIdx + 1].id);
    }
  });

  const unpickedCats = new Set<string>(itemGroups.map((g) => g.catalogNo.toLowerCase()));
  const chosenStopKeyByCat = new Map<string, string>();
  const orderedStops: PullRouteStop[] = [];
  const unreachableStops: UnreachablePullStop[] = [];
  const walkPathPoints: Point2D[] = [];

  let currentNodeId = startNodeId;
  const bucketList = Array.from(stopBuckets.values());

  while (unpickedCats.size > 0) {
    const { dist: distMap, prev: prevMap } = runDijkstra(nodes, currentNodeId);

    let bestBucket: CandidateStopBucket | null = null;
    let bestScore = Infinity;
    let bestRawDist = Infinity;

    for (const bucket of bucketList) {
      let coveredCount = 0;
      bucket.candidatesByCat.forEach((_, catKey) => {
        if (unpickedCats.has(catKey)) coveredCount += 1;
      });
      if (coveredCount === 0) continue;

      const d = distMap.get(bucket.nodeId) ?? Infinity;
      if (d === Infinity) continue;

      // Prefer closest stop, with consolidation bonus when one stop fulfills multiple SKUs
      const score = d / (1 + (coveredCount - 1) * 0.35);
      if (score < bestScore - 0.01 || (Math.abs(score - bestScore) <= 0.01 && d < bestRawDist)) {
        bestScore = score;
        bestRawDist = d;
        bestBucket = bucket;
      }
    }

    if (!bestBucket) {
      // Remaining unpicked SKUs have no reachable location from startArea
      const unreachByStop = new Map<
        string,
        { mapZone: string; displayLabel: string; point: Point2D; items: PullRouteItemTarget[] }
      >();

      unpickedCats.forEach((catKey) => {
        const group = groupByCat.get(catKey);
        if (!group || group.candidates.length === 0) return;
        const primary = group.candidates[0];
        const altAddresses = Array.from(
          new Set(
            group.candidates
              .slice(1)
              .map((c) => c.address)
              .filter((addr) => addr !== primary.address)
          )
        );
        const enriched: PullRouteItemTarget = {
          ...primary,
          alternateLocationCount: altAddresses.length,
          alternateAddresses: altAddresses,
        };
        const stopKey = `${primary.mapZone}::${primary.fixtureId || 'zone'}`;
        chosenStopKeyByCat.set(catKey, stopKey);
        const displayLabel = primary.fixtureLabel
          ? `${primary.mapZone} • ${primary.fixtureLabel}`
          : primary.mapZone;
        const existing = unreachByStop.get(stopKey);
        if (existing) {
          existing.items.push(enriched);
        } else {
          unreachByStop.set(stopKey, {
            mapZone: primary.mapZone,
            displayLabel,
            point: primary.point,
            items: [enriched],
          });
        }
      });

      unreachByStop.forEach((entry) => {
        unreachableStops.push({
          mapZone: entry.mapZone,
          displayLabel: entry.displayLabel,
          point: entry.point,
          reason: `No routable door path connecting ${startArea} to ${entry.mapZone}`,
          items: entry.items,
        });
      });
      break;
    }

    const legPoints = reconstructPath(nodes, prevMap, bestBucket.nodeId);
    if (legPoints.length > 0) {
      if (walkPathPoints.length > 0) {
        walkPathPoints.push(...legPoints.slice(1));
      } else {
        walkPathPoints.push(...legPoints);
      }
    }

    const pickedAtStop: PullRouteItemTarget[] = [];
    bestBucket.candidatesByCat.forEach((cand, catKey) => {
      if (!unpickedCats.has(catKey)) return;
      unpickedCats.delete(catKey);
      chosenStopKeyByCat.set(catKey, bestBucket!.key);
      const group = groupByCat.get(catKey);
      const altAddresses = group
        ? Array.from(
            new Set(
              group.candidates
                .map((c) => c.address)
                .filter((addr) => addr !== cand.address)
            )
          )
        : [];
      pickedAtStop.push({
        ...cand,
        alternateLocationCount: altAddresses.length,
        alternateAddresses: altAddresses,
      });
    });

    orderedStops.push({
      step: orderedStops.length + 1,
      mapZone: bestBucket.mapZone,
      displayLabel: bestBucket.displayLabel,
      point: bestBucket.point,
      items: pickedAtStop,
    });
    currentNodeId = bestBucket.nodeId;
  }

  // Build alternate dots for every non-chosen stocked location of items on the pull list
  const alternateDots: AlternateRouteDot[] = [];
  const seenAltKeys = new Set<string>();
  itemGroups.forEach((group) => {
    const catKey = group.catalogNo.toLowerCase();
    const chosenStopKey = chosenStopKeyByCat.get(catKey);
    group.candidates.forEach((cand) => {
      const stopKey = `${cand.mapZone}::${cand.fixtureId || 'zone'}`;
      if (stopKey === chosenStopKey) return;
      const dedupeKey = `${catKey}::${stopKey}`;
      if (seenAltKeys.has(dedupeKey)) return;
      seenAltKeys.add(dedupeKey);
      alternateDots.push({
        catalogNo: cand.catalogNo,
        mapZone: cand.mapZone,
        fixtureId: cand.fixtureId,
        address: cand.address,
        point: cand.point,
      });
    });
  });

  return {
    startPoint,
    orderedStops,
    unreachableStops,
    unmappedItems,
    walkPathPoints,
    alternateDots,
  };
}

const GENERIC_FIXTURE_LABELS = new Set([
  'cart',
  'rack',
  'aisle',
  'cabinet',
  'shelf',
  'bin',
  'unit',
  'storage',
]);

/**
 * Helper to find the best matching interior fixture (cart/rack/aisle/cabinet) for a supply location
 * across the primary inventory area AND any sub-rooms linked via parentArea (e.g., Control Rooms).
 */
export function resolveLocationOnBlueprint(params: {
  area: string;
  assetName?: string;
  zoneCoords: Record<string, EditableZoneCoord>;
}): { mapZone: string; fixture?: FloorMapFixture; point: Point2D } | null {
  const { area, assetName, zoneCoords } = params;
  const areaLower = area.trim().toLowerCase();
  const assetLower = (assetName || '').trim().toLowerCase();

  // Gather primary matching zone plus any linked sub-rooms (e.g. Lab 2 Control -> parentArea: Lab 2)
  const matchingZones = Object.entries(zoneCoords).filter(([zoneName, coord]) => {
    if (zoneName.toLowerCase() === areaLower) return true;
    if (coord.parentArea && coord.parentArea.trim().toLowerCase() === areaLower) return true;
    return false;
  });

  if (matchingZones.length === 0) return null;

  if (assetLower) {
    // 1. Strict priority: exact explicit assetName link across primary room & linked Control Rooms
    for (const [zoneName, coord] of matchingZones) {
      const fixtures = coord.fixtures || [];
      const exactAsset = fixtures.find(
        (f) => f.assetName && f.assetName.trim().toLowerCase() === assetLower
      );
      if (exactAsset) {
        return {
          mapZone: zoneName,
          fixture: exactAsset,
          point: {
            x: coord.x + exactAsset.offsetX + exactAsset.w / 2,
            y: coord.y + exactAsset.offsetY + exactAsset.h / 2,
          },
        };
      }
    }

    // 2. Exact fixture label match (only for fixtures not explicitly linked to a different unit)
    for (const [zoneName, coord] of matchingZones) {
      const fixtures = coord.fixtures || [];
      const exactLabel = fixtures.find(
        (f) =>
          (!f.assetName || f.assetName.trim().toLowerCase() === assetLower) &&
          f.label.trim().toLowerCase() === assetLower
      );
      if (exactLabel) {
        return {
          mapZone: zoneName,
          fixture: exactLabel,
          point: {
            x: coord.x + exactLabel.offsetX + exactLabel.w / 2,
            y: coord.y + exactLabel.offsetY + exactLabel.h / 2,
          },
        };
      }
    }

    // 3. Unambiguous partial match (reject generic words like "cart" and ambiguous multi-matches)
    if (assetLower.length >= 5 && !GENERIC_FIXTURE_LABELS.has(assetLower)) {
      const partialMatches: { mapZone: string; coord: EditableZoneCoord; fixture: FloorMapFixture }[] =
        [];

      for (const [zoneName, coord] of matchingZones) {
        const fixtures = coord.fixtures || [];
        for (const f of fixtures) {
          const fAsset = (f.assetName || '').trim().toLowerCase();
          const fLabel = f.label.trim().toLowerCase();

          // Never steal items via partial match from a fixture explicitly linked to another unit
          if (fAsset && fAsset !== assetLower) {
            if (
              fAsset.length >= 5 &&
              !GENERIC_FIXTURE_LABELS.has(fAsset) &&
              (assetLower.includes(fAsset) || fAsset.includes(assetLower))
            ) {
              partialMatches.push({ mapZone: zoneName, coord, fixture: f });
            }
            continue;
          }

          if (
            fLabel.length >= 5 &&
            !GENERIC_FIXTURE_LABELS.has(fLabel) &&
            (assetLower.includes(fLabel) || fLabel.includes(assetLower))
          ) {
            partialMatches.push({ mapZone: zoneName, coord, fixture: f });
          }
        }
      }

      if (partialMatches.length === 1) {
        const { mapZone, coord, fixture } = partialMatches[0];
        return {
          mapZone,
          fixture,
          point: {
            x: coord.x + fixture.offsetX + fixture.w / 2,
            y: coord.y + fixture.offsetY + fixture.h / 2,
          },
        };
      }
    }
  }

  // 4. Fallback to primary area zone center (prefer direct name match over sub-room)
  const primaryMatch =
    matchingZones.find(([zoneName]) => zoneName.toLowerCase() === areaLower) || matchingZones[0];
  const [mapZone, coord] = primaryMatch;
  const center = getZoneCenter(coord);
  return {
    mapZone,
    point: { x: center.cx, y: center.cy },
  };
}
