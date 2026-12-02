import { SupplyLocation } from '../types/inventory';

export interface LocationToken {
  level:
    | 'area'
    | 'asset'
    | 'level'
    | 'storageType'
    | 'storageNumber'
    | 'position'
    | 'section'
    | 'coordinate';
  label: string;
  value: string;
  pillColorClass?: string;
}

/**
 * Keeps sub-zone / door text concise (no redundant "Section" suffix).
 * e.g. "Left" -> "Left", "Right Door" -> "Right Door"
 */
export function formatSection(val?: string): string {
  if (!val || !val.trim()) return '';
  return val.trim();
}

/**
 * Formats the vertical tier cleanly without fixture tags:
 * - level="4" => "L4"
 * - Legacy fallback when level is absent: storageNumber="4" => "L4"
 */
export function formatVerticalTier(
  level?: string,
  _type?: string,
  legacyNum?: string
): string {
  const cleanLevel = (level || '').trim().replace(/^L/i, '');
  if (cleanLevel) {
    return `L${cleanLevel}`;
  }

  const cleanLegacyNum = (legacyNum || '').trim();
  if (!cleanLegacyNum) return '';
  if (/^\d+$/.test(cleanLegacyNum)) {
    return `L${cleanLegacyNum}`;
  }
  return cleanLegacyNum;
}

/**
 * Dynamic Address Rule:
 * Displays only configured tiers in exact physical order:
 * Area › Unit › Sub-Zone › Level › Position › Coordinate
 * Example: EP Supply Room 2 › Rack 2 › Left › L4 › P3 (Bin) › A2
 */
export function getDynamicBreadcrumbTokens(loc: Partial<SupplyLocation>): LocationToken[] {
  const tokens: LocationToken[] = [];

  if (loc.area && loc.area.trim()) {
    tokens.push({
      level: 'area',
      label: 'Zone',
      value: loc.area.trim(),
    });
  }

  if (loc.asset && loc.asset.trim()) {
    tokens.push({
      level: 'asset',
      label: 'Unit',
      value: loc.asset.trim(),
    });
  }

  if (loc.section && loc.section.trim()) {
    tokens.push({
      level: 'section',
      label: 'Sub-Zone',
      value: formatSection(loc.section),
    });
  }

  const tierStr = formatVerticalTier(loc.level, loc.storageType, loc.storageNumber);
  if (tierStr) {
    tokens.push({
      level: 'level',
      label: 'Level',
      value: tierStr,
    });
  }

  if (loc.position && loc.position.trim()) {
    tokens.push({
      level: 'position',
      label: 'Pos',
      value: loc.position.trim(),
    });
  }

  if (loc.coordinate && loc.coordinate.trim()) {
    tokens.push({
      level: 'coordinate',
      label: 'Grid',
      value: loc.coordinate.trim().toUpperCase(),
    });
  }

  return tokens;
}

export function formatDynamicAddress(
  loc: Partial<SupplyLocation>,
  separator: string = ' › '
): string {
  const tokens = getDynamicBreadcrumbTokens(loc);
  if (tokens.length === 0) return 'Unassigned';
  return tokens.map((t) => t.value).join(separator);
}