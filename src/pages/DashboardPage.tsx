import { useEffect, useMemo, useState } from 'react';
import { Check, LayoutGrid } from 'lucide-react';
import {
  buildExpiryAlerts,
  buildReorderSuggestions,
  isSlowMover,
  pctChange,
  sumOwnerSummaries,
  sumStaffSummaries,
} from '../lib/analytics';
import {
  getProductCostsMap,
  getStoreSettings,
  listAllActiveBatches,
  listAllProductsLite,
  listDailyOwnerSummaries,
  listDailySalesSummaries,
  listPriceApprovals,
  listSuppliers,
} from '../lib/db';
import { friendlyErrorMessage } from '../lib/firebase';
import {
  addDaysISO,
  DEFAULT_SETTINGS,
  formatDateLong,
  getGreeting,
  todayISO,
} from '../lib/format';
import type {
  BatchRecord,
  DailySalesSummaryRecord,
  DailySummaryRecord,
  NavPage,
  PriceApprovalRecord,
  ProductCostRecord,
  ProductRecord,
  RoleRecord,
  SupplierRecord,
} from '../lib/types';
import {
  BentoDashboardView,
  CommandDashboardView,
  DASHBOARD_LAYOUT_OPTIONS,
  ExecutiveDashboardView,
  HybridDashboardView,
  LedgerDashboardView,
  SnapshotDashboardView,
  type DashboardLayoutId,
  type DashboardViewData,
  type PeriodMode,
} from '../components/DashboardLayouts';
import { Modal, type ToastMessage } from '../components/ui';

const LAYOUT_STORAGE_KEY = 'mpharm_dashboard_layout_v2';

function loadSavedLayout(): DashboardLayoutId {
  try {
    const val = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (val && DASHBOARD_LAYOUT_OPTIONS.some((opt) => opt.id === val)) {
      return val as DashboardLayoutId;
    }
  } catch {
    // ignore storage errors
  }
  return 'hybrid';
}

