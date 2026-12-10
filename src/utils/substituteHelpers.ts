import { Supply, SubstituteLink } from '../types/inventory';

export interface LinkedPrimaryRef {
  catalogNo: string;
  description: string;
  isBackorder: boolean;
}

export interface BackupSubStatus {
  /** True when this SKU is linked as a Type 2 Backup Sub (backorder-only alternate) for at least one primary SKU. */
  isBackupSub: boolean;
  /** True when this SKU should be included in Huddle, Watchlist, Burn, Par Drift, and Forecast reports. */
  isActiveForReporting: boolean;
  /** Primary SKUs that designate this item as their Type 2 Backup Sub. */
  primaryItems: LinkedPrimaryRef[];
  /** Subset of primaryItems currently tagged with lifecycleStatus === 'backorder'. */
  activeBackorderPrimaries: LinkedPrimaryRef[];
}

/**
 * Resolves whether a given catalog item is a Type 2 Backup Substitute (backorder-only)
 * and whether it is currently dormant (suppressed from operational reports) or activated
 * because at least one linked primary item is on backorder.
 */
export function getBackupSubStatus(
  catalogNo: string,
  supplies: Supply[],
  substituteLinks: SubstituteLink[]
): BackupSubStatus {
  const targetUpper = catalogNo.trim().toUpperCase();
  if (!targetUpper || !substituteLinks || substituteLinks.length === 0) {
    return {
      isBackupSub: false,
      isActiveForReporting: true,
      primaryItems: [],
      activeBackorderPrimaries: [],
    };
  }

  const backupLinks = substituteLinks.filter(
    (link) =>
      link.relationType === 'backup_only' &&
      link.targetCatalogNo.trim().toUpperCase() === targetUpper
  );

  if (backupLinks.length === 0) {
    return {
      isBackupSub: false,
      isActiveForReporting: true,
      primaryItems: [],
      activeBackorderPrimaries: [],
    };
  }

  const supplyByCat = new Map<string, Supply>();
  for (const s of supplies) {
    supplyByCat.set(s.catalogNo.trim().toUpperCase(), s);
  }

  const seenPrimary = new Set<string>();
  const primaryItems: LinkedPrimaryRef[] = [];

  for (const link of backupLinks) {
    const srcUpper = link.sourceCatalogNo.trim().toUpperCase();
    if (!srcUpper || seenPrimary.has(srcUpper)) continue;
    seenPrimary.add(srcUpper);

    const primarySupply = supplyByCat.get(srcUpper);
    primaryItems.push({
      catalogNo: primarySupply?.catalogNo || link.sourceCatalogNo,
      description: primarySupply?.description || link.sourceCatalogNo,
      isBackorder: primarySupply?.lifecycleStatus === 'backorder',
    });
  }

  const activeBackorderPrimaries = primaryItems.filter((p) => p.isBackorder);

  return {
    isBackupSub: true,
    isActiveForReporting: activeBackorderPrimaries.length > 0,
    primaryItems,
    activeBackorderPrimaries,
  };
}

/**
 * Returns the set of uppercase catalog numbers that are Type 2 Backup Substitutes
 * whose linked primary items are NOT currently on backorder.
 * Items in this set are excluded from Huddle Critical, Watchlists, Burn Heatmaps,
 * Par Drift, and Physician Forecasts until a linked primary is marked 'backorder'.
 */
export function getSuppressedBackupCatalogSet(
  supplies: Supply[],
  substituteLinks: SubstituteLink[]
): Set<string> {
  const suppressed = new Set<string>();
  if (!substituteLinks || substituteLinks.length === 0) return suppressed;

  const supplyByCat = new Map<string, Supply>();
  for (const s of supplies) {
    supplyByCat.set(s.catalogNo.trim().toUpperCase(), s);
  }

  // Group backup_only links by target (backup sub) catalog number
  const primariesByBackup = new Map<string, Set<string>>();
  for (const link of substituteLinks) {
    if (link.relationType !== 'backup_only') continue;
    const targetUpper = link.targetCatalogNo.trim().toUpperCase();
    const sourceUpper = link.sourceCatalogNo.trim().toUpperCase();
    if (!targetUpper || !sourceUpper || targetUpper === sourceUpper) continue;
    if (!primariesByBackup.has(targetUpper)) {
      primariesByBackup.set(targetUpper, new Set());
    }
    primariesByBackup.get(targetUpper)!.add(sourceUpper);
  }

  primariesByBackup.forEach((primarySet, backupUpper) => {
    let anyPrimaryOnBackorder = false;
    for (const primaryUpper of primarySet) {
      if (supplyByCat.get(primaryUpper)?.lifecycleStatus === 'backorder') {
        anyPrimaryOnBackorder = true;
        break;
      }
    }
    if (!anyPrimaryOnBackorder) {
      suppressed.add(backupUpper);
    }
  });

  return suppressed;
}
