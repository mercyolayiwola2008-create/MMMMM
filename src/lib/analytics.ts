import { addDaysISO, daysBetweenISO, todayISO } from './format';
import type {
  BatchRecord,
  CompetitorPriceRecord,
  DailySalesSummaryRecord,
  DailySummaryRecord,
  ExpiryAlertItem,
  ProductCostRecord,
  ProductRecord,
  ReorderSuggestion,
  StoreSettingsRecord,
  SupplierRecord,
  UserRole,
} from './types';

export function classifyExpiryBucket(
  expiry: string,
  refDate = todayISO(),
): { daysLeft: number; bucket: ExpiryAlertItem['bucket']; bucketLabel: string } {
  if (!expiry) {
    return { daysLeft: 99999, bucket: 'none', bucketLabel: 'No expiry' };
  }
  const daysLeft = daysBetweenISO(refDate, expiry);
  if (daysLeft < 0) return { daysLeft, bucket: 'expired', bucketLabel: 'Expired' };
  if (daysLeft <= 1) return { daysLeft, bucket: 'd1', bucketLabel: 'Within 1 day' };
  if (daysLeft <= 15) return { daysLeft, bucket: 'd15', bucketLabel: 'Within 15 days' };
  if (daysLeft <= 30) return { daysLeft, bucket: 'd30', bucketLabel: 'Within 30 days' };
  if (daysLeft <= 60) return { daysLeft, bucket: 'd60', bucketLabel: 'Within 60 days' };
  if (daysLeft <= 90) return { daysLeft, bucket: 'd90', bucketLabel: 'Within 90 days' };
  return { daysLeft, bucket: 'ok', bucketLabel: 'Safe (90+ days)' };
}

