import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Layers,
  Package,
  Plus,
  Search,
} from 'lucide-react';
import { calcMarginPct, classifyExpiryBucket } from '../lib/analytics';
import {
  countProducts,
  createOrUpdateProduct,
  getBatchCostsMap,
  getProductCostsMap,
  listBatchesForProduct,
  listProductsPage,
  PRODUCTS_PAGE_SIZE,
} from '../lib/db';
import { friendlyErrorMessage } from '../lib/firebase';
import { formatDateLong, formatNaira, formatNumber, formatPct } from '../lib/format';
import type {
  BatchCostRecord,
  BatchRecord,
  ProductCostRecord,
  ProductRecord,
  RoleRecord,
  SectionRecord,
} from '../lib/types';
import {
  EmptyState,
  inputClass,
  labelClass,
  Modal,
  PrimaryButton,
  SecondaryButton,
  SectionIcon,
  StatusLabel,
  TableSkeleton,
  type ToastMessage,
} from '../components/ui';

export function InventoryPage({
  userRole,
  sections,
  onToast,
  onGoToImport,
  refreshKey,
}: {
  userRole: RoleRecord;
  sections: SectionRecord[];
  onToast: (msg: Omit<ToastMessage, 'id'>) => void;
  onGoToImport: () => void;
  refreshKey: number;
}) {
  const isOwner = userRole.role === 'owner';
  const [activeSection, setActiveSection] = useState<string>('All');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'out' | 'rx'>('all');
  const [sortBy, setSortBy] = useState<'name' | 'quantity' | 'sellPrice' | 'earliestExpiry'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [costsMap, setCostsMap] = useState<Map<string, ProductCostRecord>>(new Map());
  const [totalCount, setTotalCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [pageIndex, setPageIndex] = useState(0);
  const [cursorStack, setCursorStack] = useState<unknown[]>([null]);
  const [hasMore, setHasMore] = useState(false);

  // Batch inspection modal
  const [batchModalProduct, setBatchModalProduct] = useState<ProductRecord | null>(null);
  const [productBatches, setProductBatches] = useState<BatchRecord[]>([]);
  const [batchCostsMap, setBatchCostsMap] = useState<Map<string, BatchCostRecord>>(new Map());
  const [loadingBatches, setLoadingBatches] = useState(false);

  // Add / edit product modal (Owner only)
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);
  const [formState, setFormState] = useState({
    rawProductId: '',
    name: '',
    section: 'Drugs',
    unit: 'pack',
    strength: '',
    form: '',
    prescription: false,
    size: '',
    colour: '',
    costPrice: '',
    sellPrice: '',
    quantity: '',
    minStock: '5',
    supplier: '',
    batchNo: '',
    expiry: '',
  });

  // Debounce search so Firestore isn't queried on every keystroke
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPageIndex(0);
      setCursorStack([null]);
    }, 300);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const loadPage = async (targetPageIdx: number, cursor: unknown) => {
    setLoading(true);
    try {
      const [pageRes, countRes] = await Promise.all([
        listProductsPage({
          section: activeSection,
          search: searchQuery,
          stockFilter,
          sortBy,
          sortDir,
          pageSize: PRODUCTS_PAGE_SIZE,
          cursor,
        }),
        countProducts(activeSection),
      ]);
      setProducts(pageRes.items);
      setHasMore(pageRes.hasMore);
      setTotalCount(countRes);

      if (pageRes.lastCursor) {
        setCursorStack((prev) => {
          const next = [...prev];
          next[targetPageIdx + 1] = pageRes.lastCursor;
          return next;
        });
      }

      if (isOwner && pageRes.items.length > 0) {
        const ids = pageRes.items.map((p) => p.productId);
        // Fetch cost map in chunks of 30 max for Firestore 'in' queries
        const merged = new Map<string, ProductCostRecord>();
        if (ids.length <= 30) {
          const m = await getProductCostsMap(ids);
          m.forEach((v, k) => merged.set(k, v));
        } else {
          const allCosts = await getProductCostsMap();
          allCosts.forEach((v, k) => merged.set(k, v));
        }
        setCostsMap(merged);
      }
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPageIndex(0);
    setCursorStack([null]);
    void loadPage(0, null);
  }, [activeSection, searchQuery, stockFilter, sortBy, sortDir, refreshKey, isOwner]);

  const openBatches = async (product: ProductRecord) => {
    setBatchModalProduct(product);
    setLoadingBatches(true);
    try {
      const list = await listBatchesForProduct(product.productId);
      setProductBatches(list);
      if (isOwner) {
        const bcMap = await getBatchCostsMap();
        setBatchCostsMap(bcMap);
      }
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setLoadingBatches(false);
    }
  };

  const openAddProduct = () => {
    setFormState({
      rawProductId: '',
      name: '',
      section: activeSection !== 'All' ? activeSection : 'Drugs',
      unit: 'pack',
      strength: '',
      form: '',
      prescription: false,
      size: '',
      colour: '',
      costPrice: '',
      sellPrice: '',
      quantity: '',
      minStock: '5',
      supplier: '',
      batchNo: '',
      expiry: '',
    });
    setProductModalOpen(true);
  };

  const openEditProduct = (p: ProductRecord) => {
    const cost = costsMap.get(p.productId)?.costPrice ?? 0;
    setFormState({
      rawProductId: p.rawProductId,
      name: p.name,
      section: p.section,
      unit: p.unit,
      strength: p.strength || '',
      form: p.form || '',
      prescription: Boolean(p.prescription),
      size: p.size || '',
      colour: p.colour || '',
      costPrice: String(cost),
      sellPrice: String(p.sellPrice),
      quantity: String(p.quantity),
      minStock: String(p.minStock),
      supplier: p.supplier || '',
      batchNo: '',
      expiry: p.earliestExpiry || '',
    });
    setProductModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState.name.trim()) return;
    setSavingProduct(true);
    try {
      await createOrUpdateProduct({
        rawProductId: formState.rawProductId || undefined,
        name: formState.name,
        section: formState.section,
        unit: formState.unit,
        strength: formState.strength,
        form: formState.form,
        prescription: formState.prescription,
        size: formState.size,
        colour: formState.colour,
        costPrice: Number(formState.costPrice) || 0,
        sellPrice: Number(formState.sellPrice) || 0,
        quantity: Math.max(0, Math.floor(Number(formState.quantity) || 0)),
        minStock: Math.max(0, Math.floor(Number(formState.minStock) || 0)),
        supplier: formState.supplier,
        batchNo: formState.batchNo,
        expiry: formState.expiry,
      });
      setProductModalOpen(false);
      onToast({ tone: 'success', text: `Saved "${formState.name.trim()}".` });
      void loadPage(0, null);
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setSavingProduct(false);
    }
  };

  const isDrugForm = formState.section.toLowerCase().includes('drug');
  const isClothForm = formState.section.toLowerCase().includes('cloth');

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1A1614] tracking-tight">Inventory</h1>
          <p className="text-sm text-[#63534B] mt-1 tabular-nums">
            {totalCount.toLocaleString()} product(s) · Showing up to {PRODUCTS_PAGE_SIZE} per page
          </p>
        </div>
        {isOwner && (
          <PrimaryButton type="button" onClick={openAddProduct}>
            <Plus className="w-4 h-4" />
            Add product
          </PrimaryButton>
        )}
      </div>

      {/* Section tabs with icons */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 peach-scroll">
        <button
          type="button"
          onClick={() => setActiveSection('All')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
            activeSection === 'All'
              ? 'bg-[#F4A27A] text-[#1A1614]'
              : 'bg-white text-[#5C4D46] hover:bg-[#FFF4EC]'
          }`}
        >
          <Package className="w-4 h-4" />
          All sections
        </button>
        {sections.map((s) => {
          const active = activeSection === s.name;
          return (
            <button
              key={s.sectionId}
              type="button"
              onClick={() => setActiveSection(s.name)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#F4A27A] text-[#1A1614]'
                  : 'bg-white text-[#5C4D46] hover:bg-[#FFF4EC]'
              }`}
            >
              <SectionIcon name={s.icon || s.name} className="w-4 h-4" />
              {s.name}
            </button>
          );
        })}
      </div>

      {/* Search, filter, sort bar */}
      <div className="soft-card p-4 flex flex-col lg:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#8A766C] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by product name, ID, strength, or supplier…"
            className={`${inputClass} pl-10`}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            className={`${inputClass} w-auto`}
            value={stockFilter}
            onChange={(e) => setStockFilter(e.target.value as typeof stockFilter)}
            aria-label="Filter stock"
          >
            <option value="all">All stock levels</option>
            <option value="low">Low stock</option>
            <option value="out">Out of stock</option>
            <option value="rx">Prescription only</option>
          </select>
          <select
            className={`${inputClass} w-auto`}
            value={`${sortBy}:${sortDir}`}
            onChange={(e) => {
              const [field, dir] = e.target.value.split(':');
              setSortBy(field as typeof sortBy);
              setSortDir(dir as typeof sortDir);
            }}
            aria-label="Sort products"
          >
            <option value="name:asc">Name (A–Z)</option>
            <option value="name:desc">Name (Z–A)</option>
            <option value="quantity:asc">Stock (Low–High)</option>
            <option value="quantity:desc">Stock (High–Low)</option>
            <option value="sellPrice:asc">Price (Low–High)</option>
            <option value="sellPrice:desc">Price (High–Low)</option>
            <option value="earliestExpiry:asc">Expiry (Soonest)</option>
          </select>
        </div>
      </div>

      {/* Table */}
      {loading ? (
        <TableSkeleton rows={8} cols={isOwner ? 9 : 7} />
      ) : products.length === 0 ? (
        <EmptyState
          icon={<Package className="w-6 h-6" />}
          title="No products found"
          description={
            searchQuery || activeSection !== 'All' || stockFilter !== 'all'
              ? 'Try clearing your search term or switching section filters.'
              : 'Your catalog is empty. Import your products.csv file or add your first product.'
          }
          actionLabel={isOwner && !searchQuery ? 'Go to Import' : undefined}
          onAction={isOwner && !searchQuery ? onGoToImport : undefined}
        />
      ) : (
        <div className="soft-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#FFF8F3] border-b border-[#EFE0D6] text-xs text-[#5C4D46]">
                <tr>
                  <th className="py-3.5 px-5 font-semibold whitespace-nowrap">Product</th>
                  <th className="py-3.5 px-4 font-semibold whitespace-nowrap">Section</th>
                  <th className="py-3.5 px-4 font-semibold text-right whitespace-nowrap">In stock</th>
                  {isOwner && (
                    <th className="py-3.5 px-4 font-semibold text-right whitespace-nowrap">Cost</th>
                  )}
                  <th className="py-3.5 px-4 font-semibold text-right whitespace-nowrap">Sell price</th>
                  {isOwner && (
                    <th className="py-3.5 px-4 font-semibold text-right whitespace-nowrap">Margin</th>
                  )}
                  <th className="py-3.5 px-4 font-semibold whitespace-nowrap">Earliest expiry</th>
                  <th className="py-3.5 px-4 font-semibold whitespace-nowrap">Status</th>
                  <th className="py-3.5 px-5 font-semibold text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4E8DF]">
                {products.map((p) => {
                  const cost = costsMap.get(p.productId)?.costPrice;
                  const expInfo = p.earliestExpiry ? classifyExpiryBucket(p.earliestExpiry) : null;
                  const isLow = p.quantity > 0 && p.quantity <= p.minStock;
                  const isOut = p.quantity === 0;
                  const metaParts = [
                    p.rawProductId,
                    p.strength,
                    p.form,
                    p.size ? `Size ${p.size}` : '',
                    p.colour,
                    p.prescription ? 'Rx' : '',
                  ].filter(Boolean);

                  return (
                    <tr key={p.productId} className="hover:bg-[#FFFBF8] transition-colors">
                      <td className="py-3.5 px-5 min-w-[210px]">
                        <p className="font-semibold text-[#1A1614] leading-snug">{p.name}</p>
                        <p className="text-xs text-[#63534B] mt-0.5">{metaParts.join(' · ')}</p>
                      </td>
                      <td className="py-3.5 px-4 text-[#5C4D46] whitespace-nowrap">{p.section}</td>
                      <td className="py-3.5 px-4 text-right tabular-nums whitespace-nowrap">
                        <span className="font-semibold text-[#1A1614]">{formatNumber(p.quantity)}</span>{' '}
                        <span className="text-xs text-[#63534B]">{p.unit}</span>
                      </td>
                      {isOwner && (
                        <td className="py-3.5 px-4 text-right tabular-nums text-[#5C4D46] whitespace-nowrap">
                          {cost !== undefined ? formatNaira(cost) : '—'}
                        </td>
                      )}
                      <td className="py-3.5 px-4 text-right tabular-nums font-semibold text-[#1A1614] whitespace-nowrap">
                        {formatNaira(p.sellPrice)}
                      </td>
                      {isOwner && (
                        <td className="py-3.5 px-4 text-right tabular-nums text-[#5C4D46] whitespace-nowrap">
                          {cost !== undefined && p.sellPrice > 0
                            ? formatPct(calcMarginPct(p.sellPrice, cost))
                            : '—'}
                        </td>
                      )}
                      <td className="py-3.5 px-4 whitespace-nowrap text-xs text-[#5C4D46] tabular-nums">
                        {p.earliestExpiry ? formatDateLong(p.earliestExpiry) : '—'}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {expInfo?.bucket === 'expired' ? (
                          <StatusLabel tone="red" label="Expired" />
                        ) : isOut ? (
                          <StatusLabel tone="red" label="Out of stock" />
                        ) : isLow ? (
                          <StatusLabel tone="amber" label="Low stock" />
                        ) : expInfo && (expInfo.bucket === 'd1' || expInfo.bucket === 'd15' || expInfo.bucket === 'd30') ? (
                          <StatusLabel tone="amber" label={`Expiring (${expInfo.daysLeft}d)`} />
                        ) : (
                          <StatusLabel tone="green" label="In stock" />
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void openBatches(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#5C4D46] hover:bg-[#FFF4EC] hover:text-[#1A1614] transition-colors"
                          >
                            <Layers className="w-3.5 h-3.5" />
                            Batches
                          </button>
                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => openEditProduct(p)}
                              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[#1A1614] bg-[#FFF4EC] hover:bg-[#F4A27A] transition-colors"
                            >
                              Edit
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination bar */}
          <div className="px-5 py-3.5 border-t border-[#EFE0D6] flex items-center justify-between gap-3 bg-[#FFFDFB]">
            <p className="text-xs text-[#63534B] tabular-nums">
              Page {pageIndex + 1} · {products.length} item(s) shown
            </p>
            <div className="flex items-center gap-2">
              <SecondaryButton
                type="button"
                className="px-3 py-1.5 text-xs"
                disabled={pageIndex === 0}
                onClick={() => {
                  const prevIdx = Math.max(0, pageIndex - 1);
                  setPageIndex(prevIdx);
                  void loadPage(prevIdx, cursorStack[prevIdx] ?? null);
                }}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Previous
              </SecondaryButton>
              <SecondaryButton
                type="button"
                className="px-3 py-1.5 text-xs"
                disabled={!hasMore}
                onClick={() => {
                  const nextIdx = pageIndex + 1;
                  setPageIndex(nextIdx);
                  void loadPage(nextIdx, cursorStack[nextIdx] ?? null);
                }}
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </SecondaryButton>
            </div>
          </div>
        </div>
      )}

      {/* Batch Detail Modal */}
      <Modal
        open={Boolean(batchModalProduct)}
        title={batchModalProduct ? `${batchModalProduct.name} — Batches` : 'Batches'}
        subtitle={
          batchModalProduct
            ? `Current stock: ${batchModalProduct.quantity} ${batchModalProduct.unit} · Sell earliest-expiring batch first`
            : undefined
        }
        onClose={() => setBatchModalProduct(null)}
        maxWidth="max-w-2xl"
      >
        {loadingBatches ? (
          <p className="text-sm text-[#63534B]">Loading batches…</p>
        ) : productBatches.length === 0 ? (
          <p className="text-sm text-[#63534B]">No batch rows recorded for this product yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs text-[#63534B] border-b border-[#EFE0D6]">
                  <th className="py-2 pr-3 font-semibold">Batch No</th>
                  <th className="py-2 pr-3 font-semibold">Expiry</th>
                  <th className="py-2 pr-3 font-semibold text-right">Qty</th>
                  {isOwner && <th className="py-2 pr-3 font-semibold text-right">Unit cost</th>}
                  {isOwner && <th className="py-2 pr-3 font-semibold text-right">Batch value</th>}
                  <th className="py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4E8DF]">
                {productBatches.map((b) => {
                  const info = classifyExpiryBucket(b.expiry);
                  const cost = batchCostsMap.get(b.batchId)?.costPrice;
                  return (
                    <tr key={b.batchId}>
                      <td className="py-2.5 pr-3 font-medium text-[#1A1614]">{b.batchNo}</td>
                      <td className="py-2.5 pr-3 text-[#5C4D46] tabular-nums">
                        {b.expiry ? formatDateLong(b.expiry) : 'No expiry'}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">{b.quantity}</td>
                      {isOwner && (
                        <td className="py-2.5 pr-3 text-right tabular-nums text-[#5C4D46]">
                          {cost !== undefined ? formatNaira(cost) : '—'}
                        </td>
                      )}
                      {isOwner && (
                        <td className="py-2.5 pr-3 text-right tabular-nums font-semibold text-[#1A1614]">
                          {cost !== undefined ? formatNaira(cost * b.quantity) : '—'}
                        </td>
                      )}
                      <td className="py-2.5">
                        {info.bucket === 'expired' ? (
                          <StatusLabel tone="red" label="Expired" />
                        ) : info.bucket === 'd1' || info.bucket === 'd15' || info.bucket === 'd30' ? (
                          <StatusLabel tone="amber" label={info.bucketLabel} />
                        ) : (
                          <StatusLabel tone="green" label={b.quantity > 0 ? 'Available' : 'Empty'} />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {/* Owner Add/Edit Product Modal */}
      {isOwner && (
        <Modal
          open={productModalOpen}
          title={formState.rawProductId ? 'Edit product' : 'Add new product'}
          subtitle="Cost price is stored separately and hidden from staff accounts."
          onClose={() => setProductModalOpen(false)}
          maxWidth="max-w-2xl"
        >
          <form onSubmit={handleSaveProduct} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass}>Product ID (optional)</label>
                <input
                  className={inputClass}
                  placeholder="Auto-generated if blank"
                  value={formState.rawProductId}
                  onChange={(e) => setFormState({ ...formState, rawProductId: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Section</label>
                <select
                  className={inputClass}
                  value={formState.section}
                  onChange={(e) => setFormState({ ...formState, section: e.target.value })}
                >
                  {sections.map((s) => (
                    <option key={s.sectionId} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className={labelClass}>Product name *</label>
                <input
                  className={inputClass}
                  required
                  value={formState.name}
                  onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Unit (pack, bottle, sachet, pcs)</label>
                <input
                  className={inputClass}
                  value={formState.unit}
                  onChange={(e) => setFormState({ ...formState, unit: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Supplier</label>
                <input
                  className={inputClass}
                  value={formState.supplier}
                  onChange={(e) => setFormState({ ...formState, supplier: e.target.value })}
                />
              </div>

              {isDrugForm && (
                <>
                  <div>
                    <label className={labelClass}>Strength (e.g., 500mg)</label>
                    <input
                      className={inputClass}
                      value={formState.strength}
                      onChange={(e) => setFormState({ ...formState, strength: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Form (tablet, syrup, cream)</label>
                    <input
                      className={inputClass}
                      value={formState.form}
                      onChange={(e) => setFormState({ ...formState, form: e.target.value })}
                    />
                  </div>
                  <div className="sm:col-span-2 flex items-center gap-2.5 pt-1">
                    <input
                      id="rx-toggle"
                      type="checkbox"
                      checked={formState.prescription}
                      onChange={(e) => setFormState({ ...formState, prescription: e.target.checked })}
                      className="w-4 h-4 accent-[#C4663A]"
                    />
                    <label htmlFor="rx-toggle" className="text-sm font-medium text-[#1A1614]">
                      Prescription required (Rx)
                    </label>
                  </div>
                </>
              )}

              {isClothForm && (
                <>
                  <div>
                    <label className={labelClass}>Size</label>
                    <input
                      className={inputClass}
                      value={formState.size}
                      onChange={(e) => setFormState({ ...formState, size: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Colour</label>
                    <input
                      className={inputClass}
                      value={formState.colour}
                      onChange={(e) => setFormState({ ...formState, colour: e.target.value })}
                    />
                  </div>
                </>
              )}

              <div>
                <label className={labelClass}>Cost price (₦) — Owner only</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  className={`${inputClass} tabular-nums`}
                  value={formState.costPrice}
                  onChange={(e) => setFormState({ ...formState, costPrice: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className={labelClass}>Selling price (₦)</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  className={`${inputClass} tabular-nums`}
                  value={formState.sellPrice}
                  onChange={(e) => setFormState({ ...formState, sellPrice: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className={labelClass}>Current quantity</label>
                <input
                  type="number"
                  min={0}
                  className={`${inputClass} tabular-nums`}
                  value={formState.quantity}
                  onChange={(e) => setFormState({ ...formState, quantity: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className={labelClass}>Minimum stock alert</label>
                <input
                  type="number"
                  min={0}
                  className={`${inputClass} tabular-nums`}
                  value={formState.minStock}
                  onChange={(e) => setFormState({ ...formState, minStock: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Batch number</label>
                <input
                  className={inputClass}
                  placeholder="Optional"
                  value={formState.batchNo}
                  onChange={(e) => setFormState({ ...formState, batchNo: e.target.value })}
                />
              </div>
              <div>
                <label className={labelClass}>Expiry date (optional)</label>
                <input
                  type="date"
                  className={inputClass}
                  value={formState.expiry}
                  onChange={(e) => setFormState({ ...formState, expiry: e.target.value })}
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <SecondaryButton type="button" onClick={() => setProductModalOpen(false)}>
                Cancel
              </SecondaryButton>
              <PrimaryButton type="submit" disabled={savingProduct}>
                {savingProduct ? 'Saving…' : 'Save product'}
              </PrimaryButton>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
