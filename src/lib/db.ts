/**
 * Single Database Access Module for M.Pharm Store.
 * All Firestore reads, writes, caching, pagination, FEFO stock deduction,
 * CSV batch imports, and Owner cost-sync logic live here so future
 * integrations can swap or extend the backing store cleanly.
 */
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  calcMarginPct,
  calcMinAllowedPrice,
  calcSuggestedPrice,
} from './analytics';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  buildSearchTokens,
  DEFAULT_SECTIONS,
  DEFAULT_SETTINGS,
  emailToKey,
  OWNER_EMAIL,
  stableHash,
  todayISO,
  toSafeId,
} from './format';
import type {
  BatchCostRecord,
  BatchRecord,
  CompetitorPriceRecord,
  CostHistoryRecord,
  DailySalesSummaryRecord,
  DailySummaryRecord,
  ExpenseRecord,
  ImportJobRecord,
  ImportType,
  MovementType,
  PaginatedResult,
  PaymentMethod,
  PriceApprovalRecord,
  ProductCostRecord,
  ProductRecord,
  RoleRecord,
  SaleCostLineItem,
  SaleCostRecord,
  SaleLineItem,
  SaleRecord,
  SectionRecord,
  StaffAllowlistEntry,
  StockMovementCostRecord,
  StockMovementRecord,
  StoreSettingsRecord,
  SupplierRecord,
  UserRole,
} from './types';

// ---------- Lightweight in-memory TTL cache ----------
interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}
const cache = new Map<string, CacheEntry<unknown>>();
const DEFAULT_TTL_MS = 60_000; // 1 minute

function getCached<T>(key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value as T;
}

function setCached<T>(key: string, value: T, ttlMs = DEFAULT_TTL_MS): T {
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

export function invalidateCache(prefix?: string): void {
  if (!prefix) {
    cache.clear();
    return;
  }
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

// Helper to flush large writes in chunks <= 400 (well under Firestore's 500 limit).
async function commitChunks<T>(
  items: T[],
  chunkSize: number,
  buildBatch: (batch: ReturnType<typeof writeBatch>, chunk: T[]) => void,
  onProgress?: (done: number, total: number) => void,
  pathForError = 'batch',
): Promise<void> {
  const total = items.length;
  let done = 0;
  for (let i = 0; i < total; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    buildBatch(batch, chunk);
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, pathForError);
    }
    done += chunk.length;
    onProgress?.(done, total);
  }
}

// =========================================================================
// AUTH / ROLES / ALLOWLIST
// =========================================================================
export async function resolveOrCreateUserRole(params: {
  uid: string;
  email: string;
  displayName: string;
}): Promise<RoleRecord | null> {
  const { uid, email, displayName } = params;
  const normEmail = email.trim().toLowerCase();
  const isBootstrapOwner = normEmail === OWNER_EMAIL.toLowerCase();

  try {
    const ref = doc(db, 'roles', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as RoleRecord;
      if (isBootstrapOwner && (data.role !== 'owner' || !data.active)) {
        const updated: RoleRecord = {
          ...data,
          role: 'owner',
          active: true,
          updatedAt: new Date().toISOString(),
        };
        await setDoc(ref, updated);
        return updated;
      }
      return data.active ? data : null;
    }

    const now = new Date().toISOString();
    if (isBootstrapOwner) {
      const record: RoleRecord = {
        uid,
        email: normEmail,
        displayName: displayName || 'Store Owner',
        role: 'owner',
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      await setDoc(ref, record);
      return record;
    }

    // Check staff allowlist for invited email
    const inviteKey = emailToKey(normEmail);
    const inviteSnap = await getDoc(doc(db, 'staffAllowlist', inviteKey));
    if (inviteSnap.exists()) {
      const invite = inviteSnap.data() as StaffAllowlistEntry;
      if (invite.active) {
        const record: RoleRecord = {
          uid,
          email: normEmail,
          displayName: displayName || invite.displayName || normEmail.split('@')[0],
          role: 'staff',
          active: true,
          createdAt: now,
          updatedAt: now,
        };
        await setDoc(ref, record);
        return record;
      }
    }

    return null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `roles/${uid}`);
  }
}

export async function listRoles(): Promise<RoleRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'roles'), limit(100)));
    return snap.docs.map((d) => d.data() as RoleRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'roles');
  }
}

export async function listStaffAllowlist(): Promise<StaffAllowlistEntry[]> {
  try {
    const snap = await getDocs(query(collection(db, 'staffAllowlist'), limit(100)));
    return snap.docs.map((d) => ({ emailKey: d.id, ...(d.data() as StaffAllowlistEntry) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'staffAllowlist');
  }
}

export async function inviteStaffEmail(params: {
  email: string;
  displayName: string;
  addedByUid: string;
}): Promise<void> {
  const cleanEmail = params.email.trim().toLowerCase();
  const key = emailToKey(cleanEmail);
  const entry: StaffAllowlistEntry = {
    email: cleanEmail,
    displayName: params.displayName.trim() || cleanEmail.split('@')[0],
    role: 'staff',
    active: true,
    addedBy: params.addedByUid,
    createdAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'staffAllowlist', key), entry);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `staffAllowlist/${key}`);
  }
}

export async function removeStaffInvite(emailKey: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'staffAllowlist', emailKey));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `staffAllowlist/${emailKey}`);
  }
}

export async function updateRoleStatus(uid: string, role: UserRole, active: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'roles', uid), {
      role,
      active,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `roles/${uid}`);
  }
}

// =========================================================================
// SECTIONS & SETTINGS
// =========================================================================
export async function ensureDefaultSections(isOwnerUser: boolean): Promise<SectionRecord[]> {
  const cached = getCached<SectionRecord[]>('sections');
  if (cached) return cached;

  try {
    const snap = await getDocs(
      query(collection(db, 'sections'), limit(100)),
    );
    let items = snap.docs
      .map((d) => d.data() as SectionRecord)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    if (items.length === 0 && isOwnerUser) {
      const now = new Date().toISOString();
      const batch = writeBatch(db);
      items = DEFAULT_SECTIONS.map((s) => ({ ...s, createdAt: now }));
      for (const s of items) {
        batch.set(doc(db, 'sections', s.sectionId), s);
      }
      await batch.commit();
    } else if (items.length === 0) {
      const now = new Date().toISOString();
      items = DEFAULT_SECTIONS.map((s) => ({ ...s, createdAt: now }));
    }

    return setCached('sections', items, 120_000);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'sections');
  }
}

export async function addSection(name: string, icon: string): Promise<SectionRecord> {
  const trimmed = name.trim();
  const sectionId = toSafeId(trimmed, 'sec');
  const existing = await ensureDefaultSections(true);
  const record: SectionRecord = {
    sectionId,
    name: trimmed,
    icon: icon || 'Package',
    isDefault: false,
    sortOrder: existing.length + 1,
    createdAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'sections', sectionId), record);
    invalidateCache('sections');
    return record;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `sections/${sectionId}`);
  }
}

export async function deleteSection(sectionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'sections', sectionId));
    invalidateCache('sections');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `sections/${sectionId}`);
  }
}

export async function getStoreSettings(): Promise<StoreSettingsRecord> {
  const cached = getCached<StoreSettingsRecord>('settings:store');
  if (cached) return cached;
  try {
    const snap = await getDoc(doc(db, 'settings', 'store'));
    if (snap.exists()) {
      return setCached('settings:store', snap.data() as StoreSettingsRecord, 120_000);
    }
    const defaults: StoreSettingsRecord = {
      ...DEFAULT_SETTINGS,
      updatedAt: new Date().toISOString(),
    };
    return setCached('settings:store', defaults, 60_000);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/store');
  }
}

export async function saveStoreSettings(settings: Omit<StoreSettingsRecord, 'updatedAt'>): Promise<StoreSettingsRecord> {
  const record: StoreSettingsRecord = {
    ...settings,
    currency: 'NGN',
    updatedAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'settings', 'store'), record);
    invalidateCache('settings:store');
    return record;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/store');
  }
}

// =========================================================================
// SUPPLIERS
// =========================================================================
export async function listSuppliers(): Promise<SupplierRecord[]> {
  const cached = getCached<SupplierRecord[]>('suppliers');
  if (cached) return cached;
  try {
    const snap = await getDocs(
      query(collection(db, 'suppliers'), limit(500)),
    );
    const items = snap.docs
      .map((d) => d.data() as SupplierRecord)
      .sort((a, b) => a.name.localeCompare(b.name));
    return setCached('suppliers', items, 120_000);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'suppliers');
  }
}

export async function saveSupplier(params: {
  name: string;
  phone: string;
  deliveryDays: number;
}): Promise<SupplierRecord> {
  const supplierId = toSafeId(params.name, 'sup');
  const record: SupplierRecord = {
    supplierId,
    name: params.name.trim(),
    phone: params.phone.trim(),
    deliveryDays: Math.max(0, Math.round(params.deliveryDays)),
    isImported: false,
    updatedAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'suppliers', supplierId), record);
    invalidateCache('suppliers');
    return record;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `suppliers/${supplierId}`);
  }
}

// =========================================================================
// PRODUCTS (50 per page, search, filters, sorting, isolated owner costs)
// =========================================================================
export const PRODUCTS_PAGE_SIZE = 50;

export interface ProductQueryOptions {
  section?: string;
  search?: string;
  stockFilter?: 'all' | 'low' | 'out' | 'rx';
  sortBy?: 'name' | 'quantity' | 'sellPrice' | 'earliestExpiry';
  sortDir?: 'asc' | 'desc';
  pageSize?: number;
  cursor?: unknown;
}

export async function countProducts(section?: string): Promise<number> {
  const cacheKey = `products:count:${section || 'all'}`;
  const cached = getCached<number>(cacheKey);
  if (cached !== null) return cached;
  try {
    const constraints: QueryConstraint[] = [];
    if (section && section !== 'All') {
      constraints.push(where('section', '==', section));
    }
    const snap = await getCountFromServer(query(collection(db, 'products'), ...constraints));
    return setCached(cacheKey, snap.data().count, 60_000);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'products');
  }
}

