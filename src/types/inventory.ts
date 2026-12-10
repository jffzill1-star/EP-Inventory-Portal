/**
 * Core Data Models & Types for EP Inventory Portal
 */

export type CriticalityTier = 'vital' | 'essential' | 'standard';

export type LifecycleStatus =
  | 'active'
  | 'backorder'
  | 'discontinued_burn_down'
  | 'discontinued_replaced';

export type SubstituteRelationType =
  | 'direct_equivalent'
  | 'backup_only'
  | 'conditional_swap'
  | 'permanent_successor';

export interface SubstituteLink {
  id: string;
  sourceCatalogNo: string;
  targetCatalogNo: string;
  targetDescription?: string;
  targetManufacturer?: string;
  isTargetInCatalog: boolean;
  relationType: SubstituteRelationType;
  bidirectional: boolean;
  clinicalNotes?: string;
  specDifferences?: string[];
  verifiedBy: string;
  verifiedAt: string;
}

export interface WebSubstituteCandidate {
  vendor: string;
  catalogNo: string;
  description: string;
  matchType: 'direct_successor' | 'cross_vendor';
  matchingSpecs: string[];
  specDifferences: string[];
  clinicalNotes: string;
}

export interface WebSubstituteSearchResponse {
  candidates: WebSubstituteCandidate[];
  summary: string;
  sources: { title: string; url: string }[];
}

export interface Supply {
  catalogNo: string;
  productId?: string;
  description: string;
  alias?: string;
  quantityOnHand: number;
  parLevel?: number;
  quantityOnOrder?: number;
  notes?: string;
  manufacturer?: string;
  category?: string; // Populated from "Product Type" / "Category" CSV columns
  epicCdm?: string;
  unitCost?: number;
  department?: 'EP' | 'Cath Lab' | 'IR' | 'General';
  criticalityTier?: CriticalityTier;
  rgCritical?: boolean;
  isTrunkStock?: boolean;
  isResearch?: boolean;
  hasNoLocation?: boolean;
  nonBillable?: boolean;
  ifuUrl?: string;
  lastUsedDate?: string;
  lastOrderDate?: string;
  lastReceiptDate?: string;
  dateFirstAdded?: string;
  isArchived?: boolean;
  archivedReason?: 'auto_365d_inactive' | 'manual_batch' | 'manual_item';
  archivedAt?: string;
  lifecycleStatus?: LifecycleStatus;
  backorderEta?: string;
  backorderNote?: string;
  replacedByCatalogNo?: string;
}

export interface Asset {
  area: string;
  asset: string;
  assetType: string;
  active: boolean;
}

export interface SupplyLocation {
  id: string;
  catalogNo: string;
  area: string;
  asset: string;
  level?: string;
  storageType?: string;
  storageNumber?: string;
  position?: string;
  section?: string;
  coordinate?: string;
  active: boolean;
  lastVerified?: string;
  verifiedBy?: string;
}

export type UserRole = 'Pending' | 'Staff' | 'Inventory Coordinator' | 'Administrator';

export interface FlagReviewItem {
  id: string;
  catalogNo: string;
  productName: string;
  flagType:
    | 'wrong_location'
    | 'stock_discrepancy'
    | 'barcode_scan_error'
    | 'missing_label'
    | 'damaged'
    | 'substitute_needed'
    | 'other';
  note: string;
  submittedBy: string;
  submittedAt: string;
  status: 'pending' | 'resolved';
  resolutionNote?: string;
  resolvedBy?: string;
  resolvedAt?: string;
}

export interface AuditItemDiff {
  catalogNo: string;
  description: string;
  changeType: 'added' | 'updated' | 'archived' | 'unarchived' | 'flagged';
  summary: string;
  category?: string;
  manufacturer?: string;
}