export function DashboardPage({
  userRole,
  onNavigate,
  onToast,
  refreshKey,
}: {
  userRole: RoleRecord;
  onNavigate: (page: NavPage) => void;
  onToast: (msg: Omit<ToastMessage, 'id'>) => void;
  refreshKey: number;
}) {
  const isOwner = userRole.role === 'owner';
  const [period, setPeriod] = useState<PeriodMode>('month');
  const [layout, setLayout] = useState<DashboardLayoutId>(() => loadSavedLayout());
  const [layoutModalOpen, setLayoutModalOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [batches, setBatches] = useState<BatchRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [ownerSummaries, setOwnerSummaries] = useState<DailySummaryRecord[]>([]);
  const [staffSummaries, setStaffSummaries] = useState<DailySalesSummaryRecord[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PriceApprovalRecord[]>([]);
  const [costsMap, setCostsMap] = useState<Map<string, ProductCostRecord>>(new Map());
  const [slowMoverDays, setSlowMoverDays] = useState(DEFAULT_SETTINGS.slowMoverDays);
  const [slowMoverMaxSold, setSlowMoverMaxSold] = useState(DEFAULT_SETTINGS.slowMoverMaxSold);

  const handleSelectLayout = (next: DashboardLayoutId) => {
    setLayout(next);
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    setLayoutModalOpen(false);
    const chosen = DASHBOARD_LAYOUT_OPTIONS.find((o) => o.id === next);
    if (chosen) {
      onToast({ tone: 'success', text: `Switched dashboard to ${chosen.name}.` });
    }
  };

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [prods, bts, sups, sSums] = await Promise.all([
          listAllProductsLite(1000),
          listAllActiveBatches(1500),
          listSuppliers(),
          listDailySalesSummaries(),
        ]);
        if (!active) return;
        setProducts(prods);
        setBatches(bts);
        setSuppliers(sups);
        setStaffSummaries(sSums);

        if (isOwner) {
          const [oSums, approvals, st, cMap] = await Promise.all([
            listDailyOwnerSummaries(),
            listPriceApprovals(),
            getStoreSettings(),
            getProductCostsMap(),
          ]);
          if (!active) return;
          setOwnerSummaries(oSums);
          setPendingApprovals(approvals.filter((a) => a.status === 'pending'));
          setSlowMoverDays(st.slowMoverDays);
          setSlowMoverMaxSold(st.slowMoverMaxSold);
          setCostsMap(cMap);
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

  const today = todayISO();
  const daysSpan = period === 'day' ? 1 : period === 'week' ? 7 : 30;
  const currentStart = addDaysISO(today, -(daysSpan - 1));
  const prevEnd = addDaysISO(currentStart, -1);
  const prevStart = addDaysISO(prevEnd, -(daysSpan - 1));

  const activeOwnerWindow = useMemo(
    () => ownerSummaries.filter((s) => s.date >= currentStart && s.date <= today),
    [ownerSummaries, currentStart, today],
  );
  const prevOwnerWindow = useMemo(
    () => ownerSummaries.filter((s) => s.date >= prevStart && s.date <= prevEnd),
    [ownerSummaries, prevStart, prevEnd],
  );

  const activeStaffWindow = useMemo(
    () => staffSummaries.filter((s) => s.date >= currentStart && s.date <= today),
    [staffSummaries, currentStart, today],
  );
  const prevStaffWindow = useMemo(
    () => staffSummaries.filter((s) => s.date >= prevStart && s.date <= prevEnd),
    [staffSummaries, prevStart, prevEnd],
  );

  const chartSeries = useMemo(() => {
    const source = isOwner ? ownerSummaries : staffSummaries;
    const windowRows = source.filter((s) => s.date >= currentStart && s.date <= today);
    const chosen =
      windowRows.length > 0
        ? windowRows
        : source.slice(-Math.min(source.length, period === 'day' ? 7 : period === 'week' ? 14 : 30));
    return chosen.map((s) => {
      const sales = s.totalSales || 0;
      const o = isOwner ? (s as DailySummaryRecord) : null;
      const netProfit = o ? (o.netProfit ?? 0) : 0;
      const cogs = o ? (o.totalCogs ?? 0) : 0;
      return {
        dateLabel: formatDateLong(s.date).replace(/ \d{4}$/, ''),
        sales,
        netProfit,
        cogs: isOwner ? cogs : undefined,
        marginPct: isOwner && sales > 0 ? (netProfit / sales) * 100 : undefined,
      };
    });
  }, [isOwner, ownerSummaries, staffSummaries, currentStart, today, period]);

  const ownerCurrTotals = useMemo(() => sumOwnerSummaries(activeOwnerWindow), [activeOwnerWindow]);
  const ownerPrevTotals = useMemo(() => sumOwnerSummaries(prevOwnerWindow), [prevOwnerWindow]);
  const staffCurrTotals = useMemo(() => sumStaffSummaries(activeStaffWindow), [activeStaffWindow]);
  const staffPrevTotals = useMemo(() => sumStaffSummaries(prevStaffWindow), [prevStaffWindow]);

  const usingHistoricalNote = isOwner
    ? activeOwnerWindow.length === 0 && ownerSummaries.length > 0
    : activeStaffWindow.length === 0 && staffSummaries.length > 0;

  const sectionDonutData = useMemo(() => {
    const map = new Map<string, number>();
    const source = isOwner
      ? activeOwnerWindow.length > 0
        ? activeOwnerWindow
        : ownerSummaries
      : activeStaffWindow.length > 0
        ? activeStaffWindow
        : staffSummaries;
    for (const s of source) {
      for (const [sec, val] of Object.entries(s.bySectionSales || {})) {
        map.set(sec, (map.get(sec) || 0) + val);
      }
    }
    return Array.from(map.entries())
      .filter(([, value]) => value > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([name, value]) => ({ name, value }));
  }, [isOwner, activeOwnerWindow, ownerSummaries, activeStaffWindow, staffSummaries]);

  const sectionMargins = useMemo(() => {
    if (!isOwner) return [];
    const map = new Map<string, { sales: number; cost: number }>();
    const source = activeOwnerWindow.length > 0 ? activeOwnerWindow : ownerSummaries;
    for (const s of source) {
      for (const [sec, sales] of Object.entries(s.bySectionSales || {})) {
        const entry = map.get(sec) || { sales: 0, cost: 0 };
        entry.sales += sales;
        map.set(sec, entry);
      }
      for (const [sec, cost] of Object.entries(s.bySectionCost || {})) {
        const entry = map.get(sec) || { sales: 0, cost: 0 };
        entry.cost += cost;
        map.set(sec, entry);
      }
    }
    return Array.from(map.entries())
      .filter(([, v]) => v.sales > 0)
      .map(([name, v]) => ({
        name,
        sales: v.sales,
        cost: v.cost,
        marginPct: v.sales > 0 ? ((v.sales - v.cost) / v.sales) * 100 : 0,
      }))
      .sort((a, b) => b.marginPct - a.marginPct);
  }, [isOwner, activeOwnerWindow, ownerSummaries]);

  const productMap = useMemo(() => new Map(products.map((p) => [p.productId, p])), [products]);
  const expiryAlerts = useMemo(() => buildExpiryAlerts(batches, productMap), [batches, productMap]);

  const expiryBuckets = useMemo(
    () => ({
      expired: expiryAlerts.filter((a) => a.bucket === 'expired').length,
      d1: expiryAlerts.filter((a) => a.bucket === 'd1').length,
      d15: expiryAlerts.filter((a) => a.bucket === 'd15').length,
      d30: expiryAlerts.filter((a) => a.bucket === 'd30').length,
      d60: expiryAlerts.filter((a) => a.bucket === 'd60').length,
      d90: expiryAlerts.filter((a) => a.bucket === 'd90').length,
    }),
    [expiryAlerts],
  );

  const expiredAlerts = useMemo(
    () => expiryAlerts.filter((a) => a.bucket === 'expired'),
    [expiryAlerts],
  );
  const expiring15Alerts = useMemo(
    () => expiryAlerts.filter((a) => a.bucket === 'd1' || a.bucket === 'd15'),
    [expiryAlerts],
  );
  const expiredCount = expiredAlerts.length;
  const expiring15Count = expiring15Alerts.length;
  const expiringSoonList = useMemo(
    () => expiryAlerts.filter((a) => a.bucket === 'd1' || a.bucket === 'd15' || a.bucket === 'd30'),
    [expiryAlerts],
  );
  const lowStockList = useMemo(() => products.filter((p) => p.quantity <= p.minStock), [products]);

  const topSellers = useMemo(
    () =>
      [...products]
        .filter((p) => (p.totalSoldQty ?? 0) > 0)
        .sort((a, b) => (b.totalSoldQty ?? 0) - (a.totalSoldQty ?? 0))
        .slice(0, 5),
    [products],
  );

  const slowMovers = useMemo(
    () =>
      products
        .filter((p) => isSlowMover(p, slowMoverDays, slowMoverMaxSold))
        .sort((a, b) => b.quantity - a.quantity)
        .slice(0, 5),
    [products, slowMoverDays, slowMoverMaxSold],
  );

  const allReorders = useMemo(
    () => buildReorderSuggestions(products, suppliers, slowMoverDays, slowMoverMaxSold),
    [products, suppliers, slowMoverDays, slowMoverMaxSold],
  );

  const criticalReorders = useMemo(
    () => allReorders.filter((r) => r.urgency === 'critical' || r.urgency === 'soon').slice(0, 3),
    [allReorders],
  );

  const estimatedReorderBudget = useMemo(() => {
    if (!isOwner) return 0;
    return allReorders.reduce((sum, r) => {
      if (r.isSlowMover) return sum;
      const unitCost = costsMap.get(r.product.productId)?.costPrice ?? 0;
      return sum + r.suggestedQty * unitCost;
    }, 0);
  }, [allReorders, costsMap, isOwner]);

  const reorderUnitCosts = useMemo(() => {
    const out: Record<string, number> = {};
    if (!isOwner) return out;
    for (const r of allReorders) {
      const c = costsMap.get(r.product.productId)?.costPrice ?? 0;
      if (c > 0) out[r.product.productId] = c;
    }
    return out;
  }, [allReorders, costsMap, isOwner]);

  const salesChange = isOwner
    ? pctChange(ownerCurrTotals.sales, ownerPrevTotals.sales)
    : pctChange(staffCurrTotals.sales, staffPrevTotals.sales);
  const profitChange = pctChange(ownerCurrTotals.netProfit, ownerPrevTotals.netProfit);

  const formattedToday = new Date().toLocaleDateString('en-NG', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const viewData: DashboardViewData = {
    isOwner,
    displayName: userRole.displayName,
    formattedToday,
    period,
    loading,
    usingHistoricalNote,
    displaySales: isOwner ? ownerCurrTotals.sales : staffCurrTotals.sales,
    displayItems: isOwner ? ownerCurrTotals.items : staffCurrTotals.items,
    salesChange,
    profitChange,
    ownerTotals: ownerCurrTotals,
    chartSeries,
    sectionDonutData,
    sectionMargins,
    expiryBuckets,
    expiredCount,
    expiring15Count,
    expiredAlerts,
    expiring15Alerts,
    expiringSoonList,
    lowStockList,
    topSellers,
    slowMovers,
    criticalReorders,
    allReorders,
    reorderUnitCosts,
    estimatedReorderBudget,
    pendingApprovals,
    onNavigate,
  };

  return (
    <div className="space-y-6">
      {/* Header Row: Greeting + Period + Layout Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1A1614] tracking-tight">
            {layout === 'snapshot' || layout === 'hybrid'
              ? 'Dashboard'
              : `${getGreeting()}, ${userRole.displayName.split(' ')[0]}`}
          </h1>
          <p className="text-sm text-[#63534B] mt-1">{formattedToday} · M.Pharm Store</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          <div className="inline-flex p-1 rounded-xl bg-white shadow-[0_2px_10px_-4px_rgba(74,39,22,0.08)]">
            {(['day', 'week', 'month'] as PeriodMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setPeriod(mode)}
                className={`px-4 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors whitespace-nowrap ${
                  period === mode
                    ? 'bg-[#F4A27A] text-[#1A1614]'
                    : 'text-[#5C4D46] hover:text-[#1A1614]'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setLayoutModalOpen(true)}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white text-[#1A1614] text-xs font-semibold shadow-[0_2px_10px_-4px_rgba(74,39,22,0.08)] hover:bg-[#FFF4EC] transition-colors whitespace-nowrap"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-[#C4663A]" />
            Layout
          </button>
        </div>
      </div>

      {/* Selected Dashboard View */}
      {layout === 'hybrid' && <HybridDashboardView data={viewData} />}
      {layout === 'executive' && <ExecutiveDashboardView data={viewData} />}
      {layout === 'command' && <CommandDashboardView data={viewData} />}
      {layout === 'ledger' && <LedgerDashboardView data={viewData} />}
      {layout === 'bento' && <BentoDashboardView data={viewData} />}
      {layout === 'snapshot' && <SnapshotDashboardView data={viewData} />}

      {/* Visual Layout Picker Modal */}
      <Modal
        open={layoutModalOpen}
        title="Choose dashboard layout"
        subtitle="Preview and switch between 5 live-data styles anytime. Your preference is saved on this device."
        onClose={() => setLayoutModalOpen(false)}
        maxWidth="max-w-4xl"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {DASHBOARD_LAYOUT_OPTIONS.map((option) => {
            const active = layout === option.id;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => handleSelectLayout(option.id)}
                className={`text-left rounded-2xl overflow-hidden border-2 transition-all bg-white hover:-translate-y-0.5 ${
                  active
                    ? 'border-[#F4A27A] shadow-[0_8px_24px_-8px_rgba(224,125,80,0.35)]'
                    : 'border-[#F0E1D6] hover:border-[#E5B89E]'
                }`}
              >
                <div className="aspect-[16/9] bg-[#FFF4EC] overflow-hidden relative">
                  <img
                    src={option.previewUrl}
                    alt={`${option.name} dashboard preview`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover object-top"
                  />
                  {active && (
                    <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1A1614] text-white text-[10px] font-semibold">
                      <Check className="w-3 h-3" />
                      Active
                    </span>
                  )}
                </div>
                <div className="p-3.5 space-y-1">
                  <p className="text-sm font-bold text-[#1A1614]">{option.name}</p>
                  <p className="text-xs text-[#63534B] leading-snug">{option.description}</p>
                </div>
              </button>
            );
          })}
        </div>
      </Modal>
    </div>
  );
}
