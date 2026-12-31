import React, { useEffect, useState } from 'react';
import { Truck } from 'lucide-react';
import {
  listAllProductsLite,
  listStockMovementCosts,
  listStockMovements,
  listSuppliers,
  recordStockMovement,
} from '../lib/db';
import { friendlyErrorMessage } from '../lib/firebase';
import { formatDateLong, formatNaira } from '../lib/format';
import type {
  MovementType,
  ProductRecord,
  RoleRecord,
  StockMovementCostRecord,
  StockMovementRecord,
  SupplierRecord,
} from '../lib/types';
import {
  inputClass,
  labelClass,
  PrimaryButton,
  StatusLabel,
  type ToastMessage,
} from '../components/ui';

export function PurchasesPage({
  userRole,
  onToast,
  onDataChanged,
}: {
  userRole: RoleRecord;
  onToast: (msg: Omit<ToastMessage, 'id'>) => void;
  onDataChanged: () => void;
}) {
  const isOwner = userRole.role === 'owner';
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [movements, setMovements] = useState<StockMovementRecord[]>([]);
  const [movementCostsMap, setMovementCostsMap] = useState<Map<string, StockMovementCostRecord>>(new Map());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [type, setType] = useState<MovementType>('delivery');
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [batchNo, setBatchNo] = useState('');
  const [expiry, setExpiry] = useState('');
  const [supplier, setSupplier] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [reason, setReason] = useState('');

  const loadAll = async () => {
    setLoading(true);
    try {
      const [prods, sups, movs] = await Promise.all([
        listAllProductsLite(1000),
        listSuppliers(),
        listStockMovements(80),
      ]);
      prods.sort((a, b) => a.name.localeCompare(b.name));
      setProducts(prods);
      setSuppliers(sups);
      setMovements(movs);
      if (isOwner) {
        const costs = await listStockMovementCosts(200);
        setMovementCostsMap(new Map(costs.map((c) => [c.movementId, c])));
      }
      if (!productId && prods.length > 0) setProductId(prods[0].productId);
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const product = products.find((p) => p.productId === productId);
    if (!product) {
      onToast({ tone: 'error', text: 'Select a product first.' });
      return;
    }
    setSaving(true);
    try {
      await recordStockMovement({
        type,
        product,
        quantity: Number(quantity),
        batchNo,
        expiry,
        supplier,
        reason,
        unitCost: isOwner && type === 'delivery' && unitCost !== '' ? Number(unitCost) : undefined,
        recordedByUid: userRole.uid,
        recordedByName: userRole.displayName,
        role: userRole.role,
      });
      setQuantity('1');
      setBatchNo('');
      setExpiry('');
      setUnitCost('');
      setReason('');
      onToast({
        tone: 'success',
        text:
          type === 'delivery'
            ? `Delivery recorded for ${product.name}.`
            : type === 'damaged'
              ? `Damaged write-off logged for ${product.name}.`
              : `Return logged for ${product.name}.`,
      });
      await loadAll();
      onDataChanged();
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  const labelForType = (t: MovementType) =>
    t === 'delivery'
      ? 'Delivery in'
      : t === 'return_in'
        ? 'Customer return'
        : t === 'return_out'
          ? 'Supplier return'
          : 'Damaged / Write-off';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-[#1A1614] tracking-tight">
          Purchases & Stock Movements
        </h1>
        <p className="text-sm text-[#63534B] mt-1">
          Log new supplier deliveries, customer returns, supplier returns, and damaged goods.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="soft-card p-6 sm:p-8 space-y-5">
        <div className="flex flex-wrap gap-2">
          {(['delivery', 'return_in', 'return_out', 'damaged'] as MovementType[]).map((mType) => (
            <button
              key={mType}
              type="button"
              onClick={() => setType(mType)}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                type === mType
                  ? 'bg-[#F4A27A] text-[#1A1614]'
                  : 'bg-[#FFF8F3] text-[#5C4D46] hover:bg-[#FFE5D4]'
              }`}
            >
              {labelForType(mType)}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="sm:col-span-2 lg:col-span-1">
            <label className={labelClass}>Product</label>
            <select
              className={inputClass}
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              required
            >
              {products.length === 0 && <option value="">No products yet</option>}
              {products.map((p) => (
                <option key={p.productId} value={p.productId}>
                  {p.name} ({p.quantity} in stock)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={labelClass}>Quantity</label>
            <input
              type="number"
              min={1}
              className={`${inputClass} tabular-nums`}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              required
            />
          </div>

          {(type === 'delivery' || type === 'return_in') && (
            <>
              <div>
                <label className={labelClass}>Batch number</label>
                <input
                  className={inputClass}
                  placeholder="e.g., B2026-04"
                  value={batchNo}
                  onChange={(e) => setBatchNo(e.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>Expiry date (optional)</label>
                <input
                  type="date"
                  className={inputClass}
                  value={expiry}
                  onChange={(e) => setExpiry(e.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>Supplier</label>
                <input
                  list="suppliers-datalist"
                  className={inputClass}
                  placeholder="Supplier name"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                />
                <datalist id="suppliers-datalist">
                  {suppliers.map((s) => (
                    <option key={s.supplierId} value={s.name} />
                  ))}
                </datalist>
              </div>
            </>
          )}

          {isOwner && type === 'delivery' && (
            <div>
              <label className={labelClass}>New unit cost (₦) — Owner only</label>
              <input
                type="number"
                step="0.01"
                min={0}
                className={`${inputClass} tabular-nums`}
                placeholder="Triggers review if margin drops"
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
              />
            </div>
          )}

          <div className="sm:col-span-2 lg:col-span-3">
            <label className={labelClass}>Note / Reason</label>
            <input
              className={inputClass}
              placeholder="Optional note (invoice ref, damage cause, return reason)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </div>

        <div className="flex justify-end">
          <PrimaryButton type="submit" disabled={saving || products.length === 0}>
            <Truck className="w-4 h-4" />
            {saving ? 'Saving…' : `Record ${labelForType(type).toLowerCase()}`}
          </PrimaryButton>
        </div>
      </form>

      <div className="soft-card overflow-hidden">
        <div className="px-6 py-4 border-b border-[#EFE0D6]">
          <h2 className="text-base font-bold text-[#1A1614]">Recent movements</h2>
        </div>
        {loading ? (
          <p className="p-6 text-sm text-[#63534B]">Loading movements…</p>
        ) : movements.length === 0 ? (
          <p className="p-8 text-sm text-[#63534B] text-center">No deliveries, returns, or write-offs recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#FFF8F3] text-xs text-[#5C4D46]">
                <tr>
                  <th className="py-3 px-5 font-semibold">Date</th>
                  <th className="py-3 px-4 font-semibold">Type</th>
                  <th className="py-3 px-4 font-semibold">Product</th>
                  <th className="py-3 px-4 font-semibold text-right">Qty</th>
                  {isOwner && (
                    <>
                      <th className="py-3 px-4 font-semibold text-right">Unit cost</th>
                      <th className="py-3 px-4 font-semibold text-right">Total / Write-off</th>
                    </>
                  )}
                  <th className="py-3 px-4 font-semibold">Batch / Note</th>
                  <th className="py-3 px-5 font-semibold">Recorded by</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4E8DF]">
                {movements.map((m) => {
                  const costRec = isOwner ? movementCostsMap.get(m.movementId) : undefined;
                  return (
                    <tr key={m.movementId} className="hover:bg-[#FFFBF8]">
                      <td className="py-3 px-5 text-[#5C4D46] tabular-nums whitespace-nowrap">
                        {formatDateLong(m.date)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusLabel
                          tone={
                            m.type === 'delivery'
                              ? 'green'
                              : m.type === 'damaged'
                                ? 'red'
                                : 'amber'
                          }
                          label={labelForType(m.type)}
                        />
                      </td>
                      <td className="py-3 px-4 font-medium text-[#1A1614]">{m.productName}</td>
                      <td className="py-3 px-4 text-right font-semibold tabular-nums">
                        {m.type === 'delivery' || m.type === 'return_in' ? `+${m.quantity}` : `-${m.quantity}`}
                      </td>
                      {isOwner && (
                        <>
                          <td className="py-3 px-4 text-right tabular-nums text-[#5C4D46] whitespace-nowrap">
                            {costRec ? formatNaira(costRec.unitCost) : '—'}
                          </td>
                          <td className="py-3 px-4 text-right tabular-nums whitespace-nowrap">
                            {costRec ? (
                              m.type === 'damaged' ? (
                                <span className="font-semibold text-[#B91C1C]">
                                  {formatNaira(costRec.writeOffAmount || costRec.totalCost)}{' '}
                                  <span className="text-[11px] font-medium">write-off</span>
                                </span>
                              ) : (
                                <span className="font-semibold text-[#1A1614]">
                                  {formatNaira(costRec.totalCost)}
                                </span>
                              )
                            ) : (
                              <span className="text-[#8A766C]">—</span>
                            )}
                          </td>
                        </>
                      )}
                      <td className="py-3 px-4 text-xs text-[#63534B]">
                        {[m.batchNo, m.reason].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="py-3 px-5 text-xs text-[#63534B] whitespace-nowrap">{m.recordedByName}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
