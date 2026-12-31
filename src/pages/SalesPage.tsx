import { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CreditCard,
  Minus,
  Plus,
  Printer,
  Search,
  ShoppingBag,
  Smartphone,
  Trash2,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { calcMarginPct, classifyExpiryBucket } from '../lib/analytics';
import {
  getSaleCost,
  listProductsPage,
  listRecentSales,
  listSaleCosts,
  recordSale,
} from '../lib/db';
import { friendlyErrorMessage } from '../lib/firebase';
import {
  addDaysISO,
  formatCompactNaira,
  formatDateLong,
  formatNaira,
  formatPct,
  todayISO,
} from '../lib/format';
import type {
  PaymentMethod,
  ProductRecord,
  RoleRecord,
  SaleCostRecord,
  SaleRecord,
} from '../lib/types';
import {
  EmptyState,
  inputClass,
  Modal,
  PrimaryButton,
  SecondaryButton,
  StatusLabel,
  type ToastMessage,
} from '../components/ui';

interface CartLine {
  product: ProductRecord;
  quantity: number;
}

export function SalesPage({
  userRole,
  onToast,
  onSaleCompleted,
}: {
  userRole: RoleRecord;
  onToast: (msg: Omit<ToastMessage, 'id'>) => void;
  onSaleCompleted: () => void;
}) {
  const isOwner = userRole.role === 'owner';
  const [tab, setTab] = useState<'pos' | 'history'>('pos');
  const [searchInput, setSearchInput] = useState('');
  const [catalog, setCatalog] = useState<ProductRecord[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [checkingOut, setCheckingOut] = useState(false);

  const [receiptSale, setReceiptSale] = useState<SaleRecord | null>(null);
  const [saleCostsMap, setSaleCostsMap] = useState<Map<string, SaleCostRecord>>(new Map());
  const [activeReceiptCost, setActiveReceiptCost] = useState<SaleCostRecord | null>(null);
  const [recentSales, setRecentSales] = useState<SaleRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(async () => {
      setLoadingCatalog(true);
      try {
        const res = await listProductsPage({
          search: searchInput.trim(),
          pageSize: 40,
          sortBy: 'name',
          sortDir: 'asc',
        });
        setCatalog(res.items);
      } catch (err) {
        onToast({ tone: 'error', text: friendlyErrorMessage(err) });
      } finally {
        setLoadingCatalog(false);
      }
    }, 220);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const loadSalesHistory = async () => {
    setLoadingHistory(true);
    try {
      if (isOwner) {
        const [list, costs] = await Promise.all([listRecentSales(60), listSaleCosts(200)]);
        setRecentSales(list);
        setSaleCostsMap(new Map(costs.map((c) => [c.saleId, c])));
      } else {
        const list = await listRecentSales(60);
        setRecentSales(list);
      }
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    if (tab === 'history') void loadSalesHistory();
  }, [tab, isOwner]);

  useEffect(() => {
    if (!isOwner || !receiptSale) {
      setActiveReceiptCost(null);
      return;
    }
    const cached = saleCostsMap.get(receiptSale.saleId);
    if (cached) {
      setActiveReceiptCost(cached);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const costRec = await getSaleCost(receiptSale.saleId);
        if (!active) return;
        setActiveReceiptCost(costRec);
        if (costRec) {
          setSaleCostsMap((prev) => {
            const next = new Map(prev);
            next.set(costRec.saleId, costRec);
            return next;
          });
        }
      } catch {
        if (active) setActiveReceiptCost(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [isOwner, receiptSale]);

  const addToCart = (product: ProductRecord) => {
    const expInfo = product.earliestExpiry ? classifyExpiryBucket(product.earliestExpiry) : null;
    if (product.quantity <= 0) {
      onToast({ tone: 'error', text: `${product.name} is out of stock.` });
      return;
    }
    if (expInfo?.bucket === 'expired' && (product.activeBatchesCount ?? 1) <= 1) {
      onToast({ tone: 'error', text: `${product.name} is expired and cannot be sold.` });
      return;
    }
    setCart((prev) => {
      const existing = prev.find((l) => l.product.productId === product.productId);
      if (existing) {
        if (existing.quantity >= product.quantity) {
          onToast({ tone: 'error', text: `Maximum available stock is ${product.quantity}.` });
          return prev;
        }
        return prev.map((l) =>
          l.product.productId === product.productId ? { ...l, quantity: l.quantity + 1 } : l,
        );
      }
      return [...prev, { product, quantity: 1 }];
    });
  };

  const updateCartQty = (productId: string, nextQty: number) => {
    setCart((prev) =>
      prev
        .map((l) => {
          if (l.product.productId !== productId) return l;
          if (nextQty > l.product.quantity) {
            onToast({ tone: 'error', text: `Only ${l.product.quantity} in stock.` });
            return l;
          }
          return { ...l, quantity: nextQty };
        })
        .filter((l) => l.quantity > 0),
    );
  };

  const cartTotal = cart.reduce((s, l) => s + l.product.sellPrice * l.quantity, 0);
  const cartItemsCount = cart.reduce((s, l) => s + l.quantity, 0);

  const salesChartData = useMemo(() => {
    if (recentSales.length === 0) {
      const today = todayISO();
      return Array.from({ length: 7 }, (_, i) => {
        const iso = addDaysISO(today, i - 6);
        return {
          dateLabel: formatDateLong(iso).replace(/ \d{4}$/, ''),
          sales: 0,
          grossProfit: 0,
        };
      });
    }
    const map = new Map<string, { sales: number; grossProfit: number }>();
    for (const s of recentSales) {
      const cur = map.get(s.date) || { sales: 0, grossProfit: 0 };
      cur.sales += s.totalAmount || 0;
      if (isOwner) {
        cur.grossProfit += saleCostsMap.get(s.saleId)?.grossProfit ?? 0;
      }
      map.set(s.date, cur);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([iso, val]) => ({
        dateLabel: formatDateLong(iso).replace(/ \d{4}$/, ''),
        sales: val.sales,
        grossProfit: val.grossProfit,
      }));
  }, [recentSales, saleCostsMap, isOwner]);

  const handleCheckout = async () => {
    if (cart.length === 0) return;
    setCheckingOut(true);
    try {
      const sale = await recordSale({
        items: cart,
        paymentMethod,
        cashierUid: userRole.uid,
        cashierName: userRole.displayName,
        role: userRole.role,
      });
      setCart([]);
      setReceiptSale(sale);
      onToast({ tone: 'success', text: `Sale recorded · Receipt ${sale.receiptNo}` });
      onSaleCompleted();
      // Refresh catalog quantities
      const res = await listProductsPage({ search: searchInput.trim(), pageSize: 40 });
      setCatalog(res.items);
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setCheckingOut(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1A1614] tracking-tight">Sales & POS</h1>
          <p className="text-sm text-[#63534B] mt-1">
            Sells the earliest-expiring batch first (FEFO). Expired stock is automatically blocked.
          </p>
        </div>
        <div className="inline-flex p-1 rounded-xl bg-white shadow-[0_2px_10px_-4px_rgba(74,39,22,0.08)] self-start">
          <button
            type="button"
            onClick={() => setTab('pos')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              tab === 'pos' ? 'bg-[#F4A27A] text-[#1A1614]' : 'text-[#5C4D46] hover:text-[#1A1614]'
            }`}
          >
            Quick sale
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              tab === 'history' ? 'bg-[#F4A27A] text-[#1A1614]' : 'text-[#5C4D46] hover:text-[#1A1614]'
            }`}
          >
            Recent receipts
          </button>
        </div>
      </div>

      {tab === 'pos' ? (
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_380px] gap-6 items-start">
          {/* Product Picker */}
          <div className="space-y-4">
            <div className="soft-card p-3.5 relative">
              <Search className="w-4 h-4 text-[#8A766C] absolute left-6 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search medicine or item to add to cart…"
                className={`${inputClass} pl-10`}
              />
            </div>

            {loadingCatalog ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="soft-card h-28 animate-pulse" />
                ))}
              </div>
            ) : catalog.length === 0 ? (
              <EmptyState
                icon={<ShoppingBag className="w-6 h-6" />}
                title="No matching products"
                description="Add products or import products.csv to start ringing up sales."
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {catalog.map((p) => {
                  const expInfo = p.earliestExpiry ? classifyExpiryBucket(p.earliestExpiry) : null;
                  const blocked =
                    p.quantity <= 0 ||
                    (expInfo?.bucket === 'expired' && (p.activeBatchesCount ?? 1) <= 1);
                  return (
                    <button
                      key={p.productId}
                      type="button"
                      disabled={blocked}
                      onClick={() => addToCart(p)}
                      className={`soft-card p-4 text-left transition-all flex flex-col justify-between gap-3 ${
                        blocked
                          ? 'opacity-60 cursor-not-allowed'
                          : 'hover:-translate-y-0.5 hover:shadow-[0_10px_28px_-8px_rgba(74,39,22,0.14)]'
                      }`}
                    >
                      <div>
                        <p className="font-semibold text-sm text-[#1A1614] leading-snug line-clamp-2">
                          {p.name}
                        </p>
                        <p className="text-xs text-[#63534B] mt-1">
                          {p.section} · {p.quantity} {p.unit} left
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-base font-bold text-[#1A1614] tabular-nums">
                          {formatNaira(p.sellPrice)}
                        </span>
                        {expInfo?.bucket === 'expired' ? (
                          <StatusLabel tone="red" label="Expired" />
                        ) : p.quantity === 0 ? (
                          <StatusLabel tone="red" label="Out" />
                        ) : (
                          <span className="text-xs font-semibold text-[#C4663A]">+ Add</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Cart */}
          <div className="soft-card p-6 xl:sticky xl:top-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#1A1614]">Cart</h2>
              <span className="text-xs font-semibold text-[#63534B] tabular-nums">
                {cartItemsCount} item(s)
              </span>
            </div>

            {cart.length === 0 ? (
              <div className="py-10 text-center text-sm text-[#63534B]">
                Tap any product to add it to this receipt.
              </div>
            ) : (
              <div className="divide-y divide-[#F4E8DF] max-h-[340px] overflow-y-auto peach-scroll -mx-2 px-2">
                {cart.map((line) => (
                  <div key={line.product.productId} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-[#1A1614] truncate">{line.product.name}</p>
                      <p className="text-xs text-[#63534B] tabular-nums">
                        {formatNaira(line.product.sellPrice)} each
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateCartQty(line.product.productId, line.quantity - 1)}
                        className="w-7 h-7 rounded-lg bg-[#FFF4EC] hover:bg-[#F4A27A] flex items-center justify-center"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-7 text-center text-sm font-bold tabular-nums">{line.quantity}</span>
                      <button
                        type="button"
                        onClick={() => updateCartQty(line.product.productId, line.quantity + 1)}
                        className="w-7 h-7 rounded-lg bg-[#FFF4EC] hover:bg-[#F4A27A] flex items-center justify-center"
                        aria-label="Increase quantity"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => updateCartQty(line.product.productId, 0)}
                        className="p-1.5 rounded-lg text-[#8A766C] hover:text-[#B91C1C]"
                        aria-label="Remove item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-3 pt-3 border-t border-[#EFE0D6]">
              <p className="text-xs font-semibold text-[#5C4D46]">Payment method</p>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'cash' as const, label: 'Cash', icon: Banknote },
                  { id: 'transfer' as const, label: 'Transfer', icon: Smartphone },
                  { id: 'pos' as const, label: 'POS', icon: CreditCard },
                ].map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPaymentMethod(id)}
                    className={`flex flex-col items-center gap-1 py-2.5 rounded-xl text-xs font-semibold transition-colors ${
                      paymentMethod === id
                        ? 'bg-[#F4A27A] text-[#1A1614]'
                        : 'bg-[#FFF8F3] text-[#5C4D46] hover:bg-[#FFE5D4]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-[#EFE0D6] space-y-4">
              <div className="flex items-baseline justify-between">
                <span className="text-sm font-semibold text-[#5C4D46]">Total</span>
                <span className="text-2xl font-bold text-[#1A1614] tabular-nums">
                  {formatNaira(cartTotal)}
                </span>
              </div>
              <PrimaryButton
                type="button"
                disabled={cart.length === 0 || checkingOut}
                onClick={() => void handleCheckout()}
                className="w-full py-3"
              >
                {checkingOut ? 'Completing sale…' : 'Complete sale'}
              </PrimaryButton>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Daily Sales Graph */}
          <div className="soft-card p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#1A1614]">
                  {isOwner ? 'Daily sales & gross profit' : 'Daily sales graph'}
                </h2>
                <p className="text-xs text-[#63534B]">
                  {recentSales.length === 0
                    ? 'Live chart updates automatically after your first receipt.'
                    : `Grouped from your latest ${recentSales.length} receipt(s)`}
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs font-medium text-[#5C4D46]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#F4A27A]" />
                  Sales
                </span>
                {isOwner && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#5C4033]" />
                    Gross profit
                  </span>
                )}
              </div>
            </div>

            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={salesChartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3E5DC" vertical={false} />
                  <XAxis dataKey="dateLabel" tick={{ fontSize: 11, fill: '#63534B' }} axisLine={false} tickLine={false} />
                  <YAxis
                    tickFormatter={(v) => formatCompactNaira(Number(v))}
                    tick={{ fontSize: 11, fill: '#63534B' }}
                    axisLine={false}
                    tickLine={false}
                    width={58}
                    domain={recentSales.length === 0 ? [0, 100] : ['auto', 'auto']}
                  />
                  <Tooltip
                    formatter={(val: unknown, name: unknown) => [
                      formatNaira(Number(val)),
                      name === 'sales' ? 'Sales' : 'Gross profit',
                    ]}
                    contentStyle={{ borderRadius: '12px', border: '1px solid #EFE0D6', fontSize: '12px' }}
                  />
                  <Bar dataKey="sales" fill="#F4A27A" radius={[6, 6, 0, 0]} maxBarSize={36} />
                  {isOwner && recentSales.length > 0 && (
                    <Line
                      type="monotone"
                      dataKey="grossProfit"
                      stroke="#5C4033"
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: '#5C4033' }}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="soft-card overflow-hidden">
          {loadingHistory ? (
            <p className="p-6 text-sm text-[#63534B]">Loading recent receipts…</p>
          ) : recentSales.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#63534B]">No receipts recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#FFF8F3] border-b border-[#EFE0D6] text-xs text-[#5C4D46]">
                  <tr>
                    <th className="py-3 px-5 font-semibold">Receipt</th>
                    <th className="py-3 px-4 font-semibold">Date</th>
                    <th className="py-3 px-4 font-semibold">Payment</th>
                    <th className="py-3 px-4 font-semibold text-right">Items</th>
                    <th className="py-3 px-4 font-semibold text-right">Total</th>
                    {isOwner && (
                      <>
                        <th className="py-3 px-4 font-semibold text-right">COGS</th>
                        <th className="py-3 px-4 font-semibold text-right">Gross profit</th>
                      </>
                    )}
                    <th className="py-3 px-5 font-semibold text-right">View</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F4E8DF]">
                  {recentSales.map((s) => {
                    const costRec = isOwner ? saleCostsMap.get(s.saleId) : undefined;
                    return (
                      <tr key={s.saleId} className="hover:bg-[#FFFBF8]">
                        <td className="py-3 px-5 font-semibold text-[#1A1614]">{s.receiptNo}</td>
                        <td className="py-3 px-4 text-[#5C4D46] tabular-nums">{formatDateLong(s.date)}</td>
                        <td className="py-3 px-4 text-[#5C4D46] uppercase text-xs font-semibold">
                          {s.paymentMethod}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums">{s.itemsCount}</td>
                        <td className="py-3 px-4 text-right font-semibold tabular-nums">
                          {formatNaira(s.totalAmount)}
                        </td>
                        {isOwner && (
                          <>
                            <td className="py-3 px-4 text-right tabular-nums text-[#5C4D46] whitespace-nowrap">
                              {costRec ? formatNaira(costRec.totalCost) : '—'}
                            </td>
                            <td
                              className={`py-3 px-4 text-right tabular-nums font-semibold whitespace-nowrap ${
                                costRec
                                  ? costRec.grossProfit >= 0
                                    ? 'text-[#15803D]'
                                    : 'text-[#B91C1C]'
                                  : 'text-[#8A766C]'
                              }`}
                            >
                              {costRec ? formatNaira(costRec.grossProfit) : '—'}
                            </td>
                          </>
                        )}
                        <td className="py-3 px-5 text-right">
                          <button
                            type="button"
                            onClick={() => setReceiptSale(s)}
                            className="text-xs font-semibold text-[#C4663A] hover:underline"
                          >
                            Receipt
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          </div>
        </div>
      )}

      {/* Printable Receipt Modal */}
      <Modal
        open={Boolean(receiptSale)}
        title="Sales Receipt"
        subtitle={receiptSale ? `${receiptSale.receiptNo} · ${formatDateLong(receiptSale.date)}` : undefined}
        onClose={() => setReceiptSale(null)}
        maxWidth="max-w-md"
      >
        {receiptSale && (
          <div className="print-receipt space-y-4">
            <div className="text-center pb-3 border-b border-dashed border-[#DFC7B8]">
              <h3 className="text-lg font-bold text-[#1A1614]">M.Pharm Store</h3>
              <p className="text-xs text-[#63534B]">
                Receipt {receiptSale.receiptNo} · {receiptSale.paymentMethod.toUpperCase()}
              </p>
              <p className="text-xs text-[#63534B]">Cashier: {receiptSale.cashierName}</p>
            </div>

            <div className="divide-y divide-[#F4E8DF]">
              {receiptSale.items.map((item, idx) => (
                <div key={idx} className="py-2.5 flex items-start justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#1A1614]">{item.productName}</p>
                    <p className="text-xs text-[#63534B] tabular-nums">
                      {item.quantity} × {formatNaira(item.unitPrice)} · Batch {item.batchNo}
                      {item.expiry ? ` · Exp ${item.expiry}` : ''}
                    </p>
                  </div>
                  <span className="font-semibold tabular-nums whitespace-nowrap">
                    {formatNaira(item.lineTotal)}
                  </span>
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-dashed border-[#DFC7B8] flex items-center justify-between">
              <span className="text-sm font-bold text-[#1A1614]">Total paid</span>
              <span className="text-xl font-bold text-[#1A1614] tabular-nums">
                {formatNaira(receiptSale.totalAmount)}
              </span>
            </div>

            {isOwner && activeReceiptCost && (
              <div className="no-print rounded-xl bg-[#FFF8F3] px-4 py-3 text-xs space-y-1.5 border border-[#EFE0D6]">
                <p className="font-semibold text-[#5C4D46]">Owner summary (not printed on receipt)</p>
                <div className="flex items-center justify-between tabular-nums">
                  <span className="text-[#63534B]">Cost of goods sold (COGS)</span>
                  <span className="font-semibold text-[#1A1614]">{formatNaira(activeReceiptCost.totalCost)}</span>
                </div>
                <div className="flex items-center justify-between tabular-nums">
                  <span className="text-[#63534B]">Gross profit</span>
                  <span
                    className={`font-bold ${
                      activeReceiptCost.grossProfit >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {formatNaira(activeReceiptCost.grossProfit)}
                    {receiptSale.totalAmount > 0
                      ? ` (${formatPct(calcMarginPct(receiptSale.totalAmount, activeReceiptCost.totalCost))})`
                      : ''}
                  </span>
                </div>
              </div>
            )}

            <p className="text-xs text-center text-[#8A766C]">Thank you for choosing M.Pharm Store.</p>

            <div className="flex justify-end gap-3 pt-2 no-print">
              <SecondaryButton type="button" onClick={() => setReceiptSale(null)}>
                Close
              </SecondaryButton>
              <PrimaryButton type="button" onClick={() => window.print()}>
                <Printer className="w-4 h-4" />
                Print receipt
              </PrimaryButton>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