export async function listProductsPage(opts: ProductQueryOptions = {}): Promise<PaginatedResult<ProductRecord>> {
  const pageSize = opts.pageSize ?? PRODUCTS_PAGE_SIZE;
  const sortBy = opts.sortBy ?? 'name';
  const sortDir = opts.sortDir ?? 'asc';
  const searchTerm = opts.search?.trim().toLowerCase() ?? '';
  const searchToken = searchTerm.split(/[^a-z0-9]+/).find((w) => w.length >= 2) ?? '';

  try {
    const constraints: QueryConstraint[] = [];
    if (opts.section && opts.section !== 'All') {
      constraints.push(where('section', '==', opts.section));
    }
    if (searchToken) {
      constraints.push(where('searchTokens', 'array-contains', searchToken));
    } else if (opts.stockFilter === 'rx') {
      constraints.push(where('prescription', '==', true));
    } else if (opts.stockFilter === 'out') {
      constraints.push(where('quantity', '==', 0));
    }

    const orderField =
      sortBy === 'name'
        ? 'nameLower'
        : sortBy === 'quantity'
          ? 'quantity'
          : sortBy === 'sellPrice'
            ? 'sellPrice'
            : 'earliestExpiry';

    if (searchToken) {
      // With array-contains, avoid extra composite index requirement on initial deploy;
      // filter and sort client-side on the matching subset.
      constraints.push(limit(250));
      const snap = await getDocs(query(collection(db, 'products'), ...constraints));
      let items = snap.docs.map((d) => d.data() as ProductRecord);
      items = items.filter((p) => {
        const hay = `${p.name} ${p.rawProductId} ${p.section} ${p.strength || ''} ${p.form || ''} ${p.supplier || ''}`.toLowerCase();
        return hay.includes(searchTerm);
      });
      if (opts.stockFilter === 'low') items = items.filter((p) => p.quantity <= p.minStock && p.quantity > 0);
      if (opts.stockFilter === 'out') items = items.filter((p) => p.quantity === 0);
      if (opts.stockFilter === 'rx') items = items.filter((p) => Boolean(p.prescription));
      items.sort((a, b) => {
        const av = a[orderField] ?? (orderField === 'earliestExpiry' ? '9999-99-99' : '');
        const bv = b[orderField] ?? (orderField === 'earliestExpiry' ? '9999-99-99' : '');
        const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
        return sortDir === 'asc' ? cmp : -cmp;
      });
      return {
        items: items.slice(0, pageSize),
        lastCursor: null,
        hasMore: false,
      };
    }

    // Standard deterministic pagination
    if (opts.stockFilter === 'low') {
      // Load a bounded window and filter quantity <= minStock accurately.
      constraints.push(limit(500));
      const snap = await getDocs(query(collection(db, 'products'), ...constraints));
      const items = snap.docs
        .map((d) => d.data() as ProductRecord)
        .filter((p) => p.quantity <= p.minStock);
      items.sort((a, b) => a.quantity - b.quantity);
      return { items: items.slice(0, pageSize), lastCursor: null, hasMore: items.length > pageSize };
    }

    constraints.push(orderBy(orderField, sortDir));
    constraints.push(orderBy(documentId(), sortDir));
    if (opts.cursor) {
      constraints.push(startAfter(opts.cursor as QueryDocumentSnapshot<DocumentData>));
    }
    constraints.push(limit(pageSize + 1));

    const snap = await getDocs(query(collection(db, 'products'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = pageDocs.map((d) => d.data() as ProductRecord);

    return {
      items,
      lastCursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
    };
  } catch (err) {
    // Fallback without composite index if a custom section+sort combination lacks an index
    try {
      const snap = await getDocs(
        query(collection(db, 'products'), limit(500)),
      );
      let items = snap.docs.map((d) => d.data() as ProductRecord);
      if (opts.section && opts.section !== 'All') items = items.filter((p) => p.section === opts.section);
      if (searchTerm) {
        items = items.filter((p) =>
          `${p.name} ${p.rawProductId} ${p.section} ${p.supplier || ''}`.toLowerCase().includes(searchTerm),
        );
      }
      if (opts.stockFilter === 'low') items = items.filter((p) => p.quantity <= p.minStock);
      if (opts.stockFilter === 'out') items = items.filter((p) => p.quantity === 0);
      if (opts.stockFilter === 'rx') items = items.filter((p) => Boolean(p.prescription));
      items.sort((a, b) => {
        const cmp =
          sortBy === 'quantity'
            ? a.quantity - b.quantity
            : sortBy === 'sellPrice'
              ? a.sellPrice - b.sellPrice
              : sortBy === 'earliestExpiry'
                ? (a.earliestExpiry || '9999-99-99').localeCompare(b.earliestExpiry || '9999-99-99')
                : a.nameLower.localeCompare(b.nameLower);
        return sortDir === 'asc' ? cmp : -cmp;
      });
      return { items: items.slice(0, pageSize), lastCursor: null, hasMore: false };
    } catch (innerErr) {
      handleFirestoreError(innerErr ?? err, OperationType.LIST, 'products');
    }
  }
}

export async function listAllProductsLite(maxDocs = 1000): Promise<ProductRecord[]> {
  const key = `products:lite:${maxDocs}`;
  const cached = getCached<ProductRecord[]>(key);
  if (cached) return cached;
  try {
    const snap = await getDocs(
      query(collection(db, 'products'), limit(maxDocs)),
    );
    const items = snap.docs.map((d) => d.data() as ProductRecord);
    return setCached(key, items, 45_000);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'products');
  }
}

/** Owner-only: fetch product costs into a Map keyed by productId. */
export async function getProductCostsMap(productIds?: string[]): Promise<Map<string, ProductCostRecord>> {
  const map = new Map<string, ProductCostRecord>();
  try {
    if (productIds && productIds.length > 0 && productIds.length <= 30) {
      const snap = await getDocs(
        query(collection(db, 'productCosts'), where('productId', 'in', productIds)),
      );
      for (const d of snap.docs) {
        const c = d.data() as ProductCostRecord;
        map.set(c.productId, c);
      }
      return map;
    }

    const cached = getCached<Map<string, ProductCostRecord>>('productCosts:all');
    if (cached && !productIds) return cached;

    const snap = await getDocs(query(collection(db, 'productCosts'), limit(5000)));
    for (const d of snap.docs) {
      const c = d.data() as ProductCostRecord;
      map.set(c.productId, c);
    }
    if (!productIds) setCached('productCosts:all', map, 60_000);
    return map;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'productCosts');
  }
}

export async function createOrUpdateProduct(params: {
  rawProductId?: string;
  name: string;
  section: string;
  unit: string;
  strength?: string;
  form?: string;
  prescription?: boolean;
  size?: string;
  colour?: string;
  sellPrice: number;
  costPrice: number;
  quantity: number;
  minStock: number;
  supplier?: string;
  batchNo?: string;
  expiry?: string;
}): Promise<ProductRecord> {
  const now = new Date().toISOString();
  const rawId = params.rawProductId?.trim() || `MP-${stableHash(params.name + now).toUpperCase().slice(0, 6)}`;
  const productId = toSafeId(rawId, 'prod');

  const product: ProductRecord = {
    productId,
    rawProductId: rawId,
    name: params.name.trim(),
    nameLower: params.name.trim().toLowerCase(),
    section: params.section.trim() || 'Others',
    unit: params.unit.trim() || 'pack',
    strength: params.strength?.trim() || '',
    form: params.form?.trim() || '',
    prescription: Boolean(params.prescription),
    size: params.size?.trim() || '',
    colour: params.colour?.trim() || '',
    sellPrice: Math.max(0, Number(params.sellPrice) || 0),
    quantity: Math.max(0, Number(params.quantity) || 0),
    minStock: Math.max(0, Number(params.minStock) || 0),
    supplier: params.supplier?.trim() || '',
    activeBatchesCount: params.quantity > 0 ? 1 : 0,
    earliestExpiry: params.expiry?.trim() || '',
    totalSoldQty: 0,
    avgDailySales: 0,
    lastSoldDate: '',
    isImported: false,
    searchTokens: buildSearchTokens([rawId, params.name, params.section, params.strength, params.form, params.supplier]),
    updatedAt: now,
  };

  const costDoc: ProductCostRecord = {
    productId,
    costPrice: Math.max(0, Number(params.costPrice) || 0),
    avgCostPrice: Math.max(0, Number(params.costPrice) || 0),
    lastSupplier: params.supplier?.trim() || '',
    isImported: false,
    updatedAt: now,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'products', productId), product);
  batch.set(doc(db, 'productCosts', productId), costDoc);

  if (params.quantity > 0) {
    const batchNo = params.batchNo?.trim() || 'INITIAL';
    const expiry = params.expiry?.trim() || '';
    const batchId = toSafeId(`${rawId}_${batchNo}_${expiry || 'na'}`, 'batch');
    const bDoc: BatchRecord = {
      batchId,
      productId,
      productName: product.name,
      section: product.section,
      batchNo,
      expiry,
      quantity: product.quantity,
      supplier: product.supplier || '',
      receivedDate: todayISO(),
      isImported: false,
      updatedAt: now,
    };
    const bcDoc: BatchCostRecord = {
      batchId,
      productId,
      costPrice: costDoc.costPrice,
      supplier: product.supplier || '',
      receivedDate: todayISO(),
      isImported: false,
      updatedAt: now,
    };
    batch.set(doc(db, 'batches', batchId), bDoc);
    batch.set(doc(db, 'batchCosts', batchId), bcDoc);
  }

  try {
    await batch.commit();
    invalidateCache('products');
    invalidateCache('productCosts');
    invalidateCache('batches');
    return product;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `products/${productId}`);
  }
}

export async function updateProductSellPrice(productId: string, sellPrice: number): Promise<void> {
  try {
    await updateDoc(doc(db, 'products', productId), {
      sellPrice: Math.max(0, Number(sellPrice) || 0),
      updatedAt: new Date().toISOString(),
    });
    invalidateCache('products');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `products/${productId}`);
  }
}

// =========================================================================
// BATCHES
// =========================================================================
export async function listBatchesForProduct(productId: string): Promise<BatchRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'batches'), where('productId', '==', productId), limit(100)),
    );
    return snap.docs
      .map((d) => d.data() as BatchRecord)
      .sort((a, b) => (a.expiry || '9999-99-99').localeCompare(b.expiry || '9999-99-99'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'batches');
  }
}

