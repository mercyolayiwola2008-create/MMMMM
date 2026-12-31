import { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { buildReorderSuggestions } from '../lib/analytics';
import {
  getProductCostsMap,
  getStoreSettings,
  listAllProductsLite,
  listSuppliers,
} from '../lib/db';
import { friendlyErrorMessage } from '../lib/firebase';
import { DEFAULT_SETTINGS, formatDateLong, formatNaira, formatNumber } from '../lib/format';
import type { ProductCostRecord, ProductRecord, RoleRecord, SupplierRecord } from '../lib/types';
import {
  EmptyState,
  StatusLabel,
  TableSkeleton,
  type ToastMessage,
} from '../components/ui';

export function ReorderPage({
  userRole,
  onToast,
  refreshKey,
}: {
  userRole: RoleRecord;
  onToast: (msg: Omit<ToastMessage, 'id'>) => void;
  refreshKey: number;
}) {
  const isOwner = userRole.role === 'owner';
  const [filter, setFilter] = useState<'all' | 'reorder' | 'slow'>('all');
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [costsMap, setCostsMap] = useState<Map<string, ProductCostRecord>>(new Map());
  const [slowDays, setSlowDays] = useState(DEFAULT_SETTINGS.slowMoverDays);
  const [slowMax, setSlowMax] = useState(DEFAULT_SETTINGS.slowMoverMaxSold);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [p, s] = await Promise.all([listAllProductsLite(2000), listSuppliers()]);
        if (!active) return;
        setProducts(p);
        setSuppliers(s);
        if (isOwner) {
          const [st, cMap] = await Promise.all([getStoreSettings(), getProductCostsMap()]);
          if (active) {
            setSlowDays(st.slowMoverDays);
            setSlowMax(st.slowMoverMaxSold);
            setCostsMap(cMap);
          }
        }
      } catch (err) {
        onToast({ tone: 'error', text: friendlyErrorMessage(err) });
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [isOwner, refreshKey]);

  const suggestions = useMemo(
    () => buildReorderSuggestions(products, suppliers, slowDays, slowMax),
    [products, suppliers, slowDays, slowMax],
  );

  const visible = suggestions.filter((s) =>
    filter === 'all' ? true : filter === 'slow' ? s.isSlowMover : !s.isSlowMover,
  );

  const estBudget = useMemo(() => {
    if (!isOwner) return 0;
    return visible.reduce((sum, r) => {
      if (r.isSlowMover) return sum;
      const unitCost = costsMap.get(r.product.productId)?.costPrice ?? 0;
      return sum + r.suggestedQty * unitCost;
    }, 0);
  }, [visible, costsMap, isOwner]);

  const reorderItemCount = visible.filter((r) => !r.isSlowMover).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-[#1A1614] tracking-tight">Reorder Planner</h1>
        <p className="text-sm text-[#63534B] mt-1">
          Uses average daily sales and supplier delivery days to predict run-out dates and prevent over-ordering slow movers.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
            filter === 'all' ? 'bg-[#F4A27A] text-[#1A1614]' : 'bg-white text-[#5C4D46] hover:bg-[#FFF4EC]'
          }`}
        >
          All flagged ({suggestions.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('reorder')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
            filter === 'reorder' ? 'bg-[#F4A27A] text-[#1A1614]' : 'bg-white text-[#5C4D46] hover:bg-[#FFF4EC]'
          }`}
        >
          Reorder now ({suggestions.filter((s) => !s.isSlowMover).length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('slow')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
            filter === 'slow' ? 'bg-[#F4A27A] text-[#1A1614]' : 'bg-white text-[#5C4D46] hover:bg-[#FFF4EC]'
          }`}
        >
          Slow movers — hold off ({suggestions.filter((s) => s.isSlowMover).length})
        </button>
      </div>

      {isOwner && !loading && reorderItemCount > 0 && (
        <div className="soft-card p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-[#63534B]">Estimated reorder budget</p>
            <p className="text-2xl font-bold text-[#1A1614] tabular-nums mt-0.5">
              {formatNaira(estBudget)}
            </p>
          </div>
          <p className="text-xs text-[#63534B] tabular-nums">
            {formatNumber(reorderItemCount)} product(s) recommended (excludes slow movers)
          </p>
        </div>
      )}

      {loading ? (
        <TableSkeleton rows={6} cols={isOwner ? 8 : 7} />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<RefreshCw className="w-6 h-6" />}
          title="No reorder alerts right now"
          description="As sales history and supplier lead times are recorded, run-out predictions and reorder suggestions appear here."
        />
      ) : (
        <div className="soft-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#FFF8F3] border-b border-[#EFE0D6] text-xs text-[#5C4D46]">
                <tr>
                  <th className="py-3.5 px-5 font-semibold">Product</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Stock</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Lead time</th>
                  <th className="py-3.5 px-4 font-semibold">Predicted run-out</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Suggested qty</th>
                  {isOwner && (
                    <th className="py-3.5 px-4 font-semibold text-right">Est. order cost</th>
                  )}
                  <th className="py-3.5 px-4 font-semibold">Status</th>
                  <th className="py-3.5 px-5 font-semibold">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4E8DF]">
                {visible.map((r) => {
                  const unitCost = isOwner ? costsMap.get(r.product.productId)?.costPrice : undefined;
                  return (
                    <tr key={r.product.productId} className="hover:bg-[#FFFBF8]">
                      <td className="py-3.5 px-5 min-w-[180px]">
                        <p className="font-semibold text-[#1A1614]">{r.product.name}</p>
                        <p className="text-xs text-[#63534B]">{r.supplierName}</p>
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums whitespace-nowrap font-semibold">
                        {r.product.quantity}
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums text-[#5C4D46] whitespace-nowrap">
                        {r.deliveryDays}d
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[#1A1614] tabular-nums whitespace-nowrap">
                        {r.predictedRunOutDate ? formatDateLong(r.predictedRunOutDate) : 'No sales velocity'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-bold tabular-nums whitespace-nowrap">
                        {r.isSlowMover ? 'Hold (0)' : `${r.suggestedQty} ${r.product.unit}`}
                      </td>
                      {isOwner && (
                        <td className="py-3.5 px-4 text-right tabular-nums font-semibold text-[#1A1614] whitespace-nowrap">
                          {r.isSlowMover
                            ? '—'
                            : unitCost !== undefined
                              ? formatNaira(r.suggestedQty * unitCost)
                              : '—'}
                        </td>
                      )}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {r.urgency === 'critical' ? (
                          <StatusLabel tone="red" label="Order urgently" />
                        ) : r.urgency === 'soon' ? (
                          <StatusLabel tone="amber" label="Reorder soon" />
                        ) : r.urgency === 'slow_mover' ? (
                          <StatusLabel tone="amber" label="Do not reorder" />
                        ) : (
                          <StatusLabel tone="neutral" label="Watch" />
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-xs text-[#5C4D46] min-w-[240px] leading-relaxed">
                        {r.reason}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
