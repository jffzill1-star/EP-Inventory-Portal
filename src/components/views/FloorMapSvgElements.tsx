import React from 'react';
import type { FloorMapDoor, FloorMapFixture } from '../../context/InventoryContext';

interface DoorSvgProps {
  door: FloorMapDoor;
  isSelected: boolean;
  editMode: boolean;
  invScale: number;
}

/**
 * Architectural blueprint door & opening renderer.
 * Supports single swing, double swing, sliding pocket, and doorless open thresholds,
 * with explicit visual feedback for sterile/no-route doors.
 */
export const FloorMapDoorSvg: React.FC<DoorSvgProps> = ({
  door,
  isSelected,
  editMode,
  invScale,
}) => {
  const halfW = door.width / 2;
  const strokeMain = !door.routable
    ? '#DC2626'
    : isSelected
    ? '#0078D4'
    : '#1E293B';
  const arcColor = !door.routable ? '#EF4444' : '#64748B';
  const hitPad = Math.max(12, 16 * invScale);

  return (
    <g
      transform={`translate(${door.x}, ${door.y}) rotate(${door.rotation})`}
      data-door-id={door.id}
      className={editMode ? 'cursor-move' : 'pointer-events-none'}
    >
      {/* Generous invisible touch hit area in Edit Mode (covers both in & out swing sides) */}
      {editMode && (
        <rect
          x={-halfW - 6}
          y={-Math.max(door.width * 0.85, hitPad)}
          width={door.width + 12}
          height={Math.max(door.width * 0.85, hitPad) * 2}
          fill="transparent"
        />
      )}

      {/* Selected highlight box in Edit Mode */}
      {editMode && isSelected && (
        <rect
          x={-halfW - 4 * invScale}
          y={-8 * invScale}
          width={door.width + 8 * invScale}
          height={16 * invScale}
          rx={4 * invScale}
          fill="#DBEAFE"
          fillOpacity={0.55}
          stroke="#0078D4"
          strokeWidth={1.4 * invScale}
          strokeDasharray={`${3 * invScale} ${2 * invScale}`}
        />
      )}

      {/* Wall break mask so the doorway cleanly opens the room border */}
      <rect
        x={-halfW}
        y={-3.5}
        width={door.width}
        height={7}
        fill="#F8FAFC"
      />

      {/* Wall jamb caps on both ends */}
      <line x1={-halfW} y1={-4.5} x2={-halfW} y2={4.5} stroke={strokeMain} strokeWidth={2} />
      <line x1={halfW} y1={-4.5} x2={halfW} y2={4.5} stroke={strokeMain} strokeWidth={2} />

      {door.kind === 'single' && (() => {
        const hingeSide = door.hingeSide === 'right' ? 'right' : 'left';
        const swingDir = door.swingDirection === 'in' ? 'in' : 'out';
        const leafLen = door.width * 0.78;
        const hingeX = hingeSide === 'right' ? halfW : -halfW;
        const swingSign = swingDir === 'in' ? 1 : -1;
        const tipY = swingSign * leafLen;
        const closedX = hingeSide === 'right' ? halfW - leafLen : -halfW + leafLen;
        const sweepFlag = (hingeSide === 'right') === (swingDir === 'in') ? 1 : 0;

        return (
          <g>
            {/* Hinged single leaf on left or right jamb, swinging out (-Y) or in (+Y) */}
            <line
              x1={hingeX}
              y1={0}
              x2={hingeX}
              y2={tipY}
              stroke={strokeMain}
              strokeWidth={2.2}
              strokeLinecap="round"
            />
            {/* Hinge dot */}
            <circle cx={hingeX} cy={0} r={1.8} fill={strokeMain} />
            {/* Quarter-circle swing arc */}
            <path
              d={`M ${hingeX} ${tipY} A ${leafLen} ${leafLen} 0 0 ${sweepFlag} ${closedX} 0`}
              fill="none"
              stroke={arcColor}
              strokeWidth={1.1}
              strokeDasharray="3 2"
            />
          </g>
        );
      })()}

      {door.kind === 'double' && (
        <g>
          {/* Left leaf */}
          <line
            x1={-halfW}
            y1={0}
            x2={-halfW}
            y2={-halfW * 0.88}
            stroke={strokeMain}
            strokeWidth={2.1}
            strokeLinecap="round"
          />
          <path
            d={`M ${-halfW} ${-halfW * 0.88} A ${halfW * 0.88} ${halfW * 0.88} 0 0 1 0 0`}
            fill="none"
            stroke={arcColor}
            strokeWidth={1.1}
            strokeDasharray="3 2"
          />
          {/* Right leaf */}
          <line
            x1={halfW}
            y1={0}
            x2={halfW}
            y2={-halfW * 0.88}
            stroke={strokeMain}
            strokeWidth={2.1}
            strokeLinecap="round"
          />
          <path
            d={`M ${halfW} ${-halfW * 0.88} A ${halfW * 0.88} ${halfW * 0.88} 0 0 0 0 0`}
            fill="none"
            stroke={arcColor}
            strokeWidth={1.1}
            strokeDasharray="3 2"
          />
        </g>
      )}

      {door.kind === 'sliding' && (
        <g>
          {/* Parallel track guide */}
          <line
            x1={-halfW}
            y1={0}
            x2={halfW}
            y2={0}
            stroke={arcColor}
            strokeWidth={1}
            strokeDasharray="2 2"
          />
          {/* Left sliding panel */}
          <line
            x1={-halfW + 1}
            y1={-2.5}
            x2={2}
            y2={-2.5}
            stroke={strokeMain}
            strokeWidth={2.5}
            strokeLinecap="round"
          />
          {/* Right sliding panel */}
          <line
            x1={-2}
            y1={2.5}
            x2={halfW - 1}
            y2={2.5}
            stroke={strokeMain}
            strokeWidth={2.5}
            strokeLinecap="round"
          />
        </g>
      )}

      {door.kind === 'opening' && (
        <g>
          {/* Doorless architectural pass-through threshold */}
          <line
            x1={-halfW + 2}
            y1={0}
            x2={halfW - 2}
            y2={0}
            stroke={!door.routable ? '#EF4444' : '#059669'}
            strokeWidth={1.3}
            strokeDasharray="3 3"
          />
        </g>
      )}

      {/* Sterile / No-Route badge */}
      {!door.routable && (
        <g transform={`rotate(${-door.rotation})`}>
          <circle
            cx={0}
            cy={0}
            r={Math.min(7.5, 6 * invScale)}
            fill="#DC2626"
            stroke="#FFFFFF"
            strokeWidth={1.2 * invScale}
          />
          <path
            d={`M ${-2.4 * Math.min(1.2, invScale)} ${-2.4 * Math.min(1.2, invScale)} L ${
              2.4 * Math.min(1.2, invScale)
            } ${2.4 * Math.min(1.2, invScale)} M ${2.4 * Math.min(1.2, invScale)} ${
              -2.4 * Math.min(1.2, invScale)
            } L ${-2.4 * Math.min(1.2, invScale)} ${2.4 * Math.min(1.2, invScale)}`}
            stroke="#FFFFFF"
            strokeWidth={1.4 * Math.min(1.2, invScale)}
            strokeLinecap="round"
          />
        </g>
      )}
    </g>
  );
};