export function buildExpiryAlerts(
  batches: BatchRecord[],
  productsMap: Map<string, ProductRecord>,
  refDate = todayISO(),
): ExpiryAlertItem[] {
  return batches
    .filter((b) => b.quantity > 0 && Boolean(b.expiry))
    .map((batch) => {
      const info = classifyExpiryBucket(batch.expiry, refDate);
      return {
        batch,
        product: productsMap.get(batch.productId),
        ...info,
      };
    })
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

export function isSlowMover(
  product: ProductRecord,
  slowMoverDays = 60,
  slowMoverMaxSold = 3,
  refDate = todayISO(),
): boolean {
  if (product.quantity <= 0) return false;
  const sold = product.totalSoldQty ?? 0;
  if (!product.lastSoldDate) return true;
  const daysSinceLastSale = daysBetweenISO(product.lastSoldDate, refDate);
  if (daysSinceLastSale > slowMoverDays) return true;
  if (sold <= slowMoverMaxSold && (product.avgDailySales ?? 0) * slowMoverDays <= slowMoverMaxSold) {
    return true;
  }
  return false;
}

export function buildReorderSuggestions(
  products: ProductRecord[],
  suppliers: SupplierRecord[],
  slowMoverDays = 60,
  slowMoverMaxSold = 3,
  refDate = todayISO(),
): ReorderSuggestion[] {
  const supplierDaysMap = new Map<string, number>();
  for (const s of suppliers) {
    supplierDaysMap.set(s.name.trim().toLowerCase(), Math.max(0, s.deliveryDays || 7));
  }

  const results: ReorderSuggestion[] = [];
  for (const product of products) {
    const supplierName = product.supplier?.trim() || 'Default supplier';
    const deliveryDays = supplierDaysMap.get(supplierName.toLowerCase()) ?? 7;
    const avgDailySales = Math.max(0, product.avgDailySales ?? 0);
    const slow = isSlowMover(product, slowMoverDays, slowMoverMaxSold, refDate);

    const daysUntilStockout =
      avgDailySales > 0 ? Math.floor(product.quantity / avgDailySales) : product.quantity === 0 ? 0 : null;
    const predictedRunOutDate =
      daysUntilStockout !== null ? addDaysISO(refDate, Math.max(0, daysUntilStockout)) : null;

    const leadTimeDemand = Math.ceil(avgDailySales * deliveryDays);
    const reorderPoint = Math.max(product.minStock, leadTimeDemand + Math.ceil(product.minStock * 0.25));
    const needsReorder =
      product.quantity <= product.minStock ||
      (daysUntilStockout !== null && daysUntilStockout <= deliveryDays + 5) ||
      product.quantity <= reorderPoint;

    if (!needsReorder && !slow) continue;

    const targetStock = Math.max(product.minStock * 2, Math.ceil(avgDailySales * (deliveryDays + 30)));
    const suggestedQty = slow ? 0 : Math.max(0, Math.ceil(targetStock - product.quantity));

    let urgency: ReorderSuggestion['urgency'] = 'watch';
    let reason = '';

    if (slow && product.quantity > product.minStock) {
      urgency = 'slow_mover';
      reason = `Slow mover (${product.totalSoldQty ?? 0} sold recently). Hold off on reordering and push current stock first.`;
    } else if (slow && product.quantity <= product.minStock) {
      urgency = 'slow_mover';
      reason = `Low stock (${product.quantity}), but flagged as a slow mover. Review demand before reordering.`;
    } else if (product.quantity === 0) {
      urgency = 'critical';
      reason = `Out of stock now. Supplier takes ${deliveryDays} day(s) to deliver; reorder ${suggestedQty} ${product.unit || 'units'}.`;
    } else if (daysUntilStockout !== null && daysUntilStockout <= deliveryDays) {
      urgency = 'critical';
      reason = `Sells ~${avgDailySales.toFixed(1)}/day; runs out in ${daysUntilStockout} day(s) before supplier delivery (${deliveryDays}d).`;
    } else if (product.quantity <= product.minStock) {
      urgency = 'soon';
      reason = `Stock (${product.quantity}) is at or below minimum (${product.minStock}). Suggested order covers ${deliveryDays + 30} days.`;
    } else {
      urgency = 'watch';
      reason = `Approaching reorder point (${reorderPoint}). Sells ~${avgDailySales.toFixed(1)}/day with ${deliveryDays}d delivery lead time.`;
    }

    results.push({
      product,
      supplierName,
      deliveryDays,
      avgDailySales,
      daysUntilStockout,
      predictedRunOutDate,
      suggestedQty,
      isSlowMover: slow,
      urgency,
      reason,
    });
  }

  const rank: Record<ReorderSuggestion['urgency'], number> = {
    critical: 0,
    soon: 1,
    watch: 2,
    slow_mover: 3,
  };

  return results.sort((a, b) => {
    const rDiff = rank[a.urgency] - rank[b.urgency];
    if (rDiff !== 0) return rDiff;
    const da = a.daysUntilStockout ?? 9999;
    const db = b.daysUntilStockout ?? 9999;
    return da - db;
  });
}

export function calcMarginPct(sellPrice: number, costPrice: number): number {
  if (sellPrice <= 0) return 0;
  return ((sellPrice - costPrice) / sellPrice) * 100;
}

export function calcSuggestedPrice(costPrice: number, targetMarginPct: number): number {
  if (costPrice <= 0) return 0;
  const clamped = Math.min(90, Math.max(1, targetMarginPct));
  const raw = costPrice / (1 - clamped / 100);
  // Round up cleanly to nearest ₦50 for amounts >= ₦500, else nearest ₦10
  const step = raw >= 500 ? 50 : 10;
  return Math.ceil(raw / step) * step;
}

export function calcMinAllowedPrice(costPrice: number, minMarginPct: number): number {
  if (costPrice <= 0) return 0;
  const clamped = Math.min(90, Math.max(0, minMarginPct));
  return Math.ceil(costPrice / (1 - clamped / 100));
}

export interface CompetitorComparisonRow {
  product: ProductRecord;
  costPrice: number;
  ourMarginPct: number;
  minAllowedPrice: number;
  lowestCompetitor: CompetitorPriceRecord;
  allCompetitors: CompetitorPriceRecord[];
  priceDiff: number; // ours - competitor (positive means we are pricier)
  requiresOwnerOverride: boolean;
}

export function buildCompetitorComparisons(
  products: ProductRecord[],
  costsMap: Map<string, ProductCostRecord>,
  competitors: CompetitorPriceRecord[],
  settings: Pick<StoreSettingsRecord, 'minMarginPct'>,
): CompetitorComparisonRow[] {
  const grouped = new Map<string, CompetitorPriceRecord[]>();
  for (const cp of competitors) {
    const arr = grouped.get(cp.productId) ?? [];
    arr.push(cp);
    grouped.set(cp.productId, arr);
  }

  const productMap = new Map(products.map((p) => [p.productId, p]));
  const rows: CompetitorComparisonRow[] = [];

  for (const [productId, list] of grouped.entries()) {
    const product = productMap.get(productId);
    if (!product) continue;
    const sorted = [...list].sort((a, b) => a.price - b.price);
    const lowest = sorted[0];
    const cost = costsMap.get(productId)?.costPrice ?? 0;
    const minAllowedPrice = calcMinAllowedPrice(cost, settings.minMarginPct);
    const ourMarginPct = calcMarginPct(product.sellPrice, cost);
    rows.push({
      product,
      costPrice: cost,
      ourMarginPct,
      minAllowedPrice,
      lowestCompetitor: lowest,
      allCompetitors: sorted,
      priceDiff: product.sellPrice - lowest.price,
      requiresOwnerOverride: lowest.price < minAllowedPrice,
    });
  }

  return rows.sort((a, b) => b.priceDiff - a.priceDiff);
}

export interface PeriodTotals {
  sales: number;
  cogs: number;
  grossProfit: number;
  expenses: number;
  writeOffs: number;
  netProfit: number;
  items: number;
  transactions: number;
}

export function sumOwnerSummaries(summaries: DailySummaryRecord[]): PeriodTotals {
  return summaries.reduce<PeriodTotals>(
    (acc, s) => {
      acc.sales += s.totalSales || 0;
      acc.cogs += s.totalCogs || 0;
      acc.grossProfit += s.grossProfit || 0;
      acc.expenses += s.totalExpenses || 0;
      acc.writeOffs += s.totalWriteOffs || 0;
      acc.netProfit += s.netProfit || 0;
      acc.items += s.totalItems || 0;
      acc.transactions += s.transactionCount || 0;
      return acc;
    },
    { sales: 0, cogs: 0, grossProfit: 0, expenses: 0, writeOffs: 0, netProfit: 0, items: 0, transactions: 0 },
  );
}

export function sumStaffSummaries(summaries: DailySalesSummaryRecord[]): {
  sales: number;
  items: number;
  transactions: number;
} {
  return summaries.reduce(
    (acc, s) => {
      acc.sales += s.totalSales || 0;
      acc.items += s.totalItems || 0;
      acc.transactions += s.transactionCount || 0;
      return acc;
    },
    { sales: 0, items: 0, transactions: 0 },
  );
}

export function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

/**
 * Builds strictly role-scoped, pre-calculated facts to send to the server-side
 * Gemini assistant. Staff NEVER receive or transmit cost, profit, expense, or margin data.
 */
export function buildAssistantContext(params: {
  question: string;
  role: UserRole;
  products: ProductRecord[];
  costsMap: Map<string, ProductCostRecord>;
  batches: BatchRecord[];
  suppliers: SupplierRecord[];
  ownerSummaries: DailySummaryRecord[];
  staffSummaries: DailySalesSummaryRecord[];
  settings: Pick<StoreSettingsRecord, 'slowMoverDays' | 'slowMoverMaxSold' | 'targetMarginPct' | 'minMarginPct'>;
}) {
  const { question, role, products, costsMap, batches, suppliers, ownerSummaries, staffSummaries, settings } = params;
  const q = question.toLowerCase();
  const terms = q
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !['what', 'when', 'where', 'how', 'much', 'many', 'does', 'have', 'show', 'list', 'give', 'tell', 'about', 'with', 'that', 'this', 'from', 'cost', 'price', 'stock', 'profit', 'today', 'week', 'month', 'expire', 'expiry', 'reorder'].includes(w));

  const prodMap = new Map(products.map((p) => [p.productId, p]));
  const matchingProducts = products
    .filter((p) => {
      if (terms.length === 0) return false;
      const hay = `${p.name} ${p.rawProductId} ${p.section} ${p.strength || ''} ${p.form || ''} ${p.supplier || ''}`.toLowerCase();
      return terms.some((t) => hay.includes(t));
    })
    .slice(0, 15)
    .map((p) => {
      const base = {
        id: p.rawProductId,
        name: p.name,
        section: p.section,
        quantity: p.quantity,
        unit: p.unit,
        sellPriceNaira: p.sellPrice,
        minStock: p.minStock,
        earliestExpiry: p.earliestExpiry || 'None',
        prescriptionRequired: Boolean(p.prescription),
        strength: p.strength || '',
        form: p.form || '',
        avgDailySales: Number((p.avgDailySales ?? 0).toFixed(2)),
        totalSoldQty: p.totalSoldQty ?? 0,
      };
      if (role === 'owner') {
        const cost = costsMap.get(p.productId)?.costPrice ?? 0;
        return {
          ...base,
          costPriceNaira: cost,
          marginPct: Number(calcMarginPct(p.sellPrice, cost).toFixed(1)),
          supplier: p.supplier || '',
        };
      }
      return base;
    });

  const expiryAlerts = buildExpiryAlerts(batches, prodMap)
    .filter((a) => a.bucket !== 'ok' && a.bucket !== 'none')
    .slice(0, 15)
    .map((a) => ({
      productName: a.batch.productName,
      batchNo: a.batch.batchNo,
      expiry: a.batch.expiry,
      daysLeft: a.daysLeft,
      bucket: a.bucketLabel,
      quantity: a.batch.quantity,
    }));

  const reorderTop = buildReorderSuggestions(
    products,
    suppliers,
    settings.slowMoverDays,
    settings.slowMoverMaxSold,
  )
    .slice(0, 12)
    .map((r) => ({
      productName: r.product.name,
      currentQty: r.product.quantity,
      minStock: r.product.minStock,
      deliveryDays: r.deliveryDays,
      daysUntilStockout: r.daysUntilStockout,
      predictedRunOutDate: r.predictedRunOutDate,
      suggestedOrderQty: r.suggestedQty,
      slowMover: r.isSlowMover,
      reason: r.reason,
    }));

  const today = todayISO();
  const last7Start = addDaysISO(today, -6);
  const last30Start = addDaysISO(today, -29);

  if (role === 'owner') {
    const todaySum = ownerSummaries.filter((s) => s.date === today);
    const weekSum = ownerSummaries.filter((s) => s.date >= last7Start && s.date <= today);
    const monthSum = ownerSummaries.filter((s) => s.date >= last30Start && s.date <= today);

    return {
      role: 'owner' as const,
      todayDate: today,
      storeTotals: {
        totalProductsInView: products.length,
        lowStockCount: products.filter((p) => p.quantity <= p.minStock).length,
        expiredBatchCount: expiryAlerts.filter((e) => e.daysLeft < 0).length,
        expiringWithin30DaysCount: expiryAlerts.filter((e) => e.daysLeft >= 0 && e.daysLeft <= 30).length,
      },
      financials: {
        today: sumOwnerSummaries(todaySum),
        last7Days: sumOwnerSummaries(weekSum),
        last30Days: sumOwnerSummaries(monthSum),
        allLoadedDates: sumOwnerSummaries(ownerSummaries),
        loadedDaysCount: ownerSummaries.length,
      },
      matchingProducts,
      expiryAlerts,
      reorderSuggestions: reorderTop,
    };
  }

  // Staff context strictly excludes ALL financial cost/profit/expense/margin fields.
  const todayStaff = staffSummaries.filter((s) => s.date === today);
  const weekStaff = staffSummaries.filter((s) => s.date >= last7Start && s.date <= today);
  return {
    role: 'staff' as const,
    todayDate: today,
    storeTotals: {
      totalProductsInView: products.length,
      lowStockCount: products.filter((p) => p.quantity <= p.minStock).length,
      expiredBatchCount: expiryAlerts.filter((e) => e.daysLeft < 0).length,
      expiringWithin30DaysCount: expiryAlerts.filter((e) => e.daysLeft >= 0 && e.daysLeft <= 30).length,
    },
    salesOnly: {
      today: sumStaffSummaries(todayStaff),
      last7Days: sumStaffSummaries(weekStaff),
    },
    matchingProducts,
    expiryAlerts,
    reorderSuggestions: reorderTop,
  };
}
