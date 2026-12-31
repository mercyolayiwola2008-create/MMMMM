import React, { useEffect, useMemo, useState } from 'react';
import { Check, Plus, RefreshCw, Tag, X } from 'lucide-react';
import {
  buildCompetitorComparisons,
  calcMarginPct,
  calcMinAllowedPrice,
  calcSuggestedPrice,
} from '../lib/analytics';
import {
  addCompetitorPrice,
  createPriceApprovalIfNeeded,
  getProductCostsMap,
  getStoreSettings,
  listAllProductsLite,
  listCompetitorPrices,
  listCostHistory,
  listPriceApprovals,
  resolvePriceApproval,
} from '../lib/db';
import { friendlyErrorMessage } from '../lib/firebase';
import { DEFAULT_SETTINGS, formatDateLong, formatNaira, formatPct, todayISO } from '../lib/format';
import type {
  CompetitorPriceRecord,
  CostHistoryRecord,
  PriceApprovalRecord,
  ProductCostRecord,
  ProductRecord,
  RoleRecord,
  StoreSettingsRecord,
} from '../lib/types';
import {
  EmptyState,
  inputClass,
  labelClass,
  PrimaryButton,
  SecondaryButton,
  StatusLabel,
  TableSkeleton,
  type ToastMessage,
} from '../components/ui';