export async function listAllActiveBatches(maxDocs = 2000): Promise<BatchRecord[]> {
  const key = `batches:active:${maxDocs}`;
  const cached = getCached<BatchRecord[]>(key);
  if (cached) return cached;
  try {
    const snap = await getDocs(
      query(collection(db, 'batches'), limit(maxDocs)),
    );
    const items = snap.docs
      .map((d) => d.data() as BatchRecord)
      .filter((b) => b.quantity > 0)
      .sort((a, b) => (a.expiry || '9999-99-99').localeCompare(b.expiry || '9999-99-99'));
    return setCached(key, items, 45_000);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'batches');
  }
}

export async function getBatchCostsMap(): Promise<Map<string, BatchCostRecord>> {
  const cached = getCached<Map<string, BatchCostRecord>>('batchCosts:all');
  if (cached) return cached;
  const map = new Map<string, BatchCostRecord>();
  try {
    const snap = await getDocs(query(collection(db, 'batchCosts'), limit(5000)));
    for (const d of snap.docs) {
      const bc = d.data() as BatchCostRecord;
      map.set(bc.batchId, bc);
    }
    return setCached('batchCosts:all', map, 60_000);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'batchCosts');
  }
}

// =========================================================================
// POS SALES (FEFO deduction, expired stock block, strict cost isolation)
// =========================================================================
export interface CartItemInput {
  product: ProductRecord;
  quantity: number;
}

export async function recordSale(params: {
  items: CartItemInput[];
  paymentMethod: PaymentMethod;
  cashierUid: string;
  cashierName: string;
  role: UserRole;
}): Promise<SaleRecord> {
  const { items, paymentMethod, cashierUid, cashierName, role } = params;
  if (items.length === 0) throw new Error('Cart is empty.');

  const today = todayISO();
  const now = new Date().toISOString();
  const receiptNo = `MPH-${today.replace(/-/g, '')}-${stableHash(`${now}-${cashierUid}`).toUpperCase().slice(0, 5)}`;
  const saleId = toSafeId(receiptNo, 'sale');

  const saleLines: SaleLineItem[] = [];
  const batchUpdates = new Map<string, { batch: BatchRecord; newQty: number }>();
  const productUpdates = new Map<string, { product: ProductRecord; qtySold: number; newEarliest: string; activeCount: number }>();

  for (const item of items) {
    const qtyWanted = Math.floor(Number(item.quantity));
    if (qtyWanted <= 0) throw new Error(`Invalid quantity for ${item.product.name}.`);

    const batches = await listBatchesForProduct(item.product.productId);
    const validBatches = batches.filter((b) => b.quantity > 0 && (!b.expiry || b.expiry >= today));
    const totalValidQty = validBatches.reduce((sum, b) => sum + b.quantity, 0);

    if (batches.length > 0 && totalValidQty === 0) {
      throw new Error(`All stock batches for "${item.product.name}" are expired and blocked from sale.`);
    }

    const availableQty = batches.length > 0 ? totalValidQty : item.product.quantity;
    if (qtyWanted > availableQty) {
      throw new Error(
        `Only ${availableQty} unexpired unit(s) of "${item.product.name}" available in stock.`,
      );
    }

    let remaining = qtyWanted;
    if (validBatches.length > 0) {
      for (const b of validBatches) {
        if (remaining <= 0) break;
        const take = Math.min(remaining, b.quantity);
        const newQty = b.quantity - take;
        batchUpdates.set(b.batchId, { batch: b, newQty });
        saleLines.push({
          productId: item.product.productId,
          productName: item.product.name,
          section: item.product.section,
          batchId: b.batchId,
          batchNo: b.batchNo,
          expiry: b.expiry,
          quantity: take,
          unitPrice: item.product.sellPrice,
          lineTotal: take * item.product.sellPrice,
        });
        remaining -= take;
      }

      // Compute updated earliest expiry among remaining non-expired batches
      const afterBatches = batches
        .map((b) => {
          const upd = batchUpdates.get(b.batchId);
          return upd ? { ...b, quantity: upd.newQty } : b;
        })
        .filter((b) => b.quantity > 0);
      const dated = afterBatches.filter((b) => b.expiry).sort((a, b) => a.expiry.localeCompare(b.expiry));
      productUpdates.set(item.product.productId, {
        product: item.product,
        qtySold: qtyWanted,
        newEarliest: dated[0]?.expiry || '',
        activeCount: afterBatches.length,
      });
    } else {
      saleLines.push({
        productId: item.product.productId,
        productName: item.product.name,
        section: item.product.section,
        batchId: '',
        batchNo: 'STANDARD',
        expiry: '',
        quantity: qtyWanted,
        unitPrice: item.product.sellPrice,
        lineTotal: qtyWanted * item.product.sellPrice,
      });
      productUpdates.set(item.product.productId, {
        product: item.product,
        qtySold: qtyWanted,
        newEarliest: item.product.earliestExpiry || '',
        activeCount: item.product.activeBatchesCount ?? 0,
      });
    }
  }

  const totalAmount = saleLines.reduce((sum, l) => sum + l.lineTotal, 0);
  const itemsCount = saleLines.reduce((sum, l) => sum + l.quantity, 0);

  const saleRecord: SaleRecord = {
    saleId,
    receiptNo,
    date: today,
    paymentMethod,
    totalAmount,
    itemsCount,
    cashierUid,
    cashierName,
    costSynced: role === 'owner',
    isImported: false,
    items: saleLines,
    createdAt: now,
  };

  // Compute section sales deltas
  const bySectionRevDelta: Record<string, number> = {};
  const bySectionQtyDelta: Record<string, number> = {};
  for (const l of saleLines) {
    bySectionRevDelta[l.section] = (bySectionRevDelta[l.section] || 0) + l.lineTotal;
    bySectionQtyDelta[l.section] = (bySectionQtyDelta[l.section] || 0) + l.quantity;
  }

  const staffSumRef = doc(db, 'dailySalesSummaries', today);
  const staffSumSnap = await getDoc(staffSumRef);
  const prevStaffSum = staffSumSnap.exists() ? (staffSumSnap.data() as DailySalesSummaryRecord) : null;
  const nextBySecSales = { ...(prevStaffSum?.bySectionSales ?? {}) };
  const nextBySecQty = { ...(prevStaffSum?.bySectionQty ?? {}) };
  for (const [sec, val] of Object.entries(bySectionRevDelta)) {
    nextBySecSales[sec] = (nextBySecSales[sec] || 0) + val;
  }
  for (const [sec, val] of Object.entries(bySectionQtyDelta)) {
    nextBySecQty[sec] = (nextBySecQty[sec] || 0) + val;
  }

  const nextStaffSum: DailySalesSummaryRecord = {
    date: today,
    totalSales: (prevStaffSum?.totalSales || 0) + totalAmount,
    totalItems: (prevStaffSum?.totalItems || 0) + itemsCount,
    transactionCount: (prevStaffSum?.transactionCount || 0) + 1,
    bySectionSales: nextBySecSales,
    bySectionQty: nextBySecQty,
    isImported: false,
    updatedAt: now,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'sales', saleId), saleRecord);
  batch.set(staffSumRef, nextStaffSum);

  for (const { batch: b, newQty } of batchUpdates.values()) {
    batch.update(doc(db, 'batches', b.batchId), { quantity: newQty, updatedAt: now });
  }

  for (const { product, qtySold, newEarliest, activeCount } of productUpdates.values()) {
    const newQty = Math.max(0, product.quantity - qtySold);
    const prevSold = product.totalSoldQty ?? 0;
    const nextSold = prevSold + qtySold;
    batch.update(doc(db, 'products', product.productId), {
      quantity: newQty,
      totalSoldQty: nextSold,
      avgDailySales: Math.max(product.avgDailySales ?? 0, nextSold / 30),
      lastSoldDate: today,
      earliestExpiry: newEarliest,
      activeBatchesCount: activeCount,
      updatedAt: now,
    });
  }

  // If Owner is completing the sale, also record exact COGS & profit immediately
  if (role === 'owner') {
    const prodCosts = await getProductCostsMap();
    const batchCosts = await getBatchCostsMap();
    const costLines: SaleCostLineItem[] = [];
    let totalCost = 0;
    const bySectionCostDelta: Record<string, number> = {};

    for (const l of saleLines) {
      const unitCost =
        (l.batchId ? batchCosts.get(l.batchId)?.costPrice : undefined) ??
        prodCosts.get(l.productId)?.costPrice ??
        0;
      const lineCost = unitCost * l.quantity;
      totalCost += lineCost;
      bySectionCostDelta[l.section] = (bySectionCostDelta[l.section] || 0) + lineCost;
      costLines.push({
        ...l,
        unitCost,
        lineCost,
        lineProfit: l.lineTotal - lineCost,
      });
    }

    const saleCostDoc: SaleCostRecord = {
      saleId,
      receiptNo,
      date: today,
      totalRevenue: totalAmount,
      totalCost,
      grossProfit: totalAmount - totalCost,
      bySectionRevenue: bySectionRevDelta,
      bySectionCost: bySectionCostDelta,
      items: costLines,
      isImported: false,
      updatedAt: now,
    };
    batch.set(doc(db, 'saleCosts', saleId), saleCostDoc);

    const ownerSumRef = doc(db, 'dailySummaries', today);
    const ownerSumSnap = await getDoc(ownerSumRef);
    const prevOwner = ownerSumSnap.exists() ? (ownerSumSnap.data() as DailySummaryRecord) : null;
    const ownerBySecSales = { ...(prevOwner?.bySectionSales ?? {}) };
    const ownerBySecCost = { ...(prevOwner?.bySectionCost ?? {}) };
    const ownerBySecQty = { ...(prevOwner?.bySectionQty ?? {}) };
    for (const [sec, v] of Object.entries(bySectionRevDelta)) ownerBySecSales[sec] = (ownerBySecSales[sec] || 0) + v;
    for (const [sec, v] of Object.entries(bySectionCostDelta)) ownerBySecCost[sec] = (ownerBySecCost[sec] || 0) + v;
    for (const [sec, v] of Object.entries(bySectionQtyDelta)) ownerBySecQty[sec] = (ownerBySecQty[sec] || 0) + v;

    const totalSales = (prevOwner?.totalSales || 0) + totalAmount;
    const totalCogs = (prevOwner?.totalCogs || 0) + totalCost;
    const totalExpenses = prevOwner?.totalExpenses || 0;
    const totalWriteOffs = prevOwner?.totalWriteOffs || 0;
    const grossProfit = totalSales - totalCogs;
    const netProfit = grossProfit - totalExpenses - totalWriteOffs;

    const ownerSum: DailySummaryRecord = {
      date: today,
      totalSales,
      totalCogs,
      grossProfit,
      totalExpenses,
      totalWriteOffs,
      netProfit,
      totalItems: (prevOwner?.totalItems || 0) + itemsCount,
      transactionCount: (prevOwner?.transactionCount || 0) + 1,
      bySectionSales: ownerBySecSales,
      bySectionCost: ownerBySecCost,
      bySectionQty: ownerBySecQty,
      isImported: false,
      updatedAt: now,
    };
    batch.set(ownerSumRef, ownerSum);
  }

  try {
    await batch.commit();
    invalidateCache('products');
    invalidateCache('batches');
    invalidateCache('summaries');
    invalidateCache('sales');
    return saleRecord;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `sales/${saleId}`);
  }
}