export interface AuditLogMeta {
  fileNames?: string[];
  uploadKinds?: string[];
  dateSpanMin?: string;
  dateSpanMax?: string;
  addedCount?: number;
  updatedCount?: number;
  unchangedCount?: number;
  autoArchivedCount?: number;
  totalRows?: number;
  categoryBreakdown?: Record<string, number>;
  itemDiffs?: AuditItemDiff[];
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  action: string;
  userRole: UserRole;
  details: string;
  catalogNo?: string;
  meta?: AuditLogMeta;
}

export type LocationAuditAction =
  | 'location_added'
  | 'location_modified'
  | 'location_deactivated'
  | 'location_reactivated'
  | 'asset_created'
  | 'asset_renamed'
  | 'asset_moved'
  | 'asset_toggled'
  | 'asset_deleted'
  | 'item_archived'
  | 'item_restored'
  | 'local_recovery_synced'
  | 'csv_sync_protected';

export interface LocationAuditEvent {
  id: string;
  timestamp: string;
  action: LocationAuditAction;
  actionLabel: string;
  actor: string;
  userRole: UserRole;
  catalogNo?: string;
  description?: string;
  area?: string;
  asset?: string;
  beforeSummary?: string;
  afterSummary?: string;
  details: string;
}

export interface LocalStorageRecoveryPayload {
  locations: SupplyLocation[];
  assets: Asset[];
  capturedAt: string;
}

export interface HierarchyDefinition {
  areas: string[];
  sections: string[];
  storageTypes: string[];
}

export type QSightFileKind =
  | 'main_inventory'
  | 'lot_expiration'
  | 'transaction_detail'
  | 'usage_pacing'
  | 'alias_sheet'
  | 'unknown';

export interface UsagePacingRecord {
  catalogNo: string;
  productType?: string;
  parLevel?: number;
  totalUsage: number;
  recommendedPar?: number;
  inventoryQty?: number;
  unitPrice?: number;
  lastDateUsed?: string;
  lastOrderDate?: string;
  lastReceiptDate?: string;
  dateFirstAdded?: string;
}

export interface InventorySnapshotItem {
  qty: number;
  qtyOnOrder: number;
  par?: number;
}

export interface InventorySnapshot {
  date: string;
  capturedAt: string;
  skuCount: number;
  items: Record<string, InventorySnapshotItem>;
}

export interface LotEntrySummary {
  lotNo: string;
  expirationDate: string;
  qty: number;
}

export interface LotSummary {
  catalogNo: string;
  description: string;
  totalLotQty: number;
  activeLotCount: number;
  missingLotRows: number;
  isVirtualBundleSku: boolean;
  soonestExpiration?: string;
  expiringWithin30DaysQty: number;
  expiringWithin60DaysQty: number;
  expiringWithin90DaysQty?: number;
  expiredQty: number;
  unitPrice?: number;
  lots: LotEntrySummary[];
}

export interface StockedInstantAddEvent {
  date: string;
  time?: string;
  timestampMs?: number;
  txType?: string;
  techName?: string;
  room?: string;
  catalogNo: string;
  description: string;
  qty: number;
  parLevel: number;
  lotNo?: string;
}

export interface TransactionWasteEvent {
  date: string;
  catalogNo: string;
  description: string;
  bucket: 'opened_not_used' | 'opened_attempted' | 'discarded_damaged';
  qty: number;
  estCost: number;
  leadPhysician?: string;
}

export interface PhysicianDayCluster {
  date: string;
  leadPhysician: string;
  catalogCounts: Record<string, number>;
}

export interface PhysicianTransactionEvent {
  id: string;
  date: string; // YYYY-MM-DD
  time?: string; // HH:MM or HH:MM:SS (24h)
  timestampMs?: number;
  catalogNo: string;
  description: string;
  txType: string;
  qty: number;
  leadPhysician: string;
  techName?: string;
  room?: string;
  lotNo?: string;
  synthetic?: boolean; // true when reconstructed from legacy day clusters without scan timestamps
}