export function PricingPage({
  userRole,
  onToast,
  onDataChanged,
  refreshKey,
}: {
  userRole: RoleRecord;
  onToast: (msg: Omit<ToastMessage, 'id'>) => void;
  onDataChanged: () => void;
  refreshKey: number;
}) {
  const [tab, setTab] = useState<'approvals' | 'competitors' | 'history'>('approvals');
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [costsMap, setCostsMap] = useState<Map<string, ProductCostRecord>>(new Map());
  const [approvals, setApprovals] = useState<PriceApprovalRecord[]>([]);
  const [competitors, setCompetitors] = useState<CompetitorPriceRecord[]>([]);
  const [costHistory, setCostHistory] = useState<CostHistoryRecord[]>([]);
  const [settings, setSettings] = useState<StoreSettingsRecord>({
    ...DEFAULT_SETTINGS,
    updatedAt: '',
  });

  // Add competitor price form
  const [compProductId, setCompProductId] = useState('');
  const [compStore, setCompStore] = useState('');
  const [compPrice, setCompPrice] = useState('');
  const [compDate, setCompDate] = useState(todayISO());
  const [savingComp, setSavingComp] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [prods, cMap, appr, comp, hist, st] = await Promise.all([
        listAllProductsLite(2000),
        getProductCostsMap(),
        listPriceApprovals(),
        listCompetitorPrices(),
        listCostHistory(),
        getStoreSettings(),
      ]);
      prods.sort((a, b) => a.name.localeCompare(b.name));
      setProducts(prods);
      setCostsMap(cMap);
      setApprovals(appr);
      setCompetitors(comp);
      setCostHistory(hist);
      setSettings(st);
      if (!compProductId && prods.length > 0) setCompProductId(prods[0].productId);
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [refreshKey]);

  const prodMap = useMemo(() => new Map(products.map((p) => [p.productId, p])), [products]);
  const pendingApprovals = approvals.filter((a) => a.status === 'pending');
  const resolvedApprovals = approvals.filter((a) => a.status !== 'pending');

  const comparisons = useMemo(
    () => buildCompetitorComparisons(products, costsMap, competitors, settings),
    [products, costsMap, competitors, settings],
  );

  const handleScanLowMargins = async () => {
    let queued = 0;
    try {
      for (const p of products) {
        const cost = costsMap.get(p.productId)?.costPrice ?? 0;
        if (cost <= 0 || p.sellPrice <= 0) continue;
        const margin = calcMarginPct(p.sellPrice, cost);
        if (margin < settings.targetMarginPct) {
          const suggested = calcSuggestedPrice(cost, settings.targetMarginPct);
          await createPriceApprovalIfNeeded({
            product: p,
            newCost: cost,
            settings,
            type: 'margin',
            suggestedOverride: suggested,
            reason: `Current margin is ${margin.toFixed(1)}%, below target ${settings.targetMarginPct}%. Cost: ₦${cost.toLocaleString()}.`,
          });
          queued += 1;
        }
      }
      onToast({
        tone: 'success',
        text: queued > 0 ? `Found ${queued} item(s) below target margin and queued for approval.` : 'All stocked products meet your target margin.',
      });
      await loadAll();
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    }
  };

  const handleApproval = async (approval: PriceApprovalRecord, action: 'approved' | 'dismissed') => {
    try {
      await resolvePriceApproval(approval, action, userRole.uid);
      onToast({
        tone: 'success',
        text:
          action === 'approved'
            ? `Approved new price ${formatNaira(approval.suggestedPrice)} for ${approval.productName}.`
            : `Dismissed suggestion for ${approval.productName}.`,
      });
      await loadAll();
      onDataChanged();
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    }
  };

  const handleAddCompetitor = async (e: React.FormEvent) => {
    e.preventDefault();
    const product = products.find((p) => p.productId === compProductId);
    if (!product || !compStore.trim() || Number(compPrice) <= 0) {
      onToast({ tone: 'error', text: 'Select a product, store name, and valid price.' });
      return;
    }
    setSavingComp(true);
    try {
      await addCompetitorPrice({
        product,
        store: compStore,
        price: Number(compPrice),
        dateChecked: compDate,
      });
      setCompStore('');
      setCompPrice('');
      onToast({ tone: 'success', text: `Saved price check for ${product.name}.` });
      await loadAll();
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setSavingComp(false);
    }
  };

  const handleQueueCompetitorPrice = async (
    product: ProductRecord,
    costPrice: number,
    targetPrice: number,
    store: string,
    competitorPrice: number,
  ) => {
    const minAllowed = calcMinAllowedPrice(costPrice, settings.minMarginPct);
    const belowFloor = targetPrice < minAllowed;
    try {
      await createPriceApprovalIfNeeded({
        product,
        newCost: costPrice,
        settings,
        type: 'competitor',
        suggestedOverride: targetPrice,
        competitorStore: store,
        competitorPrice,
        reason: belowFloor
          ? `Matching ${store} (${formatNaira(competitorPrice)}) is BELOW minimum margin floor (${formatNaira(minAllowed)}). Explicit owner approval required.`
          : `Price match review against ${store} (${formatNaira(competitorPrice)}). Keeps minimum ${settings.minMarginPct}% margin.`,
      });
      setTab('approvals');
      onToast({ tone: 'info', text: 'Price review added to your approval queue.' });
      await loadAll();
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1A1614] tracking-tight">Pricing Intelligence</h1>
          <p className="text-sm text-[#63534B] mt-1">
            Target margin {settings.targetMarginPct}% · Minimum floor {settings.minMarginPct}% · Prices never change automatically.
          </p>
        </div>
        <SecondaryButton type="button" onClick={() => void handleScanLowMargins()}>
          <RefreshCw className="w-4 h-4" />
          Check margins now
        </SecondaryButton>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTab('approvals')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
            tab === 'approvals' ? 'bg-[#F4A27A] text-[#1A1614]' : 'bg-white text-[#5C4D46] hover:bg-[#FFF4EC]'
          }`}
        >
          Approvals ({pendingApprovals.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('competitors')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
            tab === 'competitors' ? 'bg-[#F4A27A] text-[#1A1614]' : 'bg-white text-[#5C4D46] hover:bg-[#FFF4EC]'
          }`}
        >
          Competitor prices ({comparisons.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('history')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
            tab === 'history' ? 'bg-[#F4A27A] text-[#1A1614]' : 'bg-white text-[#5C4D46] hover:bg-[#FFF4EC]'
          }`}
        >
          Cost history ({costHistory.length})
        </button>
      </div>

      {loading ? (
        <TableSkeleton rows={5} cols={5} />
      ) : tab === 'approvals' ? (
        <div className="space-y-5">
          {pendingApprovals.length === 0 ? (
            <EmptyState
              icon={<Tag className="w-6 h-6" />}
              title="No pending price approvals"
              description="When rising supplier costs push margin below your target, or you queue a competitor price match, it appears here for manual approval."
              actionLabel="Check margins now"
              onAction={() => void handleScanLowMargins()}
            />
          ) : (
            <div className="space-y-3">
              {pendingApprovals.map((a) => {
                const belowMin = a.suggestedPrice < a.minAllowedPrice;
                return (
                  <div
                    key={a.approvalId}
                    className="soft-card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-[#1A1614]">{a.productName}</h3>
                        <StatusLabel
                          tone={belowMin ? 'red' : 'amber'}
                          label={
                            belowMin
                              ? 'Below min margin'
                              : a.type === 'competitor'
                                ? 'Competitor review'
                                : 'Margin alert'
                          }
                        />
                      </div>
                      <p className="text-xs text-[#63534B] leading-relaxed">{a.reason}</p>
                      <p className="text-xs text-[#5C4D46] tabular-nums">
                        Cost: <strong>{formatNaira(a.costPrice)}</strong> · Current:{' '}
                        <strong>{formatNaira(a.currentPrice)}</strong> · Min allowed:{' '}
                        <strong>{formatNaira(a.minAllowedPrice)}</strong> · Suggested:{' '}
                        <strong className="text-[#1A1614]">{formatNaira(a.suggestedPrice)}</strong>
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <SecondaryButton type="button" onClick={() => void handleApproval(a, 'dismissed')}>
                        <X className="w-4 h-4" />
                        Dismiss
                      </SecondaryButton>
                      <PrimaryButton type="button" onClick={() => void handleApproval(a, 'approved')}>
                        <Check className="w-4 h-4" />
                        Approve {formatNaira(a.suggestedPrice)}
                      </PrimaryButton>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {resolvedApprovals.length > 0 && (
            <div className="soft-card p-5">
              <h3 className="text-sm font-bold text-[#1A1614] mb-3">Recently resolved</h3>
              <div className="divide-y divide-[#F4E8DF]">
                {resolvedApprovals.slice(0, 10).map((a) => (
                  <div key={a.approvalId} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <span className="font-medium text-[#1A1614] truncate">{a.productName}</span>
                    <span className="text-[#63534B] tabular-nums whitespace-nowrap">
                      {formatNaira(a.currentPrice)} → {formatNaira(a.suggestedPrice)} · {a.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : tab === 'competitors' ? (
        <div className="space-y-6">
          <form onSubmit={handleAddCompetitor} className="soft-card p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_140px_160px_auto] gap-3 items-end">
            <div>
              <label className={labelClass}>Product</label>
              <select className={inputClass} value={compProductId} onChange={(e) => setCompProductId(e.target.value)}>
                {products.map((p) => (
                  <option key={p.productId} value={p.productId}>
                    {p.name} ({formatNaira(p.sellPrice)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>Nearby store</label>
              <input className={inputClass} placeholder="Store name" value={compStore} onChange={(e) => setCompStore(e.target.value)} required />
            </div>
            <div>
              <label className={labelClass}>Their price (₦)</label>
              <input type="number" min={0} step="0.01" className={`${inputClass} tabular-nums`} value={compPrice} onChange={(e) => setCompPrice(e.target.value)} required />
            </div>
            <div>
              <label className={labelClass}>Date checked</label>
              <input type="date" className={inputClass} value={compDate} onChange={(e) => setCompDate(e.target.value)} required />
            </div>
            <PrimaryButton type="submit" disabled={savingComp}>
              <Plus className="w-4 h-4" />
              Save
            </PrimaryButton>
          </form>

          {comparisons.length === 0 ? (
            <EmptyState
              icon={<Tag className="w-6 h-6" />}
              title="No competitor prices recorded"
              description="Log a nearby pharmacy price above or import competitor_prices.csv to compare against your minimum margin floor."
            />
          ) : (
            <div className="soft-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#FFF8F3] border-b border-[#EFE0D6] text-xs text-[#5C4D46]">
                    <tr>
                      <th className="py-3.5 px-5 font-semibold">Product</th>
                      <th className="py-3.5 px-4 font-semibold text-right">Our price</th>
                      <th className="py-3.5 px-4 font-semibold text-right">Min safe price</th>
                      <th className="py-3.5 px-4 font-semibold text-right">Lowest nearby</th>
                      <th className="py-3.5 px-4 font-semibold">Status</th>
                      <th className="py-3.5 px-5 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F4E8DF]">
                    {comparisons.map((row) => (
                      <tr key={row.product.productId} className="hover:bg-[#FFFBF8]">
                        <td className="py-3.5 px-5">
                          <p className="font-semibold text-[#1A1614]">{row.product.name}</p>
                          <p className="text-xs text-[#63534B]">
                            Margin: {formatPct(row.ourMarginPct)} · Store: {row.lowestCompetitor.store}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-right font-semibold tabular-nums">
                          {formatNaira(row.product.sellPrice)}
                        </td>
                        <td className="py-3.5 px-4 text-right text-[#5C4D46] tabular-nums">
                          {formatNaira(row.minAllowedPrice)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-semibold tabular-nums">
                          {formatNaira(row.lowestCompetitor.price)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {row.priceDiff <= 0 ? (
                            <StatusLabel tone="green" label="Competitive" />
                          ) : row.requiresOwnerOverride ? (
                            <StatusLabel tone="red" label="Below min margin" />
                          ) : (
                            <StatusLabel tone="amber" label={`+${formatNaira(row.priceDiff)} higher`} />
                          )}
                        </td>
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          {row.priceDiff > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleQueueCompetitorPrice(
                                  row.product,
                                  row.costPrice,
                                  row.lowestCompetitor.price,
                                  row.lowestCompetitor.store,
                                  row.lowestCompetitor.price,
                                )
                              }
                              className="text-xs font-semibold text-[#C4663A] hover:underline"
                            >
                              {row.requiresOwnerOverride ? 'Request override' : 'Queue match'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : costHistory.length === 0 ? (
        <EmptyState
          icon={<Tag className="w-6 h-6" />}
          title="No cost history yet"
          description="Record deliveries with unit costs or import cost_history.csv to track supplier price increases."
        />
      ) : (
        <div className="soft-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#FFF8F3] border-b border-[#EFE0D6] text-xs text-[#5C4D46]">
                <tr>
                  <th className="py-3.5 px-5 font-semibold">Date</th>
                  <th className="py-3.5 px-4 font-semibold">Product</th>
                  <th className="py-3.5 px-4 font-semibold">Supplier</th>
                  <th className="py-3.5 px-5 font-semibold text-right">Unit cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4E8DF]">
                {costHistory.map((h) => (
                  <tr key={h.historyId}>
                    <td className="py-3 px-5 tabular-nums text-[#5C4D46] whitespace-nowrap">
                      {formatDateLong(h.date)}
                    </td>
                    <td className="py-3 px-4 font-semibold text-[#1A1614]">
                      {prodMap.get(h.productId)?.name || h.productId}
                    </td>
                    <td className="py-3 px-4 text-[#63534B]">{h.supplier || '—'}</td>
                    <td className="py-3 px-5 text-right font-semibold tabular-nums">
                      {formatNaira(h.unitCost)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