export async function listRecentSales(maxDocs = 60): Promise<SaleRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'sales'), limit(maxDocs)),
    );
    return snap.docs
      .map((d) => d.data() as SaleRecord)
      .sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'sales');
  }
}

export async function listSaleCosts(maxDocs = 200): Promise<SaleCostRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'saleCosts'), limit(maxDocs)));
    return snap.docs.map((d) => d.data() as SaleCostRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'saleCosts');
  }
}

export async function getSaleCost(saleId: string): Promise<SaleCostRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'saleCosts', saleId));
    return snap.exists() ? (snap.data() as SaleCostRecord) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `saleCosts/${saleId}`);
  }
}

export async function listStockMovementCosts(maxDocs = 200): Promise<StockMovementCostRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'stockMovementCosts'), limit(maxDocs)));
    return snap.docs.map((d) => d.data() as StockMovementCostRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'stockMovementCosts');
  }
}

// =========================================================================
// PURCHASES, DELIVERIES, RETURNS, DAMAGED GOODS
// =========================================================================
export async function recordStockMovement(params: {
  type: MovementType;
  product: ProductRecord;
  quantity: number;
  batchNo?: string;
  expiry?: string;
  supplier?: string;
  reason?: string;
  unitCost?: number; // Owner-only optional cost
  recordedByUid: string;
  recordedByName: string;
  role: UserRole;
}): Promise<StockMovementRecord> {
  const { type, product, quantity, role } = params;
  const qty = Math.floor(Number(quantity));
  if (qty <= 0) throw new Error('Quantity must be greater than zero.');

  const today = todayISO();
  const now = new Date().toISOString();
  const movementId = toSafeId(`${type}_${product.rawProductId}_${now}`, 'mov');
  const isAddition = type === 'delivery' || type === 'return_in';

  if (!isAddition && qty > product.quantity) {
    throw new Error(`Cannot deduct ${qty}; only ${product.quantity} unit(s) in stock.`);
  }

  let batchId = '';
  const batchNo = params.batchNo?.trim() || 'BATCH-' + today.replace(/-/g, '');
  const expiry = params.expiry?.trim() || '';

  const batch = writeBatch(db);
  const prodUpdateData: Partial<ProductRecord> & { updatedAt: string } = {
    quantity: isAddition ? product.quantity + qty : Math.max(0, product.quantity - qty),
    updatedAt: now,
  };

  if (type === 'delivery' || type === 'return_in') {
    batchId = toSafeId(`${product.rawProductId}_${batchNo}_${expiry || 'na'}`, 'batch');
    const bSnap = await getDoc(doc(db, 'batches', batchId));
    if (bSnap.exists()) {
      const prevB = bSnap.data() as BatchRecord;
      batch.update(doc(db, 'batches', batchId), { quantity: prevB.quantity + qty, updatedAt: now });
    } else {
      const bDoc: BatchRecord = {
        batchId,
        productId: product.productId,
        productName: product.name,
        section: product.section,
        batchNo,
        expiry,
        quantity: qty,
        supplier: params.supplier?.trim() || product.supplier || '',
        receivedDate: today,
        isImported: false,
        updatedAt: now,
      };
      batch.set(doc(db, 'batches', batchId), bDoc);
    }
    if (expiry && (!product.earliestExpiry || expiry < product.earliestExpiry)) {
      prodUpdateData.earliestExpiry = expiry;
    }
  } else {
    // Deduct from earliest batch first for damaged / return_out
    const batches = await listBatchesForProduct(product.productId);
    let rem = qty;
    for (const b of batches) {
      if (b.quantity <= 0 || rem <= 0) continue;
      const take = Math.min(rem, b.quantity);
      if (!batchId) batchId = b.batchId;
      batch.update(doc(db, 'batches', b.batchId), { quantity: b.quantity - take, updatedAt: now });
      rem -= take;
    }
  }

  const movRecord: StockMovementRecord = {
    movementId,
    type,
    date: today,
    productId: product.productId,
    productName: product.name,
    section: product.section,
    batchId,
    batchNo,
    expiry,
    quantity: qty,
    supplier: params.supplier?.trim() || product.supplier || '',
    reason: params.reason?.trim() || '',
    recordedByUid: params.recordedByUid,
    recordedByName: params.recordedByName,
    costSynced: role === 'owner',
    isImported: false,
    createdAt: now,
  };

  batch.set(doc(db, 'stockMovements', movementId), movRecord);
  batch.update(doc(db, 'products', product.productId), prodUpdateData);

  if (role === 'owner') {
    const prodCosts = await getProductCostsMap([product.productId]);
    const existingCost = prodCosts.get(product.productId)?.costPrice ?? 0;
    const unitCost =
      type === 'delivery' && typeof params.unitCost === 'number' && params.unitCost >= 0
        ? params.unitCost
        : existingCost;
    const totalCost = unitCost * qty;
    const writeOffAmount = type === 'damaged' ? totalCost : 0;

    const costDoc: StockMovementCostRecord = {
      movementId,
      type,
      date: today,
      productId: product.productId,
      unitCost,
      totalCost,
      writeOffAmount,
      isImported: false,
      createdAt: now,
    };
    batch.set(doc(db, 'stockMovementCosts', movementId), costDoc);

    if (type === 'delivery' && unitCost > 0) {
      const historyId = toSafeId(`${product.rawProductId}_${today}_${unitCost}_${params.supplier || ''}`, 'ch');
      const histDoc: CostHistoryRecord = {
        historyId,
        productId: product.productId,
        date: today,
        unitCost,
        supplier: params.supplier?.trim() || product.supplier || '',
        isImported: false,
        createdAt: now,
      };
      batch.set(doc(db, 'costHistory', historyId), histDoc);
      batch.set(
        doc(db, 'productCosts', product.productId),
        {
          productId: product.productId,
          costPrice: unitCost,
          avgCostPrice: existingCost > 0 ? (existingCost + unitCost) / 2 : unitCost,
          lastSupplier: params.supplier?.trim() || product.supplier || '',
          isImported: false,
          updatedAt: now,
        } satisfies ProductCostRecord,
      );
      if (batchId) {
        batch.set(
          doc(db, 'batchCosts', batchId),
          {
            batchId,
            productId: product.productId,
            costPrice: unitCost,
            supplier: params.supplier?.trim() || product.supplier || '',
            receivedDate: today,
            isImported: false,
            updatedAt: now,
          } satisfies BatchCostRecord,
        );
      }
    }

    if (writeOffAmount > 0) {
      const sumRef = doc(db, 'dailySummaries', today);
      const sumSnap = await getDoc(sumRef);
      const prev = sumSnap.exists() ? (sumSnap.data() as DailySummaryRecord) : null;
      const totalWriteOffs = (prev?.totalWriteOffs || 0) + writeOffAmount;
      const totalSales = prev?.totalSales || 0;
      const totalCogs = prev?.totalCogs || 0;
      const totalExpenses = prev?.totalExpenses || 0;
      const grossProfit = totalSales - totalCogs;
      const nextSum: DailySummaryRecord = {
        date: today,
        totalSales,
        totalCogs,
        grossProfit,
        totalExpenses,
        totalWriteOffs,
        netProfit: grossProfit - totalExpenses - totalWriteOffs,
        totalItems: prev?.totalItems || 0,
        transactionCount: prev?.transactionCount || 0,
        bySectionSales: prev?.bySectionSales ?? {},
        bySectionCost: prev?.bySectionCost ?? {},
        bySectionQty: prev?.bySectionQty ?? {},
        isImported: false,
        updatedAt: now,
      };
      batch.set(sumRef, nextSum);
    }
  }

  try {
    await batch.commit();
    invalidateCache('products');
    invalidateCache('productCosts');
    invalidateCache('batches');
    invalidateCache('summaries');

    // Rising supplier cost check: suggest price change for Owner approval, never auto-update!
    if (role === 'owner' && type === 'delivery' && typeof params.unitCost === 'number' && params.unitCost > 0) {
      const settings = await getStoreSettings();
      const newMargin = calcMarginPct(product.sellPrice, params.unitCost);
      if (newMargin < settings.targetMarginPct) {
        await createPriceApprovalIfNeeded({
          product,
          newCost: params.unitCost,
          settings,
          reason: `Supplier cost updated to ₦${params.unitCost.toLocaleString()}. Margin dropped to ${newMargin.toFixed(1)}% (below target ${settings.targetMarginPct}%).`,
        });
      }
    }

    return movRecord;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `stockMovements/${movementId}`);
  }
}

export async function listStockMovements(maxDocs = 100): Promise<StockMovementRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'stockMovements'), limit(maxDocs)),
    );
    return snap.docs
      .map((d) => d.data() as StockMovementRecord)
      .sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'stockMovements');
  }
}

