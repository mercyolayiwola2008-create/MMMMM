export type UserRole = 'owner' | 'staff';

export type PaymentMethod = 'cash' | 'transfer' | 'pos';

export type MovementType = 'delivery' | 'return_in' | 'return_out' | 'damaged';

export type ImportType =
  | 'products'
  | 'suppliers'
  | 'sales_history'
  | 'expenses'
  | 'cost_history'
  | 'competitor_prices';

export type NavPage =
  | 'dashboard'
  | 'inventory'
  | 'sales'
  | 'purchases'
  | 'expiry'
  | 'reorder'
  | 'pricing'
  | 'expenses'
  | 'reports'
  | 'import'
  | 'settings';

export interface RoleRecord {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StaffAllowlistEntry {
  emailKey?: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  addedBy: string;
  createdAt: string;
}

export interface SectionRecord {
  sectionId: string;
  name: string;
  icon: string;
  isDefault: boolean;
  sortOrder: number;
  createdAt: string;
}

export interface SupplierRecord {
  supplierId: string;
  name: string;
  phone: string;
  deliveryDays: number;
  isImported: boolean;
  updatedAt: string;
}

/** Staff-readable product catalog document. NEVER contains cost or margin data. */
export interface ProductRecord {
  productId: string;
  rawProductId: string;
  name: string;
  nameLower: string;
  section: string;
  unit: string;
  strength?: string;
  form?: string;
  prescription?: boolean;
  size?: string;
  colour?: string;
  sellPrice: number;
  quantity: number;
  minStock: number;
  supplier?: string;
  activeBatchesCount?: number;
  earliestExpiry?: string;
  totalSoldQty?: number;
  avgDailySales?: number;
  lastSoldDate?: string;
  isImported: boolean;
  searchTokens: string[];
  updatedAt: string;
}

/** Owner-only cost document isolated in /productCosts/{productId}. */
export interface ProductCostRecord {
  productId: string;
  costPrice: number;
  avgCostPrice: number;
  lastSupplier?: string;
  isImported: boolean;
  updatedAt: string;
}

/** Staff-readable batch document. NEVER contains cost price. */
export interface BatchRecord {
  batchId: string;
  productId: string;
  productName: string;
  section: string;
  batchNo: string;
  expiry: string; // YYYY-MM-DD or ''
  quantity: number;
  supplier?: string;
  receivedDate?: string;
  isImported: boolean;
  updatedAt: string;
}

/** Owner-only batch cost document isolated in /batchCosts/{batchId}. */
export interface BatchCostRecord {
  batchId: string;
  productId: string;
  costPrice: number;
  supplier?: string;
  receivedDate?: string;
  isImported: boolean;
  updatedAt: string;
}

export interface SaleLineItem {
  productId: string;
  productName: string;
  section: string;
  batchId: string;
  batchNo: string;
  expiry: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface SaleCostLineItem extends SaleLineItem {
  unitCost: number;
  lineCost: number;
  lineProfit: number;
}

export interface SaleRecord {
  saleId: string;
  receiptNo: string;
  date: string; // YYYY-MM-DD
  paymentMethod: PaymentMethod;
  totalAmount: number;
  itemsCount: number;
  cashierUid: string;
  cashierName: string;
  costSynced: boolean;
  isImported: boolean;
  items: SaleLineItem[];
  createdAt: string;
}

export interface SaleCostRecord {
  saleId: string;
  receiptNo: string;
  date: string;
  totalRevenue: number;
  totalCost: number;
  grossProfit: number;
  bySectionRevenue?: Record<string, number>;
  bySectionCost?: Record<string, number>;
  items?: SaleCostLineItem[];
  isImported: boolean;
  updatedAt: string;
}

export interface StockMovementRecord {
  movementId: string;
  type: MovementType;
  date: string;
  productId: string;
  productName: string;
  section: string;
  batchId?: string;
  batchNo?: string;
  expiry?: string;
  quantity: number;
  supplier?: string;
  reason?: string;
  recordedByUid: string;
  recordedByName: string;
  costSynced: boolean;
  isImported: boolean;
  createdAt: string;
}

export interface StockMovementCostRecord {
  movementId: string;
  type: MovementType;
  date: string;
  productId: string;
  unitCost: number;
  totalCost: number;
  writeOffAmount: number;
  isImported: boolean;
  createdAt: string;
}

export interface ExpenseRecord {
  expenseId: string;
  date: string;
  category: string;
  amount: number;
  note?: string;
  isImported: boolean;
  createdByUid: string;
  createdAt: string;
}

export interface CostHistoryRecord {
  historyId: string;
  productId: string;
  date: string;
  unitCost: number;
  supplier: string;
  isImported: boolean;
  createdAt: string;
}

export interface CompetitorPriceRecord {
  priceId: string;
  productId: string;
  productName?: string;
  store: string;
  price: number;
  dateChecked: string;
  isImported: boolean;
  createdAt: string;
}

export interface PriceApprovalRecord {
  approvalId: string;
  productId: string;
  productName: string;
  type: 'margin' | 'competitor';
  currentPrice: number;
  suggestedPrice: number;
  costPrice: number;
  minAllowedPrice: number;
  competitorStore?: string;
  competitorPrice?: number;
  targetMarginPct?: number;
  minMarginPct?: number;
  reason: string;
  status: 'pending' | 'approved' | 'dismissed';
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
}

export interface DailySalesSummaryRecord {
  date: string;
  totalSales: number;
  totalItems: number;
  transactionCount: number;
  bySectionSales: Record<string, number>;
  bySectionQty: Record<string, number>;
  isImported: boolean;
  updatedAt: string;
}

export interface DailySummaryRecord {
  date: string;
  totalSales: number;
  totalCogs: number;
  grossProfit: number;
  totalExpenses: number;
  totalWriteOffs: number;
  netProfit: number;
  totalItems: number;
  transactionCount: number;
  bySectionSales: Record<string, number>;
  bySectionCost: Record<string, number>;
  bySectionQty: Record<string, number>;
  isImported: boolean;
  updatedAt: string;
}

export interface StoreSettingsRecord {
  storeName: string;
  address?: string;
  phone?: string;
  targetMarginPct: number;
  minMarginPct: number;
  slowMoverDays: number;
  slowMoverMaxSold: number;
  currency: 'NGN';
  updatedAt: string;
}

export interface ImportJobRecord {
  jobId: string;
  type: ImportType;
  filename: string;
  rowCount: number;
  importedCount: number;
  skippedCount: number;
  importedAt: string;
  importedBy: string;
}

export interface ExpiryAlertItem {
  batch: BatchRecord;
  product?: ProductRecord;
  daysLeft: number;
  bucket: 'expired' | 'd1' | 'd15' | 'd30' | 'd60' | 'd90' | 'ok' | 'none';
  bucketLabel: string;
}

export interface ReorderSuggestion {
  product: ProductRecord;
  supplierName: string;
  deliveryDays: number;
  avgDailySales: number;
  daysUntilStockout: number | null;
  predictedRunOutDate: string | null;
  suggestedQty: number;
  isSlowMover: boolean;
  urgency: 'critical' | 'soon' | 'watch' | 'slow_mover';
  reason: string;
}

export interface PaginatedResult<T> {
  items: T[];
  lastCursor: unknown;
  hasMore: boolean;
}
