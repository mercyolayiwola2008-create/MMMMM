import { useEffect, useMemo, useState } from 'react';
import { Clock } from 'lucide-react';
import { buildExpiryAlerts } from '../lib/analytics';
import { getProductCostsMap, listAllActiveBatches, listAllProductsLite } from '../lib/db';
import { friendlyErrorMessage } from '../lib/firebase';
import { formatDateLong, formatNaira, formatNumber } from '../lib/format';
import type {
  BatchRecord,
  ExpiryAlertItem,
  ProductCostRecord,
  ProductRecord,
  RoleRecord,
} from '../lib/types';
import {
  EmptyState,
  StatusLabel,
  TableSkeleton,
  type ToastMessage,
} from '../components/ui';

type BucketFilter = 'all' | 'expired' | 'd1' | 'd15' | 'd30' | 'd60' | 'd90';

const BUCKETS: Array<{ id: BucketFilter; label: string }> = [
  { id: 'all', label: 'All (≤90d)' },
  { id: 'expired', label: 'Expired' },
  { id: 'd1', label: '1 day' },
  { id: 'd15', label: '15 days' },
  { id: 'd30', label: '30 days' },
  { id: 'd60', label: '60 days' },
  { id: 'd90', label: '90 days' },
];

export function ExpiryPage({
  userRole,
  onToast,
  refreshKey,
}: {
  userRole: RoleRecord;
  onToast: (msg: Omit<ToastMessage, 'id'>) => void;
  refreshKey: number;
}) {
  const isOwner = userRole.role === 'owner';
  const [bucket, setBucket] = useState<BucketFilter>('all');
  const [batches, setBatches] = useState<BatchRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [costsMap, setCostsMap] = useState<Map<string, ProductCostRecord>>(new Map());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [b, p] = await Promise.all([listAllActiveBatches(2000), listAllProductsLite(2000)]);
        if (!active) return;
        setBatches(b);
        setProducts(p);
        if (isOwner) {
          const cMap = await getProductCostsMap();
          if (active) setCostsMap(cMap);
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

  const prodMap = useMemo(() => new Map(products.map((p) => [p.productId, p])), [products]);
  const allAlerts = useMemo(
    () => buildExpiryAlerts(batches, prodMap).filter((a) => a.bucket !== 'ok' && a.bucket !== 'none'),
    [batches, prodMap],
  );

  const countFor = (b: BucketFilter) =>
    b === 'all' ? allAlerts.length : allAlerts.filter((a) => a.bucket === b).length;

  const filtered: ExpiryAlertItem[] =
    bucket === 'all' ? allAlerts : allAlerts.filter((a) => a.bucket === bucket);

  const filteredUnitsAtRisk = useMemo(
    () => filtered.reduce((sum, item) => sum + item.batch.quantity, 0),
    [filtered],
  );

  const filteredValueAtRisk = useMemo(() => {
    if (!isOwner) return 0;
    return filtered.reduce((sum, item) => {
      const unitCost = costsMap.get(item.batch.productId)?.costPrice ?? 0;
      return sum + item.batch.quantity * unitCost;
    }, 0);
  }, [filtered, costsMap, isOwner]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-[#1A1614] tracking-tight">Expiry & Sell-First</h1>
        <p className="text-sm text-[#63534B] mt-1">
          Prioritize earliest-expiring stock. Expired batches are automatically blocked from checkout.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {BUCKETS.map((b) => {
          const active = bucket === b.id;
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => setBucket(b.id)}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                active
                  ? 'bg-[#F4A27A] text-[#1A1614]'
                  : 'bg-white text-[#5C4D46] hover:bg-[#FFF4EC]'
              }`}
            >
              {b.label} ({countFor(b.id)})
            </button>
          );
        })}
      </div>

      {isOwner && !loading && filtered.length > 0 && (
        <div className="soft-card p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-[#63534B]">
              At-risk cost value ({BUCKETS.find((b) => b.id === bucket)?.label})
            </p>
            <p className="text-2xl font-bold text-[#1A1614] tabular-nums mt-0.5">
              {formatNaira(filteredValueAtRisk)}
            </p>
          </div>
          <p className="text-xs text-[#63534B] tabular-nums">
            {formatNumber(filteredUnitsAtRisk)} unit(s) across {formatNumber(filtered.length)} batch(es)
          </p>
        </div>
      )}

      {loading ? (
        <TableSkeleton rows={6} cols={isOwner ? 6 : 5} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Clock className="w-6 h-6" />}
          title="No expiry alerts in this window"
          description="Active batches with expiry dates within 90 days will appear here sorted earliest-first."
        />
      ) : (
        <div className="soft-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#FFF8F3] border-b border-[#EFE0D6] text-xs text-[#5C4D46]">
                <tr>
                  <th className="py-3.5 px-5 font-semibold">Product</th>
                  <th className="py-3.5 px-4 font-semibold">Batch No</th>
                  <th className="py-3.5 px-4 font-semibold">Expiry date</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Qty left</th>
                  {isOwner && (
                    <th className="py-3.5 px-4 font-semibold text-right">Value at risk</th>
                  )}
                  <th className="py-3.5 px-5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4E8DF]">
                {filtered.map((item) => {
                  const unitCost = isOwner ? costsMap.get(item.batch.productId)?.costPrice : undefined;
                  return (
                    <tr key={item.batch.batchId} className="hover:bg-[#FFFBF8]">
                      <td className="py-3.5 px-5">
                        <p className="font-semibold text-[#1A1614]">{item.batch.productName}</p>
                        <p className="text-xs text-[#63534B]">{item.batch.section}</p>
                      </td>
                      <td className="py-3.5 px-4 text-[#5C4D46]">{item.batch.batchNo}</td>
                      <td className="py-3.5 px-4 text-[#1A1614] tabular-nums whitespace-nowrap">
                        {formatDateLong(item.batch.expiry)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-semibold tabular-nums">
                        {item.batch.quantity}
                      </td>
                      {isOwner && (
                        <td className="py-3.5 px-4 text-right font-semibold tabular-nums text-[#1A1614] whitespace-nowrap">
                          {unitCost !== undefined ? formatNaira(unitCost * item.batch.quantity) : '—'}
                        </td>
                      )}
                      <td className="py-3.5 px-5 whitespace-nowrap">
                        {item.bucket === 'expired' ? (
                          <StatusLabel tone="red" label={`Expired (${Math.abs(item.daysLeft)}d ago)`} />
                        ) : item.daysLeft <= 15 ? (
                          <StatusLabel tone="red" label={`${item.daysLeft} day(s) left`} />
                        ) : item.daysLeft <= 30 ? (
                          <StatusLabel tone="amber" label={`${item.daysLeft} days left`} />
                        ) : (
                          <StatusLabel tone="neutral" label={`${item.daysLeft} days left`} />
                        )}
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