// =========================================================================
// OWNER COST SYNC (Computes COGS for staff-created sales & write-offs)
// =========================================================================
export async function syncPendingStaffCosts(): Promise<number> {
  try {
    const [salesSnap, movSnap] = await Promise.all([
      getDocs(query(collection(db, 'sales'), where('costSynced', '==', false), limit(100))),
      getDocs(query(collection(db, 'stockMovements'), where('costSynced', '==', false), limit(100))),
    ]);

    if (salesSnap.empty && movSnap.empty) return 0;

    const prodCosts = await getProductCostsMap();
    const batchCosts = await getBatchCostsMap();
    const now = new Date().toISOString();
    const batch = writeBatch(db);
    const affectedDates = new Map<string, DailySummaryRecord>();

    async function loadSummary(date: string): Promise<DailySummaryRecord> {
      const cachedSum = affectedDates.get(date);
      if (cachedSum) return cachedSum;
      const snap = await getDoc(doc(db, 'dailySummaries', date));
      const base: DailySummaryRecord = snap.exists()
        ? (snap.data() as DailySummaryRecord)
        : {
            date,
            totalSales: 0,
            totalCogs: 0,
            grossProfit: 0,
            totalExpenses: 0,
            totalWriteOffs: 0,
            netProfit: 0,
            totalItems: 0,
            transactionCount: 0,
            bySectionSales: {},
            bySectionCost: {},
            bySectionQty: {},
            isImported: false,
            updatedAt: now,
          };
      affectedDates.set(date, base);
      return base;
    }

    let synced = 0;

    for (const sDoc of salesSnap.docs) {
      const sale = sDoc.data() as SaleRecord;
      let totalCost = 0;
      const bySecRev: Record<string, number> = {};
      const bySecCost: Record<string, number> = {};
      const costLines: SaleCostLineItem[] = [];

      for (const l of sale.items) {
        const unitCost =
          (l.batchId ? batchCosts.get(l.batchId)?.costPrice : undefined) ??
          prodCosts.get(l.productId)?.costPrice ??
          0;
        const lineCost = unitCost * l.quantity;
        totalCost += lineCost;
        bySecRev[l.section] = (bySecRev[l.section] || 0) + l.lineTotal;
        bySecCost[l.section] = (bySecCost[l.section] || 0) + lineCost;
        costLines.push({ ...l, unitCost, lineCost, lineProfit: l.lineTotal - lineCost });
      }

      batch.set(doc(db, 'saleCosts', sale.saleId), {
        saleId: sale.saleId,
        receiptNo: sale.receiptNo,
        date: sale.date,
        totalRevenue: sale.totalAmount,
        totalCost,
        grossProfit: sale.totalAmount - totalCost,
        bySectionRevenue: bySecRev,
        bySectionCost: bySecCost,
        items: costLines,
        isImported: false,
        updatedAt: now,
      } satisfies SaleCostRecord);

      batch.update(doc(db, 'sales', sale.saleId), { costSynced: true });

      const sum = await loadSummary(sale.date);
      sum.totalSales += sale.totalAmount;
      sum.totalCogs += totalCost;
      sum.totalItems += sale.itemsCount;
      sum.transactionCount += 1;
      for (const [sec, v] of Object.entries(bySecRev)) sum.bySectionSales[sec] = (sum.bySectionSales[sec] || 0) + v;
      for (const [sec, v] of Object.entries(bySecCost)) sum.bySectionCost[sec] = (sum.bySectionCost[sec] || 0) + v;
      for (const l of sale.items) sum.bySectionQty[l.section] = (sum.bySectionQty[l.section] || 0) + l.quantity;
      sum.grossProfit = sum.totalSales - sum.totalCogs;
      sum.netProfit = sum.grossProfit - sum.totalExpenses - sum.totalWriteOffs;
      sum.updatedAt = now;
      synced += 1;
    }

    for (const mDoc of movSnap.docs) {
      const mov = mDoc.data() as StockMovementRecord;
      const unitCost = prodCosts.get(mov.productId)?.costPrice ?? 0;
      const totalCost = unitCost * mov.quantity;
      const writeOffAmount = mov.type === 'damaged' ? totalCost : 0;

      batch.set(doc(db, 'stockMovementCosts', mov.movementId), {
        movementId: mov.movementId,
        type: mov.type,
        date: mov.date,
        productId: mov.productId,
        unitCost,
        totalCost,
        writeOffAmount,
        isImported: false,
        createdAt: now,
      } satisfies StockMovementCostRecord);

      batch.update(doc(db, 'stockMovements', mov.movementId), { costSynced: true });

      if (writeOffAmount > 0) {
        const sum = await loadSummary(mov.date);
        sum.totalWriteOffs += writeOffAmount;
        sum.netProfit = sum.grossProfit - sum.totalExpenses - sum.totalWriteOffs;
        sum.updatedAt = now;
      }
      synced += 1;
    }

    for (const [date, sum] of affectedDates.entries()) {
      batch.set(doc(db, 'dailySummaries', date), sum);
    }

    await batch.commit();
    invalidateCache('summaries');
    return synced;
  } catch (err) {
    console.warn('Pending cost sync skipped:', err);
    return 0;
  }
}

// =========================================================================
// EXPENSES (OWNER-ONLY)
// =========================================================================
export async function listExpenses(maxDocs = 300): Promise<ExpenseRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'expenses'), limit(maxDocs)));
    return snap.docs
      .map((d) => d.data() as ExpenseRecord)
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'expenses');
  }
}

export async function addExpense(params: {
  date: string;
  category: string;
  amount: number;
  note?: string;
  createdByUid: string;
}): Promise<ExpenseRecord> {
  const now = new Date().toISOString();
  const expenseId = toSafeId(`exp_${params.date}_${params.category}_${now}`, 'exp');
  const amount = Math.max(0, Number(params.amount) || 0);
  const record: ExpenseRecord = {
    expenseId,
    date: params.date,
    category: params.category.trim(),
    amount,
    note: params.note?.trim() || '',
    isImported: false,
    createdByUid: params.createdByUid,
    createdAt: now,
  };

  const sumRef = doc(db, 'dailySummaries', params.date);
  const sumSnap = await getDoc(sumRef);
  const prev = sumSnap.exists() ? (sumSnap.data() as DailySummaryRecord) : null;
  const totalSales = prev?.totalSales || 0;
  const totalCogs = prev?.totalCogs || 0;
  const totalWriteOffs = prev?.totalWriteOffs || 0;
  const totalExpenses = (prev?.totalExpenses || 0) + amount;
  const grossProfit = totalSales - totalCogs;
  const nextSum: DailySummaryRecord = {
    date: params.date,
    totalSales,
    totalCogs,
    grossProfit,
    totalExpenses,
    totalWriteOffs,
    netProfit: grossProfit - totalExpenses - totalWriteOffs,
    totalItems: prev?.totalItems || 0,
    transactionCount: prev?.transactionCount || 0,
    bySectionSales: prev?.bySectionSales ?? {},
    bySectionCost: prev?.bySectionCost ?? {},
    bySectionQty: prev?.bySectionQty ?? {},
    isImported: false,
    updatedAt: now,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'expenses', expenseId), record);
  batch.set(sumRef, nextSum);

  try {
    await batch.commit();
    invalidateCache('summaries');
    return record;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `expenses/${expenseId}`);
  }
}

export async function deleteExpense(expense: ExpenseRecord): Promise<void> {
  const now = new Date().toISOString();
  const sumRef = doc(db, 'dailySummaries', expense.date);
  const sumSnap = await getDoc(sumRef);
  const batch = writeBatch(db);
  batch.delete(doc(db, 'expenses', expense.expenseId));
  if (sumSnap.exists()) {
    const prev = sumSnap.data() as DailySummaryRecord;
    const totalExpenses = Math.max(0, (prev.totalExpenses || 0) - expense.amount);
    batch.set(sumRef, {
      ...prev,
      totalExpenses,
      netProfit: prev.grossProfit - totalExpenses - (prev.totalWriteOffs || 0),
      updatedAt: now,
    });
  }
  try {
    await batch.commit();
    invalidateCache('summaries');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `expenses/${expense.expenseId}`);
  }
}

// =========================================================================
// SUMMARIES (Dashboard & Reports)
// =========================================================================
export async function listDailySalesSummaries(startDate?: string, endDate?: string): Promise<DailySalesSummaryRecord[]> {
  const key = `summaries:staff:${startDate || 'all'}:${endDate || 'all'}`;
  const cached = getCached<DailySalesSummaryRecord[]>(key);
  if (cached) return cached;
  try {
    const snap = await getDocs(query(collection(db, 'dailySalesSummaries'), limit(366)));
    let items = snap.docs.map((d) => d.data() as DailySalesSummaryRecord);
    if (startDate) items = items.filter((s) => s.date >= startDate);
    if (endDate) items = items.filter((s) => s.date <= endDate);
    items.sort((a, b) => a.date.localeCompare(b.date));
    return setCached(key, items, 45_000);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'dailySalesSummaries');
  }
}

export async function listDailyOwnerSummaries(startDate?: string, endDate?: string): Promise<DailySummaryRecord[]> {
  const key = `summaries:owner:${startDate || 'all'}:${endDate || 'all'}`;
  const cached = getCached<DailySummaryRecord[]>(key);
  if (cached) return cached;
  try {
    const snap = await getDocs(query(collection(db, 'dailySummaries'), limit(366)));
    let items = snap.docs.map((d) => d.data() as DailySummaryRecord);
    if (startDate) items = items.filter((s) => s.date >= startDate);
    if (endDate) items = items.filter((s) => s.date <= endDate);
    items.sort((a, b) => a.date.localeCompare(b.date));
    return setCached(key, items, 45_000);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'dailySummaries');
  }
}

// =========================================================================
// PRICING, COST HISTORY, COMPETITOR PRICES, APPROVALS (OWNER-ONLY)
// =========================================================================
export async function listCostHistory(productId?: string): Promise<CostHistoryRecord[]> {
  try {
    const q = productId
      ? query(collection(db, 'costHistory'), where('productId', '==', productId), limit(100))
      : query(collection(db, 'costHistory'), limit(500));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as CostHistoryRecord)
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'costHistory');
  }
}

export async function listCompetitorPrices(): Promise<CompetitorPriceRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'competitorPrices'), limit(1000)));
    return snap.docs
      .map((d) => d.data() as CompetitorPriceRecord)
      .sort((a, b) => b.dateChecked.localeCompare(a.dateChecked));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'competitorPrices');
  }
}

