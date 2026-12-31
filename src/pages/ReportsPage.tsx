import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Download } from 'lucide-react';
import { sumOwnerSummaries } from '../lib/analytics';
import { listDailyOwnerSummaries } from '../lib/db';
import { friendlyErrorMessage } from '../lib/firebase';
import { formatDateLong, formatNaira, formatPct } from '../lib/format';
import type { DailySummaryRecord } from '../lib/types';
import {
  EmptyState,
  SecondaryButton,
  TableSkeleton,
  type ToastMessage,
} from '../components/ui';

export function ReportsPage({
  onToast,
  refreshKey,
}: {
  onToast: (msg: Omit<ToastMessage, 'id'>) => void;
  refreshKey: number;
}) {
  const [summaries, setSummaries] = useState<DailySummaryRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const list = await listDailyOwnerSummaries();
        if (active) setSummaries(list);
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
  }, [refreshKey]);

  const totals = useMemo(() => sumOwnerSummaries(summaries), [summaries]);
  const grossMargin = totals.sales > 0 ? (totals.grossProfit / totals.sales) * 100 : 0;
  const netMargin = totals.sales > 0 ? (totals.netProfit / totals.sales) * 100 : 0;

  const bySection = useMemo(() => {
    const rev = new Map<string, number>();
    const cost = new Map<string, number>();
    const qty = new Map<string, number>();
    for (const s of summaries) {
      for (const [k, v] of Object.entries(s.bySectionSales || {})) rev.set(k, (rev.get(k) || 0) + v);
      for (const [k, v] of Object.entries(s.bySectionCost || {})) cost.set(k, (cost.get(k) || 0) + v);
      for (const [k, v] of Object.entries(s.bySectionQty || {})) qty.set(k, (qty.get(k) || 0) + v);
    }
    return Array.from(rev.keys())
      .map((sec) => {
        const r = rev.get(sec) || 0;
        const c = cost.get(sec) || 0;
        return {
          section: sec,
          sales: r,
          cogs: c,
          profit: r - c,
          margin: r > 0 ? ((r - c) / r) * 100 : 0,
          qty: qty.get(sec) || 0,
        };
      })
      .sort((a, b) => b.sales - a.sales);
  }, [summaries]);

  const handleExportCSV = () => {
    const header = 'Date,Sales,COGS,GrossProfit,Expenses,WriteOffs,NetProfit,Transactions\n';
    const lines = summaries
      .map(
        (s) =>
          `${s.date},${s.totalSales},${s.totalCogs},${s.grossProfit},${s.totalExpenses},${s.totalWriteOffs},${s.netProfit},${s.transactionCount}`,
      )
      .join('\n');
    const blob = new Blob([header + lines], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mpharm_financial_report.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1A1614] tracking-tight">Reports</h1>
          <p className="text-sm text-[#63534B] mt-1">
            Gross profit = sales minus cost of goods sold. Net profit = gross profit minus expenses and written-off stock.
          </p>
        </div>
        {summaries.length > 0 && (
          <SecondaryButton type="button" onClick={handleExportCSV}>
            <Download className="w-4 h-4" />
            Download CSV
          </SecondaryButton>
        )}
      </div>

      {loading ? (
        <TableSkeleton rows={6} cols={5} />
      ) : summaries.length === 0 ? (
        <EmptyState
          icon={<BarChart3 className="w-6 h-6" />}
          title="No financial data yet"
          description="Complete sales or import sales_history.csv and expenses.csv to generate profit and loss reports."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="soft-card p-5">
              <p className="text-xs font-semibold text-[#63534B]">Total sales</p>
              <p className="text-xl font-bold text-[#1A1614] tabular-nums mt-1">{formatNaira(totals.sales)}</p>
            </div>
            <div className="soft-card p-5">
              <p className="text-xs font-semibold text-[#63534B]">Cost of goods sold</p>
              <p className="text-xl font-bold text-[#1A1614] tabular-nums mt-1">{formatNaira(totals.cogs)}</p>
            </div>
            <div className="soft-card p-5">
              <p className="text-xs font-semibold text-[#63534B]">Gross profit ({formatPct(grossMargin)})</p>
              <p className="text-xl font-bold text-[#1A1614] tabular-nums mt-1">{formatNaira(totals.grossProfit)}</p>
            </div>
            <div className="soft-card p-5">
              <p className="text-xs font-semibold text-[#63534B]">Expenses + write-offs</p>
              <p className="text-xl font-bold text-[#1A1614] tabular-nums mt-1">
                {formatNaira(totals.expenses + totals.writeOffs)}
              </p>
            </div>
            <div className="soft-card p-5 col-span-2 lg:col-span-1">
              <p className="text-xs font-semibold text-[#63534B]">Net profit ({formatPct(netMargin)})</p>
              <p
                className={`text-xl font-bold tabular-nums mt-1 ${
                  totals.netProfit >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                }`}
              >
                {formatNaira(totals.netProfit)}
              </p>
            </div>
          </div>

          <div className="soft-card overflow-hidden">
            <div className="px-6 py-4 border-b border-[#EFE0D6]">
              <h2 className="text-base font-bold text-[#1A1614]">Performance by section</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#FFF8F3] text-xs text-[#5C4D46]">
                  <tr>
                    <th className="py-3 px-5 font-semibold">Section</th>
                    <th className="py-3 px-4 font-semibold text-right">Units</th>
                    <th className="py-3 px-4 font-semibold text-right">Sales</th>
                    <th className="py-3 px-4 font-semibold text-right">COGS</th>
                    <th className="py-3 px-4 font-semibold text-right">Gross profit</th>
                    <th className="py-3 px-5 font-semibold text-right">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F4E8DF]">
                  {bySection.map((row) => (
                    <tr key={row.section}>
                      <td className="py-3 px-5 font-semibold text-[#1A1614]">{row.section}</td>
                      <td className="py-3 px-4 text-right tabular-nums">{row.qty.toLocaleString()}</td>
                      <td className="py-3 px-4 text-right tabular-nums font-medium">{formatNaira(row.sales)}</td>
                      <td className="py-3 px-4 text-right tabular-nums text-[#63534B]">{formatNaira(row.cogs)}</td>
                      <td className="py-3 px-4 text-right tabular-nums font-semibold">{formatNaira(row.profit)}</td>
                      <td className="py-3 px-5 text-right tabular-nums">{formatPct(row.margin)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="soft-card overflow-hidden">
            <div className="px-6 py-4 border-b border-[#EFE0D6]">
              <h2 className="text-base font-bold text-[#1A1614]">Daily ledger</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#FFF8F3] text-xs text-[#5C4D46]">
                  <tr>
                    <th className="py-3 px-5 font-semibold">Date</th>
                    <th className="py-3 px-4 font-semibold text-right">Sales</th>
                    <th className="py-3 px-4 font-semibold text-right">COGS</th>
                    <th className="py-3 px-4 font-semibold text-right">Gross profit</th>
                    <th className="py-3 px-4 font-semibold text-right">Expenses</th>
                    <th className="py-3 px-4 font-semibold text-right">Write-offs</th>
                    <th className="py-3 px-5 font-semibold text-right">Net profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F4E8DF]">
                  {[...summaries].reverse().map((s) => (
                    <tr key={s.date}>
                      <td className="py-3 px-5 text-[#1A1614] tabular-nums whitespace-nowrap">
                        {formatDateLong(s.date)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums">{formatNaira(s.totalSales)}</td>
                      <td className="py-3 px-4 text-right tabular-nums text-[#63534B]">{formatNaira(s.totalCogs)}</td>
                      <td className="py-3 px-4 text-right tabular-nums">{formatNaira(s.grossProfit)}</td>
                      <td className="py-3 px-4 text-right tabular-nums text-[#63534B]">{formatNaira(s.totalExpenses)}</td>
                      <td className="py-3 px-4 text-right tabular-nums text-[#63534B]">{formatNaira(s.totalWriteOffs)}</td>
                      <td
                        className={`py-3 px-5 text-right tabular-nums font-bold ${
                          s.netProfit >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {formatNaira(s.netProfit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