export type SingleUseAnchorClass =
  | 'ablation_catheter'
  | 'ice_catheter'
  | 'generator'
  | 'laao_device';

export interface PhysicianEncounter {
  id: string;
  leadPhysician: string;
  date: string;
  startTime?: string;
  endTime?: string;
  startMs?: number;
  endMs?: number;
  techNames: string[];
  rooms: string[];
  anchorItems: (PhysicianTransactionEvent & { anchorClass: SingleUseAnchorClass })[];
  events: PhysicianTransactionEvent[];
  needsReview: boolean;
  reviewReason?: string;
  groupingSignals: string[];
  isDayFallback?: boolean;
}

export interface LoanerActivityEvent {
  date: string;
  catalogNo: string;
  description: string;
  direction: 'out' | 'returned';
  qty: number;
}

export interface DailyItemTxMetrics {
  used: number;
  added: number;
  instantAddStocked: number;
  instantAddTrunk: number;
  wasteOpenedNotUsed: number;
  wasteAttempted: number;
  wasteDamaged: number;
  interDeptRemoved: number;
  interDeptAdded: number;
  loanedOut: number;
  loanedReturned: number;
  lastQtyOnOrder?: number;
  lastQtyPostTx?: number;
}

export interface DailyTransactionRollup {
  date: string;
  rowCount: number;
  items: Record<string, DailyItemTxMetrics>;
  stockedInstantAdds: StockedInstantAddEvent[];
  wasteEvents: TransactionWasteEvent[];
  physicianClusters: PhysicianDayCluster[];
  physicianEvents?: PhysicianTransactionEvent[];
  loanerEvents: LoanerActivityEvent[];
}

export interface MonthlyUsageMetrics {
  used: number;
  attempted: number;
}

export interface MonthlyUsageRollup {
  month: string; // YYYY-MM
  items: Record<string, MonthlyUsageMetrics>;
  physicians: Record<string, Record<string, MonthlyUsageMetrics>>;
}

export interface FailedScanLogEntry {
  id: string;
  timestamp: string;
  rawCode: string;
  extractedGtin?: string;
  linkedCatalogNo?: string;
}

export interface EpHubMetadata {
  catalogNumber: string;
  aliases: string[];
  usedByPhysicians: string[];
  procedures: string[];
  openCount: number;
  holdCount: number;
  maxQtyPerCase: number;
  approvedSubstitutes: string[];
  lastSyncedFromEpHub: string;
}

export interface AnalyticsState {
  snapshots: InventorySnapshot[];
  lotSummaries: Record<string, LotSummary>;
  lotLastSyncedAt?: string;
  transactionRollups: DailyTransactionRollup[];
  monthlyUsageRollups?: Record<string, MonthlyUsageRollup>;
  seenTxFingerprints: string[];
  txLastSyncedAt?: string;
  usagePacing?: Record<string, UsagePacingRecord>;
  usagePacingLastSyncedAt?: string;
  failedScans: FailedScanLogEntry[];
  epHubMetadata: Record<string, EpHubMetadata>;
  updatedAt?: string;
}

export interface SmartFilePreview {
  id: string;
  fileName: string;
  kind: QSightFileKind;
  csvText: string;
  rowCount: number;
  summaryText: string;
  warnings: string[];
}

export interface SmartSyncResult {
  mainInventory?: { added: number; updated: number; snapshotDate: string };
  lotExpiration?: { skusUpdated: number; expiring60dUnits: number; missingLotAlerts: number };
  transactionDetail?: {
    daysUpdated: number;
    newRowsProcessed: number;
    duplicatesSkipped: number;
    stockedInstantAdds: number;
    wasteEvents: number;
  };
  usagePacing?: { skusUpdated: number; withLastUsedDate: number };
  aliasSheet?: { matchedAndUpdated: number; createdNewItems: number };
  errors: string[];
}