export async function addCompetitorPrice(params: {
  product: ProductRecord;
  store: string;
  price: number;
  dateChecked: string;
}): Promise<CompetitorPriceRecord> {
  const now = new Date().toISOString();
  const priceId = toSafeId(`${params.product.rawProductId}_${params.store}_${params.dateChecked}`, 'cp');
  const record: CompetitorPriceRecord = {
    priceId,
    productId: params.product.productId,
    productName: params.product.name,
    store: params.store.trim(),
    price: Math.max(0, Number(params.price) || 0),
    dateChecked: params.dateChecked,
    isImported: false,
    createdAt: now,
  };
  try {
    await setDoc(doc(db, 'competitorPrices', priceId), record);
    return record;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `competitorPrices/${priceId}`);
  }
}

export async function listPriceApprovals(): Promise<PriceApprovalRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'priceApprovals'), limit(500)));
    return snap.docs
      .map((d) => d.data() as PriceApprovalRecord)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'priceApprovals');
  }
}

export async function createPriceApprovalIfNeeded(params: {
  product: ProductRecord;
  newCost: number;
  settings: StoreSettingsRecord;
  reason: string;
  type?: 'margin' | 'competitor';
  suggestedOverride?: number;
  competitorStore?: string;
  competitorPrice?: number;
}): Promise<PriceApprovalRecord> {
  const now = new Date().toISOString();
  const type = params.type ?? 'margin';
  const suggestedPrice =
    params.suggestedOverride ?? calcSuggestedPrice(params.newCost, params.settings.targetMarginPct);
  const minAllowedPrice = calcMinAllowedPrice(params.newCost, params.settings.minMarginPct);
  const approvalId = toSafeId(`${type}_${params.product.productId}_${suggestedPrice}`, 'pa');

  const record: PriceApprovalRecord = {
    approvalId,
    productId: params.product.productId,
    productName: params.product.name,
    type,
    currentPrice: params.product.sellPrice,
    suggestedPrice,
    costPrice: params.newCost,
    minAllowedPrice,
    competitorStore: params.competitorStore || '',
    competitorPrice: params.competitorPrice ?? 0,
    targetMarginPct: params.settings.targetMarginPct,
    minMarginPct: params.settings.minMarginPct,
    reason: params.reason.slice(0, 390),
    status: 'pending',
    createdAt: now,
  };

  try {
    await setDoc(doc(db, 'priceApprovals', approvalId), record);
    return record;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `priceApprovals/${approvalId}`);
  }
}

export async function resolvePriceApproval(
  approval: PriceApprovalRecord,
  action: 'approved' | 'dismissed',
  ownerUid: string,
): Promise<void> {
  const now = new Date().toISOString();
  const batch = writeBatch(db);
  batch.update(doc(db, 'priceApprovals', approval.approvalId), {
    status: action,
    resolvedAt: now,
    resolvedBy: ownerUid,
  });
  if (action === 'approved') {
    batch.update(doc(db, 'products', approval.productId), {
      sellPrice: approval.suggestedPrice,
      updatedAt: now,
    });
  }
  try {
    await batch.commit();
    invalidateCache('products');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `priceApprovals/${approval.approvalId}`);
  }
}

// =========================================================================
// CSV IMPORTS (OWNER-ONLY, batches up to 400-500, idempotent, NO stock change on history!)
// =========================================================================
export interface ImportSummaryResult {
  importedCount: number;
  skippedCount: number;
  message: string;
}

export async function listImportJobs(): Promise<ImportJobRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'importJobs'), limit(50)));
    return snap.docs
      .map((d) => d.data() as ImportJobRecord)
      .sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'importJobs');
  }
}

async function logImportJob(type: ImportType, filename: string, rowCount: number, importedCount: number, skippedCount: number, importedBy: string) {
  const now = new Date().toISOString();
  const jobId = toSafeId(`job_${type}_${now}`, 'job');
  await setDoc(doc(db, 'importJobs', jobId), {
    jobId,
    type,
    filename: filename.slice(0, 190),
    rowCount,
    importedCount,
    skippedCount,
    importedAt: now,
    importedBy,
  } satisfies ImportJobRecord);
}

export async function importProductsCSV(
  rows: Array<{
    ProductID: string;
    Name: string;
    Section: string;
    Unit: string;
    Strength: string;
    Form: string;
    Prescription: boolean;
    Size: string;
    Colour: string;
    CostPrice: number;
    SellPrice: number;
    Quantity: number;
    MinStock: number;
    BatchNo: string;
    Expiry: string;
    Supplier: string;
  }>,
  filename: string,
  ownerUid: string,
  onProgress?: (done: number, total: number) => void,
): Promise<ImportSummaryResult> {
  const now = new Date().toISOString();
  const today = todayISO();

  // Group rows by ProductID so multi-batch products sum their CURRENT stock cleanly
  const grouped = new Map<string, typeof rows>();
  for (const r of rows) {
    const pid = r.ProductID.trim();
    if (!pid) continue;
    const arr = grouped.get(pid) ?? [];
    arr.push(r);
    grouped.set(pid, arr);
  }

  // Ensure any new sections exist
  const sectionNames = new Set<string>();
  const ops: Array<{ type: 'section' | 'product' | 'productCost' | 'batch' | 'batchCost'; id: string; data: unknown }> = [];

  for (const [rawId, list] of grouped.entries()) {
    const first = list[0];
    const productId = toSafeId(rawId, 'prod');
    const secName = first.Section.trim() || 'Others';
    sectionNames.add(secName);

    const totalQty = list.reduce((sum, r) => sum + Math.max(0, r.Quantity), 0);
    const totalCostVal = list.reduce((sum, r) => sum + Math.max(0, r.Quantity) * Math.max(0, r.CostPrice), 0);
    const avgCost = totalQty > 0 ? totalCostVal / totalQty : Math.max(0, first.CostPrice);
    const latestCost = Math.max(0, list[list.length - 1].CostPrice);

    const datedBatches = list
      .filter((r) => r.Quantity > 0 && r.Expiry)
      .sort((a, b) => a.Expiry.localeCompare(b.Expiry));
    const earliestExpiry = datedBatches[0]?.Expiry || '';
    const activeBatchesCount = list.filter((r) => r.Quantity > 0).length;

    const prodDoc: ProductRecord = {
      productId,
      rawProductId: rawId.slice(0, 78),
      name: first.Name.trim().slice(0, 198),
      nameLower: first.Name.trim().toLowerCase().slice(0, 198),
      section: secName.slice(0, 78),
      unit: (first.Unit.trim() || 'pack').slice(0, 38),
      strength: first.Strength.trim().slice(0, 78),
      form: first.Form.trim().slice(0, 78),
      prescription: first.Prescription,
      size: first.Size.trim().slice(0, 38),
      colour: first.Colour.trim().slice(0, 38),
      sellPrice: Math.max(0, first.SellPrice),
      quantity: totalQty,
      minStock: Math.max(0, first.MinStock),
      supplier: first.Supplier.trim().slice(0, 158),
      activeBatchesCount,
      earliestExpiry,
      totalSoldQty: 0,
      avgDailySales: 0,
      lastSoldDate: '',
      isImported: true,
      searchTokens: buildSearchTokens([rawId, first.Name, secName, first.Strength, first.Form, first.Supplier]),
      updatedAt: now,
    };

    const prodCostDoc: ProductCostRecord = {
      productId,
      costPrice: latestCost,
      avgCostPrice: Number(avgCost.toFixed(2)),
      lastSupplier: first.Supplier.trim().slice(0, 158),
      isImported: true,
      updatedAt: now,
    };

    ops.push({ type: 'product', id: productId, data: prodDoc });
    ops.push({ type: 'productCost', id: productId, data: prodCostDoc });

    for (let idx = 0; idx < list.length; idx += 1) {
      const r = list[idx];
      const batchNo = r.BatchNo.trim() || `B-${idx + 1}`;
      const expiry = r.Expiry.trim() || '';
      const batchId = toSafeId(`${rawId}_${batchNo}_${expiry || 'na'}`, 'batch');
      ops.push({
        type: 'batch',
        id: batchId,
        data: {
          batchId,
          productId,
          productName: prodDoc.name,
          section: prodDoc.section,
          batchNo: batchNo.slice(0, 78),
          expiry,
          quantity: Math.max(0, r.Quantity),
          supplier: r.Supplier.trim().slice(0, 158),
          receivedDate: today,
          isImported: true,
          updatedAt: now,
        } satisfies BatchRecord,
      });
      ops.push({
        type: 'batchCost',
        id: batchId,
        data: {
          batchId,
          productId,
          costPrice: Math.max(0, r.CostPrice),
          supplier: r.Supplier.trim().slice(0, 158),
          receivedDate: today,
          isImported: true,
          updatedAt: now,
        } satisfies BatchCostRecord,
      });
    }
  }

  // Upsert any brand-new sections
  const existingSecs = await ensureDefaultSections(true);
  const existingLower = new Set(existingSecs.map((s) => s.name.toLowerCase()));
  let orderCounter = existingSecs.length + 1;
  for (const name of sectionNames) {
    if (!existingLower.has(name.toLowerCase())) {
      const sectionId = toSafeId(name, 'sec');
      ops.unshift({
        type: 'section',
        id: sectionId,
        data: {
          sectionId,
          name,
          icon: 'Package',
          isDefault: false,
          sortOrder: orderCounter++,
          createdAt: now,
        } satisfies SectionRecord,
      });
    }
  }

  await commitChunks(
    ops,
    400,
    (batch, chunk) => {
      for (const op of chunk) {
        const colName =
          op.type === 'section'
            ? 'sections'
            : op.type === 'product'
              ? 'products'
              : op.type === 'productCost'
                ? 'productCosts'
                : op.type === 'batch'
                  ? 'batches'
                  : 'batchCosts';
        batch.set(doc(db, colName, op.id), op.data as DocumentData);
      }
    },
    onProgress,
    'products',
  );

  await logImportJob('products', filename, rows.length, grouped.size, rows.length - grouped.size, ownerUid);
  invalidateCache();
  return {
    importedCount: grouped.size,
    skippedCount: 0,
    message: `Imported ${grouped.size} products across ${rows.length} batch row(s).`,
  };
}