interface FixtureSvgProps {
  areaName: string;
  zoneX: number;
  zoneY: number;
  fixture: FloorMapFixture;
  skuCount: number;
  isSelected: boolean;
  editMode: boolean;
  opacity: number;
  invScale: number;
  forceShowLabel?: boolean;
}

/**
 * Interior blueprint fixture renderer for Carts, Racks, Aisles, and Cabinets.
 * Progressively fades into view as the user zooms into a room in View Mode.
 */
export const FloorMapFixtureSvg: React.FC<FixtureSvgProps> = ({
  areaName,
  zoneX,
  zoneY,
  fixture,
  skuCount,
  isSelected,
  editMode,
  opacity,
  invScale,
  forceShowLabel = false,
}) => {
  if (opacity <= 0.02) return null;

  const fx = zoneX + fixture.offsetX;
  const fy = zoneY + fixture.offsetY;
  const fw = fixture.w;
  const fh = fixture.h;
  const cx = fx + fw / 2;
  const cy = fy + fh / 2;

  const palette =
    fixture.kind === 'cart'
      ? { fill: '#EFF6FF', stroke: '#2563EB', text: '#1E3A8A' }
      : fixture.kind === 'rack'
      ? { fill: '#ECFDF5', stroke: '#059669', text: '#065F46' }
      : fixture.kind === 'aisle'
      ? { fill: '#F5F3FF', stroke: '#7C3AED', text: '#4C1D95' }
      : { fill: '#FFFBEB', stroke: '#D97706', text: '#78350F' };

  const activeStroke = isSelected ? '#0F172A' : palette.stroke;
  const baseFontSize = Math.max(4.8, Math.min(8.5, Math.min(fw * 0.24, fh * 0.42)));
  const fontSize = forceShowLabel
    ? Math.max(3.6, Math.min(8.5, Math.max(baseFontSize, 6.2 * invScale)))
    : baseFontSize;
  const cornerRadius = Math.max(0.8, Math.min(fixture.kind === 'cart' ? 4 : 2, fw / 3, fh / 3));
  const hitPadX = fw < 18 ? (18 - fw) / 2 : 0;
  const hitPadY = fh < 18 ? (18 - fh) / 2 : 0;
  const showLabel = forceShowLabel || isSelected || (fw >= 14 && fh >= 10);
  const labelNeedsHalo = forceShowLabel && (fw < 16 || fh < 12);

  return (
    <g
      opacity={opacity}
      data-fixture-id={fixture.id}
      data-fixture-area={areaName}
      className={editMode ? 'cursor-move' : 'cursor-pointer'}
    >
      {/* Invisible generous touch hit-area for slim fixtures (4px–17px) */}
      {(hitPadX > 0 || hitPadY > 0) && (
        <rect
          x={fx - hitPadX}
          y={fy - hitPadY}
          width={fw + hitPadX * 2}
          height={fh + hitPadY * 2}
          fill="transparent"
        />
      )}

      {/* Main fixture body */}
      <rect
        x={fx}
        y={fy}
        width={fw}
        height={fh}
        rx={cornerRadius}
        fill={palette.fill}
        stroke={activeStroke}
        strokeWidth={isSelected ? 1.6 : 1}
      />

      {/* Distinct blueprint details by fixture type & rotation (guarded for slim 4px+ fixtures) */}
      {(() => {
        const rot = (((fixture.rotation || 0) % 360) + 360) % 360;
        const isVertical = rot === 90 || rot === 270;

        if (fixture.kind === 'cart' && fw >= 11 && fh >= 11) {
          return (
            <g pointerEvents="none">
              {/* Caster wheel dots */}
              <circle cx={fx + 3} cy={fy + 3} r={1.2} fill={palette.stroke} />
              <circle cx={fx + fw - 3} cy={fy + 3} r={1.2} fill={palette.stroke} />
              <circle cx={fx + 3} cy={fy + fh - 3} r={1.2} fill={palette.stroke} />
              <circle cx={fx + fw - 3} cy={fy + fh - 3} r={1.2} fill={palette.stroke} />
              {/* Push handle edge matching 0/90/180/270 orientation */}
              {rot === 0 && fw >= 14 && (
                <line
                  x1={fx + 4}
                  y1={fy - 1.5}
                  x2={fx + fw - 4}
                  y2={fy - 1.5}
                  stroke={palette.stroke}
                  strokeWidth={1.3}
                  strokeLinecap="round"
                />
              )}
              {rot === 90 && fh >= 14 && (
                <line
                  x1={fx + fw + 1.5}
                  y1={fy + 4}
                  x2={fx + fw + 1.5}
                  y2={fy + fh - 4}
                  stroke={palette.stroke}
                  strokeWidth={1.3}
                  strokeLinecap="round"
                />
              )}
              {rot === 180 && fw >= 14 && (
                <line
                  x1={fx + 4}
                  y1={fy + fh + 1.5}
                  x2={fx + fw - 4}
                  y2={fy + fh + 1.5}
                  stroke={palette.stroke}
                  strokeWidth={1.3}
                  strokeLinecap="round"
                />
              )}
              {rot === 270 && fh >= 14 && (
                <line
                  x1={fx - 1.5}
                  y1={fy + 4}
                  x2={fx - 1.5}
                  y2={fy + fh - 4}
                  stroke={palette.stroke}
                  strokeWidth={1.3}
                  strokeLinecap="round"
                />
              )}
            </g>
          );
        }

        if (fixture.kind === 'rack' && fw >= 8 && fh >= 8) {
          return isVertical ? (
            <g pointerEvents="none" opacity={0.45}>
              <line x1={fx + fw * 0.33} y1={fy + 2} x2={fx + fw * 0.33} y2={fy + fh - 2} stroke={palette.stroke} strokeWidth={0.7} />
              <line x1={fx + fw * 0.67} y1={fy + 2} x2={fx + fw * 0.67} y2={fy + fh - 2} stroke={palette.stroke} strokeWidth={0.7} />
            </g>
          ) : (
            <g pointerEvents="none" opacity={0.45}>
              <line x1={fx + 2} y1={fy + fh * 0.33} x2={fx + fw - 2} y2={fy + fh * 0.33} stroke={palette.stroke} strokeWidth={0.7} />
              <line x1={fx + 2} y1={fy + fh * 0.67} x2={fx + fw - 2} y2={fy + fh * 0.67} stroke={palette.stroke} strokeWidth={0.7} />
            </g>
          );
        }

        if (fixture.kind === 'aisle' && fw >= 6 && fh >= 6) {
          return isVertical ? (
            <g pointerEvents="none" opacity={0.55}>
              <line
                x1={cx}
                y1={fy + 3}
                x2={cx}
                y2={fy + fh - 3}
                stroke={palette.stroke}
                strokeWidth={0.9}
                strokeDasharray="2 2"
              />
            </g>
          ) : (
            <g pointerEvents="none" opacity={0.55}>
              <line
                x1={fx + 3}
                y1={cy}
                x2={fx + fw - 3}
                y2={cy}
                stroke={palette.stroke}
                strokeWidth={0.9}
                strokeDasharray="2 2"
              />
            </g>
          );
        }

        if (fixture.kind === 'cabinet' && fw >= 6 && fh >= 6) {
          return isVertical ? (
            <g pointerEvents="none" opacity={0.6}>
              <line x1={fx + 1} y1={cy} x2={fx + fw - 1} y2={cy} stroke={palette.stroke} strokeWidth={0.8} />
              <line
                x1={rot === 90 ? fx + fw - 1.5 : fx + 1.5}
                y1={fy + 2}
                x2={rot === 90 ? fx + fw - 1.5 : fx + 1.5}
                y2={fy + fh - 2}
                stroke={palette.stroke}
                strokeWidth={1.1}
              />
            </g>
          ) : (
            <g pointerEvents="none" opacity={0.6}>
              <line x1={cx} y1={fy + 1} x2={cx} y2={fy + fh - 1} stroke={palette.stroke} strokeWidth={0.8} />
              <line
                x1={fx + 2}
                y1={rot === 180 ? fy + fh - 1.5 : fy + 1.5}
                x2={fx + fw - 2}
                y2={rot === 180 ? fy + fh - 1.5 : fy + 1.5}
                stroke={palette.stroke}
                strokeWidth={1.1}
              />
            </g>
          );
        }

        return null;
      })()}

      {/* Fixture label (with crisp white halo when zoomed in on compact carts) */}
      {showLabel && (
        <text
          x={cx}
          y={skuCount > 0 && (fh >= 24 || forceShowLabel) ? cy - fontSize * 0.15 : cy + fontSize * 0.35}
          textAnchor="middle"
          fontSize={fontSize}
          fontWeight={800}
          fill={palette.text}
          stroke={labelNeedsHalo ? '#FFFFFF' : undefined}
          strokeWidth={labelNeedsHalo ? Math.max(0.8, fontSize * 0.26) : undefined}
          paintOrder={labelNeedsHalo ? 'stroke fill' : undefined}
          className="pointer-events-none select-none"
        >
          {fixture.label.length > 18 ? `${fixture.label.slice(0, 16)}…` : fixture.label}
        </text>
      )}

      {showLabel && skuCount > 0 && (fh >= 24 || forceShowLabel) && (
        <text
          x={cx}
          y={cy + fontSize * 0.95}
          textAnchor="middle"
          fontSize={Math.max(3.2, fontSize * 0.78)}
          fontWeight={700}
          fill={palette.stroke}
          stroke={labelNeedsHalo ? '#FFFFFF' : undefined}
          strokeWidth={labelNeedsHalo ? Math.max(0.6, fontSize * 0.2) : undefined}
          paintOrder={labelNeedsHalo ? 'stroke fill' : undefined}
          className="pointer-events-none select-none"
        >
          {skuCount} SKU{skuCount === 1 ? '' : 's'}
        </text>
      )}

      {/* Bottom-right resize grip when selected in Edit Mode */}
      {editMode && isSelected && (
        <g
          data-fixture-resize={fixture.id}
          data-fixture-area={areaName}
          className="cursor-nwse-resize"
        >
          <rect
            x={fx + fw - 10 * invScale}
            y={fy + fh - 10 * invScale}
            width={20 * invScale}
            height={20 * invScale}
            fill="transparent"
          />
          <rect
            x={fx + fw - 4.5 * invScale}
            y={fy + fh - 4.5 * invScale}
            width={9 * invScale}
            height={9 * invScale}
            rx={2 * invScale}
            fill="#0F172A"
            stroke="#FFFFFF"
            strokeWidth={1.1 * invScale}
          />
        </g>
      )}
    </g>
  );
};