export async function importSuppliersCSV(
  rows: Array<{ Supplier: string; Phone: string; DeliveryDays: number }>,
  filename: string,
  ownerUid: string,
  onProgress?: (done: number, total: number) => void,
): Promise<ImportSummaryResult> {
  const now = new Date().toISOString();
  const dedup = new Map<string, SupplierRecord>();
  for (const r of rows) {
    const name = r.Supplier.trim();
    if (!name) continue;
    const supplierId = toSafeId(name, 'sup');
    dedup.set(supplierId, {
      supplierId,
      name: name.slice(0, 158),
      phone: r.Phone.trim().slice(0, 38),
      deliveryDays: Math.max(0, Math.round(r.DeliveryDays)),
      isImported: true,
      updatedAt: now,
    });
  }
  const list = Array.from(dedup.values());
  await commitChunks(
    list,
    400,
    (batch, chunk) => {
      for (const s of chunk) batch.set(doc(db, 'suppliers', s.supplierId), s);
    },
    onProgress,
    'suppliers',
  );
  await logImportJob('suppliers', filename, rows.length, list.length, rows.length - list.length, ownerUid);
  invalidateCache('suppliers');
  return { importedCount: list.length, skippedCount: 0, message: `Imported ${list.length} supplier(s).` };
}

/**
 * IMPORTANT: Imported sales_history is PAST RECORDS ONLY for reports & demand velocity.
 * It NEVER modifies current stock (`quantity`) on products or batches.
 */
export async function importSalesHistoryCSV(
  rows: Array<{
    ReceiptNo: string;
    Date: string;
    ProductID: string;
    Quantity: number;
    UnitPrice: number;
    UnitCost: number;
    PaymentMethod: string;
  }>,
  filename: string,
  ownerUid: string,
  onProgress?: (done: number, total: number) => void,
): Promise<ImportSummaryResult> {
  const now = new Date().toISOString();
  const products = await listAllProductsLite(5000);
  const prodByRawId = new Map<string, ProductRecord>();
  const prodById = new Map<string, ProductRecord>();
  for (const p of products) {
    prodByRawId.set(p.rawProductId.toLowerCase(), p);
    prodById.set(p.productId, p);
  }

  // Group by ReceiptNo for idempotent, duplicate-free re-import
  const receipts = new Map<string, typeof rows>();
  for (const r of rows) {
    if (!r.ReceiptNo || !r.Date || !r.ProductID) continue;
    const key = r.ReceiptNo.trim();
    const arr = receipts.get(key) ?? [];
    arr.push(r);
    receipts.set(key, arr);
  }

  const dailyOwner = new Map<string, DailySummaryRecord>();
  const dailyStaff = new Map<string, DailySalesSummaryRecord>();
  const soldByProduct = new Map<string, { totalQty: number; lastDate: string; minDate: string; maxDate: string }>();

  const ops: Array<{ col: string; id: string; data: unknown }> = [];

  for (const [receiptNo, lines] of receipts.entries()) {
    const saleId = toSafeId(receiptNo, 'imp_sale');
    const date = lines[0].Date.trim();
    const rawPay = (lines[0].PaymentMethod || 'cash').toLowerCase();
    const paymentMethod: PaymentMethod =
      rawPay.includes('pos') || rawPay.includes('card')
        ? 'pos'
        : rawPay.includes('transfer') || rawPay.includes('bank')
          ? 'transfer'
          : 'cash';

    const saleItems: SaleLineItem[] = [];
    const costItems: SaleCostLineItem[] = [];
    let totalRevenue = 0;
    let totalCost = 0;
    let itemsCount = 0;
    const bySecRev: Record<string, number> = {};
    const bySecCost: Record<string, number> = {};
    const bySecQty: Record<string, number> = {};

    for (const ln of lines.slice(0, 190)) {
      const prod = prodByRawId.get(ln.ProductID.trim().toLowerCase()) ?? prodById.get(toSafeId(ln.ProductID, 'prod'));
      const productId = prod?.productId ?? toSafeId(ln.ProductID, 'prod');
      const productName = prod?.name ?? ln.ProductID;
      const section = prod?.section ?? 'Others';
      const qty = Math.max(0, ln.Quantity);
      const lineTotal = qty * Math.max(0, ln.UnitPrice);
      const lineCost = qty * Math.max(0, ln.UnitCost);

      totalRevenue += lineTotal;
      totalCost += lineCost;
      itemsCount += qty;
      bySecRev[section] = (bySecRev[section] || 0) + lineTotal;
      bySecCost[section] = (bySecCost[section] || 0) + lineCost;
      bySecQty[section] = (bySecQty[section] || 0) + qty;

      saleItems.push({
        productId,
        productName,
        section,
        batchId: '',
        batchNo: 'HISTORY',
        expiry: '',
        quantity: qty,
        unitPrice: Math.max(0, ln.UnitPrice),
        lineTotal,
      });
      costItems.push({
        productId,
        productName,
        section,
        batchId: '',
        batchNo: 'HISTORY',
        expiry: '',
        quantity: qty,
        unitPrice: Math.max(0, ln.UnitPrice),
        lineTotal,
        unitCost: Math.max(0, ln.UnitCost),
        lineCost,
        lineProfit: lineTotal - lineCost,
      });

      // Track demand velocity ONLY (never touch current quantity!)
      if (prod) {
        const prevVel = soldByProduct.get(productId) ?? {
          totalQty: 0,
          lastDate: date,
          minDate: date,
          maxDate: date,
        };
        prevVel.totalQty += qty;
        if (date > prevVel.lastDate) prevVel.lastDate = date;
        if (date < prevVel.minDate) prevVel.minDate = date;
        if (date > prevVel.maxDate) prevVel.maxDate = date;
        soldByProduct.set(productId, prevVel);
      }
    }

    ops.push({
      col: 'sales',
      id: saleId,
      data: {
        saleId,
        receiptNo: receiptNo.slice(0, 78),
        date,
        paymentMethod,
        totalAmount: totalRevenue,
        itemsCount,
        cashierUid: ownerUid,
        cashierName: 'Imported History',
        costSynced: true,
        isImported: true,
        items: saleItems,
        createdAt: now,
      } satisfies SaleRecord,
    });

    ops.push({
      col: 'saleCosts',
      id: saleId,
      data: {
        saleId,
        receiptNo: receiptNo.slice(0, 78),
        date,
        totalRevenue,
        totalCost,
        grossProfit: totalRevenue - totalCost,
        bySectionRevenue: bySecRev,
        bySectionCost: bySecCost,
        items: costItems,
        isImported: true,
        updatedAt: now,
      } satisfies SaleCostRecord,
    });

    const dOwner = dailyOwner.get(date) ?? {
      date,
      totalSales: 0,
      totalCogs: 0,
      grossProfit: 0,
      totalExpenses: 0,
      totalWriteOffs: 0,
      netProfit: 0,
      totalItems: 0,
      transactionCount: 0,
      bySectionSales: {},
      bySectionCost: {},
      bySectionQty: {},
      isImported: true,
      updatedAt: now,
    };
    dOwner.totalSales += totalRevenue;
    dOwner.totalCogs += totalCost;
    dOwner.grossProfit = dOwner.totalSales - dOwner.totalCogs;
    dOwner.netProfit = dOwner.grossProfit - dOwner.totalExpenses - dOwner.totalWriteOffs;
    dOwner.totalItems += itemsCount;
    dOwner.transactionCount += 1;
    for (const [s, v] of Object.entries(bySecRev)) dOwner.bySectionSales[s] = (dOwner.bySectionSales[s] || 0) + v;
    for (const [s, v] of Object.entries(bySecCost)) dOwner.bySectionCost[s] = (dOwner.bySectionCost[s] || 0) + v;
    for (const [s, v] of Object.entries(bySecQty)) dOwner.bySectionQty[s] = (dOwner.bySectionQty[s] || 0) + v;
    dailyOwner.set(date, dOwner);

    const dStaff = dailyStaff.get(date) ?? {
      date,
      totalSales: 0,
      totalItems: 0,
      transactionCount: 0,
      bySectionSales: {},
      bySectionQty: {},
      isImported: true,
      updatedAt: now,
    };
    dStaff.totalSales += totalRevenue;
    dStaff.totalItems += itemsCount;
    dStaff.transactionCount += 1;
    for (const [s, v] of Object.entries(bySecRev)) dStaff.bySectionSales[s] = (dStaff.bySectionSales[s] || 0) + v;
    for (const [s, v] of Object.entries(bySecQty)) dStaff.bySectionQty[s] = (dStaff.bySectionQty[s] || 0) + v;
    dailyStaff.set(date, dStaff);
  }

  // Merge with any existing dailySummaries for the affected dates (preserve expenses/write-offs)
  for (const [date, sum] of dailyOwner.entries()) {
    const snap = await getDoc(doc(db, 'dailySummaries', date));
    if (snap.exists()) {
      const prev = snap.data() as DailySummaryRecord;
      sum.totalExpenses = prev.totalExpenses || 0;
      sum.totalWriteOffs = prev.totalWriteOffs || 0;
      sum.netProfit = sum.grossProfit - sum.totalExpenses - sum.totalWriteOffs;
    }
    ops.push({ col: 'dailySummaries', id: date, data: sum });
  }
  for (const [date, sum] of dailyStaff.entries()) {
    ops.push({ col: 'dailySalesSummaries', id: date, data: sum });
  }

  // Commit sales + costs + summaries in batches <= 400
  await commitChunks(
    ops,
    400,
    (batch, chunk) => {
      for (const op of chunk) batch.set(doc(db, op.col, op.id), op.data as DocumentData);
    },
    onProgress,
    'sales',
  );

  // Update demand velocity metadata on products WITHOUT modifying quantity!
  const velEntries = Array.from(soldByProduct.entries());
  await commitChunks(
    velEntries,
    400,
    (batch, chunk) => {
      for (const [productId, vel] of chunk) {
        const spanDays = Math.max(
          1,
          Math.round((new Date(vel.maxDate).getTime() - new Date(vel.minDate).getTime()) / 86_400_000) + 1,
        );
        const avgDailySales = Number((vel.totalQty / Math.max(spanDays, 30)).toFixed(3));
        batch.update(doc(db, 'products', productId), {
          totalSoldQty: vel.totalQty,
          avgDailySales,
          lastSoldDate: vel.lastDate,
          updatedAt: now,
        });
      }
    },
    undefined,
    'products',
  );

  await logImportJob('sales_history', filename, rows.length, receipts.size, 0, ownerUid);
  invalidateCache('summaries');
  invalidateCache('products');
  return {
    importedCount: receipts.size,
    skippedCount: 0,
    message: `Imported ${receipts.size} sales receipt(s) across ${dailyOwner.size} day(s). Current stock was NOT changed.`,
  };
}

export async function importExpensesCSV(
  rows: Array<{ Date: string; Category: string; Amount: number }>,
  filename: string,
  ownerUid: string,
  onProgress?: (done: number, total: number) => void,
): Promise<ImportSummaryResult> {
  const now = new Date().toISOString();
  const occurrence = new Map<string, number>();
  const expenseDocs: ExpenseRecord[] = [];
  const byDate = new Map<string, number>();

  for (const r of rows) {
    if (!r.Date || !r.Category) continue;
    const baseKey = `${r.Date}_${r.Category.trim().toLowerCase()}_${r.Amount}`;
    const idx = occurrence.get(baseKey) ?? 0;
    occurrence.set(baseKey, idx + 1);
    const expenseId = toSafeId(`imp_exp_${stableHash(baseKey)}_${idx}`, 'exp');
    const amount = Math.max(0, r.Amount);
    expenseDocs.push({
      expenseId,
      date: r.Date.trim(),
      category: r.Category.trim().slice(0, 98),
      amount,
      note: 'Imported expense',
      isImported: true,
      createdByUid: ownerUid,
      createdAt: now,
    });
    byDate.set(r.Date.trim(), (byDate.get(r.Date.trim()) || 0) + amount);
  }

  const ops: Array<{ col: string; id: string; data: unknown }> = expenseDocs.map((e) => ({
    col: 'expenses',
    id: e.expenseId,
    data: e,
  }));

  for (const [date, totalExp] of byDate.entries()) {
    const snap = await getDoc(doc(db, 'dailySummaries', date));
    const prev: DailySummaryRecord = snap.exists()
      ? (snap.data() as DailySummaryRecord)
      : {
          date,
          totalSales: 0,
          totalCogs: 0,
          grossProfit: 0,
          totalExpenses: 0,
          totalWriteOffs: 0,
          netProfit: 0,
          totalItems: 0,
          transactionCount: 0,
          bySectionSales: {},
          bySectionCost: {},
          bySectionQty: {},
          isImported: true,
          updatedAt: now,
        };
    const next: DailySummaryRecord = {
      ...prev,
      totalExpenses: totalExp,
      netProfit: prev.grossProfit - totalExp - (prev.totalWriteOffs || 0),
      updatedAt: now,
    };
    ops.push({ col: 'dailySummaries', id: date, data: next });
  }

  await commitChunks(
    ops,
    400,
    (batch, chunk) => {
      for (const op of chunk) batch.set(doc(db, op.col, op.id), op.data as DocumentData);
    },
    onProgress,
    'expenses',
  );

  await logImportJob('expenses', filename, rows.length, expenseDocs.length, 0, ownerUid);
  invalidateCache('summaries');
  return { importedCount: expenseDocs.length, skippedCount: 0, message: `Imported ${expenseDocs.length} expense record(s).` };
}

/**
 * IMPORTANT: Imported cost_history is PAST RECORDS ONLY. It updates cost history
 * and checks whether rising supplier costs drop margin below target (queuing owner
 * approval without changing prices automatically). It NEVER modifies stock quantity.
 */
export async function importCostHistoryCSV(
  rows: Array<{ ProductID: string; Date: string; UnitCost: number; Supplier: string }>,
  filename: string,
  ownerUid: string,
  onProgress?: (done: number, total: number) => void,
): Promise<ImportSummaryResult> {
  const now = new Date().toISOString();
  const [products, settings] = await Promise.all([listAllProductsLite(5000), getStoreSettings()]);
  const prodByRaw = new Map(products.map((p) => [p.rawProductId.toLowerCase(), p]));

  const dedup = new Map<string, CostHistoryRecord>();
  const latestByProduct = new Map<string, CostHistoryRecord>();

  for (const r of rows) {
    if (!r.ProductID || !r.Date) continue;
    const prod = prodByRaw.get(r.ProductID.trim().toLowerCase());
    const productId = prod?.productId ?? toSafeId(r.ProductID, 'prod');
    const historyId = toSafeId(`${productId}_${r.Date}_${r.UnitCost}_${r.Supplier}`, 'ch');
    const entry: CostHistoryRecord = {
      historyId,
      productId,
      date: r.Date.trim(),
      unitCost: Math.max(0, r.UnitCost),
      supplier: r.Supplier.trim().slice(0, 158),
      isImported: true,
      createdAt: now,
    };
    dedup.set(historyId, entry);
    const prevLatest = latestByProduct.get(productId);
    if (!prevLatest || entry.date >= prevLatest.date) {
      latestByProduct.set(productId, entry);
    }
  }

  const historyList = Array.from(dedup.values());
  const ops: Array<{ col: string; id: string; data: unknown }> = historyList.map((h) => ({
    col: 'costHistory',
    id: h.historyId,
    data: h,
  }));

  let approvalsQueued = 0;
  for (const [productId, latest] of latestByProduct.entries()) {
    const prod = products.find((p) => p.productId === productId);
    if (!prod || prod.sellPrice <= 0 || latest.unitCost <= 0) continue;
    const margin = calcMarginPct(prod.sellPrice, latest.unitCost);
    if (margin < settings.targetMarginPct) {
      const suggested = calcSuggestedPrice(latest.unitCost, settings.targetMarginPct);
      const minAllowed = calcMinAllowedPrice(latest.unitCost, settings.minMarginPct);
      const approvalId = toSafeId(`margin_${productId}_${suggested}`, 'pa');
      ops.push({
        col: 'priceApprovals',
        id: approvalId,
        data: {
          approvalId,
          productId,
          productName: prod.name,
          type: 'margin',
          currentPrice: prod.sellPrice,
          suggestedPrice: suggested,
          costPrice: latest.unitCost,
          minAllowedPrice: minAllowed,
          targetMarginPct: settings.targetMarginPct,
          minMarginPct: settings.minMarginPct,
          reason: `Latest cost ₦${latest.unitCost.toLocaleString()} (${latest.date}) puts margin at ${margin.toFixed(1)}%, below target ${settings.targetMarginPct}%.`,
          status: 'pending',
          createdAt: now,
        } satisfies PriceApprovalRecord,
      });
      approvalsQueued += 1;
    }
  }

  await commitChunks(
    ops,
    400,
    (batch, chunk) => {
      for (const op of chunk) batch.set(doc(db, op.col, op.id), op.data as DocumentData);
    },
    onProgress,
    'costHistory',
  );

  await logImportJob('cost_history', filename, rows.length, historyList.length, 0, ownerUid);
  return {
    importedCount: historyList.length,
    skippedCount: 0,
    message: `Imported ${historyList.length} cost history row(s). ${approvalsQueued > 0 ? `Queued ${approvalsQueued} price review suggestion(s) for your approval.` : 'No prices needed adjustment.'}`,
  };
}

export async function importCompetitorPricesCSV(
  rows: Array<{ ProductID: string; Store: string; Price: number; DateChecked: string }>,
  filename: string,
  ownerUid: string,
  onProgress?: (done: number, total: number) => void,
): Promise<ImportSummaryResult> {
  const now = new Date().toISOString();
  const products = await listAllProductsLite(5000);
  const prodByRaw = new Map(products.map((p) => [p.rawProductId.toLowerCase(), p]));

  const dedup = new Map<string, CompetitorPriceRecord>();
  for (const r of rows) {
    if (!r.ProductID || !r.Store || !r.DateChecked) continue;
    const prod = prodByRaw.get(r.ProductID.trim().toLowerCase());
    const productId = prod?.productId ?? toSafeId(r.ProductID, 'prod');
    const priceId = toSafeId(`${productId}_${r.Store}_${r.DateChecked}`, 'cp');
    dedup.set(priceId, {
      priceId,
      productId,
      productName: prod?.name ?? r.ProductID,
      store: r.Store.trim().slice(0, 118),
      price: Math.max(0, r.Price),
      dateChecked: r.DateChecked.trim(),
      isImported: true,
      createdAt: now,
    });
  }

  const list = Array.from(dedup.values());
  await commitChunks(
    list,
    400,
    (batch, chunk) => {
      for (const c of chunk) batch.set(doc(db, 'competitorPrices', c.priceId), c);
    },
    onProgress,
    'competitorPrices',
  );

  await logImportJob('competitor_prices', filename, rows.length, list.length, 0, ownerUid);
  return { importedCount: list.length, skippedCount: 0, message: `Imported ${list.length} competitor price observation(s).` };
}

export async function deleteAllImportedData(
  onProgress?: (stage: string, deletedCount: number) => void,
): Promise<number> {
  const collections = [
    'products',
    'productCosts',
    'batches',
    'batchCosts',
    'suppliers',
    'sales',
    'saleCosts',
    'expenses',
    'costHistory',
    'competitorPrices',
    'dailySalesSummaries',
    'dailySummaries',
  ];

  let totalDeleted = 0;
  for (const colName of collections) {
    onProgress?.(`Clearing ${colName}…`, totalDeleted);
    let hasMore = true;
    while (hasMore) {
      try {
        const snap = await getDocs(
          query(collection(db, colName), where('isImported', '==', true), limit(400)),
        );
        if (snap.empty) {
          hasMore = false;
          break;
        }
        const batch = writeBatch(db);
        for (const d of snap.docs) batch.delete(d.ref);
        await batch.commit();
        totalDeleted += snap.size;
        onProgress?.(`Clearing ${colName}…`, totalDeleted);
        if (snap.size < 400) hasMore = false;
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, colName);
      }
    }
  }

  // Also clear import jobs log
  try {
    const jobSnap = await getDocs(query(collection(db, 'importJobs'), limit(200)));
    if (!jobSnap.empty) {
      const batch = writeBatch(db);
      for (const d of jobSnap.docs) batch.delete(d.ref);
      await batch.commit();
      totalDeleted += jobSnap.size;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'importJobs');
  }

  invalidateCache();
  return totalDeleted;
}

export async function getAuthBearerToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  return user.getIdToken();
}
