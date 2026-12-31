import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Clock,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Tag,
  Target,
  TrendingUp,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  addDaysISO,
  formatCompactNaira,
  formatDateLong,
  formatNaira,
  formatNumber,
  formatPct,
  getGreeting,
  todayISO,
} from '../lib/format';
import type {
  ExpiryAlertItem,
  NavPage,
  PriceApprovalRecord,
  ProductRecord,
  ReorderSuggestion,
} from '../lib/types';
import { CardSkeleton, StatusLabel } from './ui';

export type DashboardLayoutId = 'hybrid' | 'executive' | 'command' | 'ledger' | 'bento' | 'snapshot';
export type PeriodMode = 'day' | 'week' | 'month';

export interface DashboardLayoutOption {
  id: DashboardLayoutId;
  name: string;
  description: string;
  previewUrl: string;
}

export const DASHBOARD_LAYOUT_OPTIONS: DashboardLayoutOption[] = [
  {
    id: 'hybrid',
    name: 'Snapshot + Command (Mix)',
    description: 'Greeting hero & quick actions, Today’s Priority Strip, underlined tabs, chart, and watchlists.',
    previewUrl: '/src/assets/images/snapshot_command_ui_1798711769815.jpg',
  },
  {
    id: 'executive',
    name: 'Executive Overview',
    description: 'Clean KPI row with sparklines, wide trend chart, section donut, and action lists.',
    previewUrl: '/src/assets/images/executive_overview_ui_1798711307989.jpg',
  },
  {
    id: 'command',
    name: 'Action-First Command',
    description: 'Urgent priority jump strip up top with three side-by-side stock watchlists.',
    previewUrl: '/src/assets/images/action_command_ui_1798711308674.jpg',
  },
  {
    id: 'ledger',
    name: 'Profit Ledger',
    description: 'Full profit waterfall, combined trend chart, section margins, and right alert rail.',
    previewUrl: '/src/assets/images/profit_ledger_ui_1798711310260.jpg',
  },
  {
    id: 'bento',
    name: 'Compact Bento Grid',
    description: 'Balanced single-screen tiles including expiry timeline, reorder budget, and approvals.',
    previewUrl: '/src/assets/images/compact_bento_ui_1798711311343.jpg',
  },
  {
    id: 'snapshot',
    name: 'Store Snapshot',
    description: 'Calm greeting hero with quick-action buttons and tabbed alert/trend views.',
    previewUrl: '/src/assets/images/split_snapshot_ui_1798711311453.jpg',
  },
];

export const DONUT_COLORS = ['#F4A27A', '#D97B54', '#7C5341', '#EBC3AA', '#A8745B', '#4E3930', '#F0B697'];

export interface DashboardViewData {
  isOwner: boolean;
  displayName: string;
  formattedToday: string;
  period: PeriodMode;
  loading: boolean;
  usingHistoricalNote: boolean;
  displaySales: number;
  displayItems: number;
  salesChange: number | null;
  profitChange: number | null;
  ownerTotals: {
    sales: number;
    cogs: number;
    grossProfit: number;
    expenses: number;
    writeOffs: number;
    netProfit: number;
    items: number;
    transactions: number;
  };
  chartSeries: Array<{
    dateLabel: string;
    sales: number;
    netProfit: number;
    cogs?: number;
    marginPct?: number;
  }>;
  sectionDonutData: Array<{ name: string; value: number }>;
  sectionMargins: Array<{ name: string; sales: number; cost: number; marginPct: number }>;
  expiryBuckets: {
    expired: number;
    d1: number;
    d15: number;
    d30: number;
    d60: number;
    d90: number;
  };
  expiredCount: number;
  expiring15Count: number;
  expiredAlerts: ExpiryAlertItem[];
  expiring15Alerts: ExpiryAlertItem[];
  expiringSoonList: ExpiryAlertItem[];
  lowStockList: ProductRecord[];
  topSellers: ProductRecord[];
  slowMovers: ProductRecord[];
  criticalReorders: ReorderSuggestion[];
  allReorders: ReorderSuggestion[];
  reorderUnitCosts: Record<string, number>;
  estimatedReorderBudget: number;
  pendingApprovals: PriceApprovalRecord[];
  onNavigate: (page: NavPage) => void;
}

function DeltaLabel({ delta, period }: { delta: number | null; period: PeriodMode }) {
  if (delta === null) {
    return <span className="text-xs text-[#8A766C]">No prior period data</span>;
  }
  const up = delta >= 0;
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${
        up ? 'text-[#15803D]' : 'text-[#B91C1C]'
      }`}
    >
      {up ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
      {Math.abs(delta).toFixed(1)}% vs prev {period}
    </span>
  );
}

function MiniSparkline({
  data,
  dataKey,
  stroke,
}: {
  data: Array<{ sales: number; netProfit: number }>;
  dataKey: 'sales' | 'netProfit';
  stroke: string;
}) {
  if (data.length < 2) return null;
  return (
    <div className="w-20 h-9 shrink-0">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 2, right: 2, left: 2, bottom: 2 }}>
          <Area
            type="monotone"
            dataKey={dataKey}
            stroke={stroke}
            strokeWidth={2}
            fill={stroke}
            fillOpacity={0.14}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function useCountUp(target: number, duration = 620): number {
  const [display, setDisplay] = useState(target);

  useEffect(() => {
    const safeTarget = Number.isFinite(target) ? target : 0;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(safeTarget);
      return;
    }
    const startVal = display;
    const diff = safeTarget - startVal;
    if (Math.abs(diff) < 0.01) {
      setDisplay(safeTarget);
      return;
    }
    let rafId = 0;
    const startTime = performance.now();
    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(startVal + diff * eased);
      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setDisplay(safeTarget);
      }
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [target, duration]);

  return display;
}

function buildStorePulse(data: DashboardViewData): string {
  const parts: string[] = [];
  if (data.displaySales <= 0 && data.expiredCount === 0 && data.lowStockList.length === 0) {
    return 'Everything is quiet and ready — complete a sale or import your CSV files to bring your store pulse to life.';
  }
  if (data.salesChange !== null) {
    const dir = data.salesChange >= 0 ? 'up' : 'down';
    parts.push(`Sales are ${dir} ${Math.abs(data.salesChange).toFixed(1)}% vs the previous ${data.period}`);
  } else if (data.displaySales > 0) {
    parts.push(`You've recorded ${formatNaira(data.displaySales)} in sales this ${data.period}`);
  }
  const urgentCount = data.expiredCount + data.expiring15Count;
  if (urgentCount > 0) {
    parts.push(`${urgentCount} batch(es) need expiry attention`);
  } else if (data.lowStockList.length > 0) {
    parts.push(`${data.lowStockList.length} item(s) are running low`);
  } else {
    parts.push('stock and expiry look healthy today');
  }
  return `${parts.join(', and ')}.`;
}

function RichSalesTooltip({
  active,
  payload,
  label,
  isOwner,
}: {
  active?: boolean;
  payload?: Array<{ payload?: DashboardViewData['chartSeries'][number] }>;
  label?: string;
  isOwner: boolean;
}) {
  if (!active || !payload || payload.length === 0 || !payload[0].payload) return null;
  const pt = payload[0].payload;
  return (
    <div className="rounded-xl bg-white border border-[#EFE0D6] shadow-[0_10px_28px_-8px_rgba(74,39,22,0.18)] px-3.5 py-2.5 text-xs space-y-1.5 min-w-[165px]">
      <p className="font-bold text-[#1A1614] border-b border-[#F4E8DF] pb-1">{label}</p>
      <div className="flex items-center justify-between gap-4 tabular-nums">
        <span className="inline-flex items-center gap-1.5 text-[#63534B]">
          <span className="w-2 h-2 rounded-sm bg-[#F4A27A]" />
          Sales
        </span>
        <span className="font-bold text-[#1A1614]">{formatNaira(pt.sales)}</span>
      </div>
      {isOwner && (
        <>
          {pt.cogs !== undefined && (
            <div className="flex items-center justify-between gap-4 tabular-nums">
              <span className="text-[#63534B]">COGS</span>
              <span className="font-semibold text-[#5C4D46]">{formatNaira(pt.cogs)}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-4 tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-[#63534B]">
              <span className="w-2 h-2 rounded-sm bg-[#5C4033]" />
              Net profit
            </span>
            <span className={`font-bold ${pt.netProfit >= 0 ? 'text-[#15803D]' : 'text-[#B91C1C]'}`}>
              {formatNaira(pt.netProfit)}
            </span>
          </div>
          {pt.marginPct !== undefined && (
            <div className="flex items-center justify-between gap-4 tabular-nums pt-0.5 border-t border-[#F4E8DF]">
              <span className="text-[#63534B]">Margin</span>
              <span className="font-bold text-[#1A1614]">{formatPct(pt.marginPct)}</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

type SalesChartStyle = 'area' | 'bar' | 'line';

function buildEmptyWeekSeries() {
  const today = todayISO();
  return Array.from({ length: 7 }, (_, i) => {
    const iso = addDaysISO(today, i - 6);
    return {
      dateLabel: formatDateLong(iso).replace(/ \d{4}$/, ''),
      sales: 0,
      netProfit: 0,
    };
  });
}

function SalesTrendChart({
  data,
  isOwner,
  height = 260,
  barCombo = false,
  chartStyle = 'area',
  onNavigate,
}: {
  data: DashboardViewData['chartSeries'];
  isOwner: boolean;
  height?: number;
  barCombo?: boolean;
  chartStyle?: SalesChartStyle;
  onNavigate?: (page: NavPage) => void;
}) {
  if (data.length === 0) {
    const emptyData = buildEmptyWeekSeries();
    return (
      <div style={{ height }} className="relative w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={emptyData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#F3E5DC" vertical={false} />
            <XAxis dataKey="dateLabel" tick={{ fontSize: 11, fill: '#9A8478' }} axisLine={false} tickLine={false} />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 50, 100]}
              tickFormatter={() => '₦0'}
              tick={{ fontSize: 11, fill: '#9A8478' }}
              axisLine={false}
              tickLine={false}
              width={48}
            />
            <Area type="monotone" dataKey="sales" stroke="#EBC3AA" strokeDasharray="4 4" strokeWidth={2} fill="none" />
          </AreaChart>
        </ResponsiveContainer>
        <div className="absolute inset-0 flex items-center justify-center p-4 pointer-events-none">
          <div className="bg-white/95 backdrop-blur-sm border border-[#EFE0D6] rounded-2xl px-4 py-3 text-center shadow-[0_6px_20px_-8px_rgba(74,39,22,0.12)] max-w-[290px] pointer-events-auto">
            <p className="text-xs font-bold text-[#1A1614]">No sales recorded yet</p>
            <p className="text-[11px] text-[#63534B] mt-0.5 leading-snug">
              Your live sales graph plots here after your first receipt or CSV import.
            </p>
            {onNavigate && (
              <div className="flex items-center justify-center gap-2 mt-2.5">
                <button
                  type="button"
                  onClick={() => onNavigate('sales')}
                  className="px-2.5 py-1 rounded-lg bg-[#F4A27A] text-[#1A1614] text-[11px] font-semibold hover:bg-[#EC9165] transition-colors"
                >
                  New sale
                </button>
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => onNavigate('import')}
                    className="px-2.5 py-1 rounded-lg bg-[#FFF4EC] text-[#1A1614] text-[11px] font-semibold hover:bg-[#FFE5D4] transition-colors"
                  >
                    Import CSV
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const showDots = data.length <= 2;

  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        {barCombo || chartStyle === 'bar' ? (
          <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#F3E5DC" vertical={false} />
            <XAxis dataKey="dateLabel" tick={{ fontSize: 11, fill: '#63534B' }} axisLine={false} tickLine={false} />
            <YAxis
              tickFormatter={(v) => formatCompactNaira(Number(v))}
              tick={{ fontSize: 11, fill: '#63534B' }}
              axisLine={false}
              tickLine={false}
              width={58}
            />
            <Tooltip content={<RichSalesTooltip isOwner={isOwner} />} />
            <Bar dataKey="sales" fill="#F4A27A" radius={[6, 6, 0, 0]} maxBarSize={34} />
            {isOwner && (
              <Line
                type="monotone"
                dataKey="netProfit"
                stroke="#5C4033"
                strokeWidth={2.5}
                dot={{ r: 3.5, fill: '#5C4033' }}
              />
            )}
          </ComposedChart>
        ) : chartStyle === 'line' ? (
          <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#F3E5DC" vertical={false} />
            <XAxis dataKey="dateLabel" tick={{ fontSize: 11, fill: '#63534B' }} axisLine={false} tickLine={false} />
            <YAxis
              tickFormatter={(v) => formatCompactNaira(Number(v))}
              tick={{ fontSize: 11, fill: '#63534B' }}
              axisLine={false}
              tickLine={false}
              width={58}
            />
            <Tooltip content={<RichSalesTooltip isOwner={isOwner} />} />
            <Line
              type="monotone"
              dataKey="sales"
              stroke="#E07D50"
              strokeWidth={2.5}
              dot={{ r: 3.5, fill: '#E07D50' }}
            />
            {isOwner && (
              <Line
                type="monotone"
                dataKey="netProfit"
                stroke="#5C4033"
                strokeWidth={2}
                dot={{ r: 3, fill: '#5C4033' }}
              />
            )}
          </LineChart>
        ) : (
          <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="salesGradShared" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#F4A27A" stopOpacity={0.45} />
                <stop offset="100%" stopColor="#F4A27A" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#F3E5DC" vertical={false} />
            <XAxis dataKey="dateLabel" tick={{ fontSize: 11, fill: '#63534B' }} axisLine={false} tickLine={false} />
            <YAxis
              tickFormatter={(v) => formatCompactNaira(Number(v))}
              tick={{ fontSize: 11, fill: '#63534B' }}
              axisLine={false}
              tickLine={false}
              width={58}
            />
            <Tooltip content={<RichSalesTooltip isOwner={isOwner} />} />
            <Area
              type="monotone"
              dataKey="sales"
              stroke="#E07D50"
              strokeWidth={2.5}
              fill="url(#salesGradShared)"
              dot={showDots ? { r: 5, fill: '#E07D50' } : false}
            />
            {isOwner && (
              <Area
                type="monotone"
                dataKey="netProfit"
                stroke="#5C4033"
                strokeWidth={2}
                fillOpacity={0}
                dot={showDots ? { r: 4, fill: '#5C4033' } : false}
              />
            )}
          </AreaChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

function SectionDonut({
  data,
  compact = false,
  selectedSection,
  onSelectSection,
}: {
  data: DashboardViewData['sectionDonutData'];
  compact?: boolean;
  selectedSection?: string | null;
  onSelectSection?: (name: string | null) => void;
}) {
  if (data.length === 0) {
    const emptyRing = [{ name: 'No sales yet', value: 1 }];
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-2 min-h-[180px]">
        <div className={`relative ${compact ? 'h-[145px]' : 'h-[175px]'} w-full`}>
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={emptyRing}
                dataKey="value"
                nameKey="name"
                innerRadius={compact ? 40 : 50}
                outerRadius={compact ? 62 : 76}
                stroke="none"
                isAnimationActive={false}
              >
                <Cell fill="#F5E8DF" />
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
            <span className="text-sm font-bold text-[#1A1614] tabular-nums">₦0</span>
            <span className="text-[11px] text-[#8A766C]">No sales yet</span>
          </div>
        </div>
        <p className="text-[11px] text-[#63534B] text-center">
          Breakdown fills in after your first sale or import.
        </p>
      </div>
    );
  }

  const total = data.reduce((s, i) => s + i.value, 0);
  const activeItem = selectedSection ? data.find((d) => d.name === selectedSection) : null;
  const interactive = Boolean(onSelectSection);

  const toggle = (name: string) => {
    if (!onSelectSection) return;
    onSelectSection(selectedSection === name ? null : name);
  };

  return (
    <div className="flex-1 flex flex-col justify-between gap-3">
      <div className={`relative ${compact ? 'h-[145px]' : 'h-[175px]'}`}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              innerRadius={compact ? 40 : 50}
              outerRadius={compact ? 64 : 76}
              paddingAngle={2}
              onClick={interactive ? (entry: { name?: string }) => entry?.name && toggle(entry.name) : undefined}
              className={interactive ? 'cursor-pointer focus:outline-none' : undefined}
            >
              {data.map((entry, idx) => {
                const dimmed = Boolean(selectedSection && selectedSection !== entry.name);
                return (
                  <Cell
                    key={entry.name}
                    fill={DONUT_COLORS[idx % DONUT_COLORS.length]}
                    fillOpacity={dimmed ? 0.28 : 1}
                    stroke={selectedSection === entry.name ? '#1A1614' : '#FFFFFF'}
                    strokeWidth={selectedSection === entry.name ? 2 : 1}
                  />
                );
              })}
            </Pie>
            <Tooltip formatter={(val: unknown) => formatNaira(Number(val))} />
          </PieChart>
        </ResponsiveContainer>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none px-4 text-center">
          <span className="text-xs font-bold text-[#1A1614] tabular-nums truncate max-w-[82px]">
            {formatCompactNaira(activeItem ? activeItem.value : total)}
          </span>
          <span className="text-[10px] text-[#63534B] truncate max-w-[82px]">
            {activeItem ? `${((activeItem.value / Math.max(1, total)) * 100).toFixed(0)}% share` : 'Total sales'}
          </span>
        </div>
      </div>
      <div className="space-y-1">
        {data.slice(0, compact ? 4 : 5).map((item, idx) => {
          const isSelected = selectedSection === item.name;
          const dimmed = Boolean(selectedSection && !isSelected);
          return (
            <button
              key={item.name}
              type="button"
              disabled={!interactive}
              onClick={() => toggle(item.name)}
              className={`w-full flex items-center justify-between text-xs gap-2 px-2 py-1 rounded-lg transition-colors text-left ${
                isSelected ? 'bg-[#FFF4EC]' : interactive ? 'hover:bg-[#FFFBF8]' : ''
              } ${dimmed ? 'opacity-45' : 'opacity-100'}`}
            >
              <span className="inline-flex items-center gap-2 text-[#5C4D46] truncate">
                <span
                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                  style={{ backgroundColor: DONUT_COLORS[idx % DONUT_COLORS.length] }}
                />
                <span className={isSelected ? 'font-bold text-[#1A1614] truncate' : 'truncate'}>
                  {item.name}
                </span>
              </span>
              <span className="font-semibold text-[#1A1614] tabular-nums whitespace-nowrap">
                {formatNaira(item.value)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SalesGoalRing({
  period,
  currentSales,
}: {
  period: PeriodMode;
  currentSales: number;
}) {
  const storageKey = `mpharm_sales_goal_${period}`;
  const [goal, setGoal] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem(storageKey));
      return Number.isFinite(saved) && saved > 0 ? saved : 0;
    } catch {
      return 0;
    }
  });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem(storageKey));
      setGoal(Number.isFinite(saved) && saved > 0 ? saved : 0);
    } catch {
      setGoal(0);
    }
    setEditing(false);
  }, [storageKey]);

  const pct = goal > 0 ? Math.min(100, (currentSales / goal) * 100) : 0;
  const hitGoal = goal > 0 && currentSales >= goal;
  const radius = 28;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - pct / 100);

  const saveGoal = () => {
    const parsed = Number(draft.replace(/[^0-9.]/g, ''));
    const valid = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    setGoal(valid);
    try {
      if (valid > 0) window.localStorage.setItem(storageKey, String(valid));
      else window.localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
    setEditing(false);
  };

  return (
    <div className="relative flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-[#FFF8F3] border border-[#F0E1D6]">
      <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
        <svg viewBox="0 0 72 72" className="w-16 h-16 -rotate-90">
          <circle cx="36" cy="36" r={radius} fill="none" stroke="#F0DFD3" strokeWidth="6.5" />
          <circle
            cx="36"
            cy="36"
            r={radius}
            fill="none"
            stroke={hitGoal ? '#15803D' : '#F4A27A'}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            className="transition-all duration-700 ease-out"
          />
        </svg>
        <span className="absolute text-xs font-bold text-[#1A1614] tabular-nums">
          {goal > 0 ? `${Math.round(pct)}%` : '—'}
        </span>
        {hitGoal && (
          <Sparkles className="w-4 h-4 text-[#D97706] absolute -top-0.5 -right-0.5 goal-sparkle" />
        )}
      </div>

      <div className="min-w-0">
        <p className="text-[11px] font-semibold text-[#63534B] inline-flex items-center gap-1">
          <Target className="w-3 h-3 text-[#C4663A]" />
          {period === 'day' ? 'Daily' : period === 'week' ? 'Weekly' : 'Monthly'} goal
        </p>
        {!editing ? (
          <div className="mt-0.5">
            <p className="text-sm font-bold text-[#1A1614] tabular-nums">
              {goal > 0 ? formatCompactNaira(goal) : 'Not set'}
            </p>
            <button
              type="button"
              onClick={() => {
                setDraft(goal > 0 ? String(goal) : '');
                setEditing(true);
              }}
              className="text-[11px] font-semibold text-[#C4663A] hover:underline"
            >
              {hitGoal ? 'Goal hit! Edit target' : goal > 0 ? 'Edit target' : 'Set target'}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 mt-1">
            <input
              type="number"
              min={0}
              placeholder="₦ target"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveGoal();
                if (e.key === 'Escape') setEditing(false);
              }}
              className="w-24 px-2 py-1 text-xs rounded-lg bg-white border border-[#DFC7B8] text-[#1A1614] focus:outline-none focus:border-[#D98256] tabular-nums"
              autoFocus
            />
            <button
              type="button"
              onClick={saveGoal}
              className="px-2 py-1 rounded-lg bg-[#F4A27A] text-[#1A1614] text-[11px] font-semibold hover:bg-[#EC9165]"
            >
              Save
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

type PriorityDrawerKind = 'expired' | 'expiring15' | 'lowStock' | 'approvals' | null;

function PriorityPreviewDrawer({
  kind,
  data,
  onClose,
}: {
  kind: PriorityDrawerKind;
  data: DashboardViewData;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!kind) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [kind, onClose]);

  if (!kind) return null;

  const config =
    kind === 'expired'
      ? {
          title: 'Expired batches',
          subtitle: 'Blocked at checkout — remove from shelves and record write-off.',
          ctaLabel: 'Open Expiry page',
          target: 'expiry' as NavPage,
        }
      : kind === 'expiring15'
        ? {
            title: 'Expiring within 15 days',
            subtitle: 'Prioritize selling these earliest-expiring batches first.',
            ctaLabel: 'View all expiry alerts',
            target: 'expiry' as NavPage,
          }
        : kind === 'lowStock'
          ? {
              title: 'Low stock items',
              subtitle: 'Products currently at or below their minimum stock level.',
              ctaLabel: 'Open Reorder Planner',
              target: 'reorder' as NavPage,
            }
          : {
              title: 'Pending price approvals',
              subtitle: 'Owner approval required before any selling price changes.',
              ctaLabel: 'Review on Pricing page',
              target: 'pricing' as NavPage,
            };

  return (
    <div className="fixed inset-0 z-50 flex justify-end no-print">
      <button
        type="button"
        aria-label="Close preview drawer"
        onClick={onClose}
        className="absolute inset-0 bg-[#1A1614]/30 backdrop-blur-[1px]"
      />
      <aside className="drawer-slide-in relative z-10 w-full max-w-md bg-white h-full shadow-[-12px_0_40px_-10px_rgba(74,39,22,0.22)] flex flex-col">
        <div className="px-6 py-5 border-b border-[#EFE0D6] bg-[#FFF8F3] flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-[#1A1614]">{config.title}</h3>
            <p className="text-xs text-[#63534B] mt-0.5">{config.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="p-1.5 rounded-lg text-[#63534B] hover:bg-[#FFE5D4]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto peach-scroll p-5 divide-y divide-[#F4E8DF]">
          {(kind === 'expired' || kind === 'expiring15') && (() => {
            const list = kind === 'expired' ? data.expiredAlerts : data.expiring15Alerts;
            if (list.length === 0) {
              return <p className="text-sm text-[#63534B] py-8 text-center">All clear — nothing in this window.</p>;
            }
            return list.slice(0, 30).map((item) => (
              <div key={item.batch.batchId} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#1A1614] truncate">{item.batch.productName}</p>
                  <p className="text-xs text-[#63534B] tabular-nums">
                    Batch {item.batch.batchNo} · {item.batch.quantity} left · {formatDateLong(item.batch.expiry)}
                  </p>
                </div>
                <StatusLabel
                  tone={kind === 'expired' ? 'red' : 'amber'}
                  label={kind === 'expired' ? `${Math.abs(item.daysLeft)}d ago` : `${item.daysLeft}d left`}
                />
              </div>
            ));
          })()}

          {kind === 'lowStock' &&
            (data.lowStockList.length === 0 ? (
              <p className="text-sm text-[#63534B] py-8 text-center">Every product is above its minimum stock.</p>
            ) : (
              data.lowStockList.slice(0, 30).map((p) => {
                const suggestion = data.allReorders.find((r) => r.product.productId === p.productId);
                return (
                  <div key={p.productId} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#1A1614] truncate">{p.name}</p>
                      <p className="text-xs text-[#63534B] tabular-nums">
                        {p.section} · Min {p.minStock} {p.unit}
                        {suggestion
                          ? suggestion.isSlowMover
                            ? ' · Slow mover (hold)'
                            : ` · Order ${suggestion.suggestedQty}`
                          : ''}
                      </p>
                    </div>
                    <StatusLabel tone={p.quantity === 0 ? 'red' : 'amber'} label={`${p.quantity} left`} />
                  </div>
                );
              })
            ))}

          {kind === 'approvals' &&
            data.isOwner &&
            (data.pendingApprovals.length === 0 ? (
              <p className="text-sm text-[#63534B] py-8 text-center">No price suggestions waiting for approval.</p>
            ) : (
              data.pendingApprovals.slice(0, 30).map((a) => (
                <div key={a.approvalId} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#1A1614] truncate">{a.productName}</p>
                    <p className="text-xs text-[#63534B] truncate">{a.reason}</p>
                  </div>
                  <div className="text-right tabular-nums shrink-0">
                    <p className="text-xs text-[#8A766C] line-through">{formatNaira(a.currentPrice)}</p>
                    <p className="text-sm font-bold text-[#C4663A]">{formatNaira(a.suggestedPrice)}</p>
                  </div>
                </div>
              ))
            ))}
        </div>

        <div className="p-5 border-t border-[#EFE0D6] bg-white">
          <button
            type="button"
            onClick={() => {
              onClose();
              data.onNavigate(config.target);
            }}
            className="w-full py-2.5 rounded-xl bg-[#F4A27A] hover:bg-[#EC9165] text-[#1A1614] text-sm font-semibold transition-colors"
          >
            {config.ctaLabel}
          </button>
        </div>
      </aside>
    </div>
  );
}

function AttentionPanel({ data, maxItems = 5 }: { data: DashboardViewData; maxItems?: number }) {
  const { isOwner, expiredCount, lowStockList, pendingApprovals, criticalReorders, onNavigate } = data;
  const empty =
    expiredCount === 0 && lowStockList.length === 0 && (!isOwner || pendingApprovals.length === 0) && criticalReorders.length === 0;

  return (
    <div className="soft-card p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-[#1A1614]">Needs your attention</h2>
        <button
          type="button"
          onClick={() => onNavigate('expiry')}
          className="text-xs font-semibold text-[#C4663A] hover:underline"
        >
          View alerts
        </button>
      </div>
      {empty ? (
        <p className="text-sm text-[#63534B] py-4">Nothing urgent right now. You are all caught up.</p>
      ) : (
        <div className="divide-y divide-[#F4E8DF]">
          {expiredCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('expiry')}
              className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-[#FFFBF8] rounded-lg"
            >
              <div>
                <p className="text-sm font-semibold text-[#1A1614]">{expiredCount} expired batch(es) blocked</p>
                <p className="text-xs text-[#63534B]">Remove from shelves and record write-off</p>
              </div>
              <StatusLabel tone="red" label="Expired" />
            </button>
          )}
          {isOwner && pendingApprovals.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('pricing')}
              className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-[#FFFBF8] rounded-lg"
            >
              <div>
                <p className="text-sm font-semibold text-[#1A1614]">
                  {pendingApprovals.length} price suggestion(s) awaiting approval
                </p>
                <p className="text-xs text-[#63534B]">Rising supplier costs or competitor gaps</p>
              </div>
              <StatusLabel tone="amber" label="Review" />
            </button>
          )}
          {criticalReorders.slice(0, maxItems).map((r) => (
            <button
              key={r.product.productId}
              type="button"
              onClick={() => onNavigate('reorder')}
              className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-[#FFFBF8] rounded-lg"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#1A1614] truncate">{r.product.name}</p>
                <p className="text-xs text-[#63534B] truncate">{r.reason}</p>
              </div>
              <StatusLabel
                tone={r.urgency === 'critical' ? 'red' : 'amber'}
                label={r.urgency === 'critical' ? 'Urgent' : 'Low'}
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SellFirstPanel({ data, maxItems = 5 }: { data: DashboardViewData; maxItems?: number }) {
  return (
    <div className="soft-card p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-[#1A1614]">Sell these first</h2>
        <button
          type="button"
          onClick={() => data.onNavigate('expiry')}
          className="text-xs font-semibold text-[#C4663A] hover:underline"
        >
          All expiry dates
        </button>
      </div>
      {data.expiringSoonList.length === 0 ? (
        <p className="text-sm text-[#63534B] py-4">No active batches expiring within the next 30 days.</p>
      ) : (
        <div className="divide-y divide-[#F4E8DF]">
          {data.expiringSoonList.slice(0, maxItems).map((item) => (
            <div key={item.batch.batchId} className="py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#1A1614] truncate">{item.batch.productName}</p>
                <p className="text-xs text-[#63534B] tabular-nums">
                  Batch {item.batch.batchNo} · {item.batch.quantity} left · {formatDateLong(item.batch.expiry)}
                </p>
              </div>
              <StatusLabel tone={item.daysLeft <= 15 ? 'red' : 'amber'} label={`${item.daysLeft}d left`} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function TopSellersPanel({ data }: { data: DashboardViewData }) {
  return (
    <div className="soft-card p-6 space-y-4">
      <h2 className="text-base font-bold text-[#1A1614]">Top sellers</h2>
      {data.topSellers.length === 0 ? (
        <p className="text-sm text-[#63534B] py-4">Top-selling items appear once sales are recorded or imported.</p>
      ) : (
        <div className="divide-y divide-[#F4E8DF]">
          {data.topSellers.map((p, idx) => (
            <div key={p.productId} className="py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="text-xs font-bold text-[#8A766C] w-5 tabular-nums">0{idx + 1}.</span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#1A1614] truncate">{p.name}</p>
                  <p className="text-xs text-[#63534B]">{p.section}</p>
                </div>
              </div>
              <span className="text-sm font-bold text-[#1A1614] tabular-nums whitespace-nowrap">
                {formatNumber(p.totalSoldQty ?? 0)} sold
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SlowMoversPanel({ data }: { data: DashboardViewData }) {
  return (
    <div className="soft-card p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-[#1A1614]">Slow movers (do not over-order)</h2>
        <button
          type="button"
          onClick={() => data.onNavigate('reorder')}
          className="text-xs font-semibold text-[#C4663A] hover:underline"
        >
          Reorder list
        </button>
      </div>
      {data.slowMovers.length === 0 ? (
        <p className="text-sm text-[#63534B] py-4">No slow-moving stock detected right now.</p>
      ) : (
        <div className="divide-y divide-[#F4E8DF]">
          {data.slowMovers.map((p) => (
            <div key={p.productId} className="py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#1A1614] truncate">{p.name}</p>
                <p className="text-xs text-[#63534B] tabular-nums">
                  {p.quantity} in stock · {p.totalSoldQty ?? 0} sold recently
                </p>
              </div>
              <StatusLabel tone="amber" label="Slow mover" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ReorderNowPanel({ data, maxItems = 5 }: { data: DashboardViewData; maxItems?: number }) {
  const { isOwner, allReorders, reorderUnitCosts, estimatedReorderBudget, onNavigate } = data;
  const activeReorders = allReorders.filter((r) => !r.isSlowMover && r.suggestedQty > 0);

  return (
    <div className="soft-card p-6 space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-[#1A1614]">Reorder now</h2>
          <p className="text-xs text-[#63534B] mt-0.5">
            Recommended qty from stock on hand, past sales pace &amp; lead time
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('reorder')}
          className="text-xs font-semibold text-[#C4663A] hover:underline shrink-0"
        >
          Open planner
        </button>
      </div>

      {activeReorders.length === 0 ? (
        <p className="text-sm text-[#63534B] py-4">No urgent reorders right now.</p>
      ) : (
        <div className="divide-y divide-[#F4E8DF]">
          {activeReorders.slice(0, maxItems).map((r) => {
            const unitCost = isOwner ? reorderUnitCosts[r.product.productId] ?? 0 : 0;
            const estCost = unitCost > 0 ? unitCost * r.suggestedQty : 0;
            const runOutText =
              r.avgDailySales > 0 && r.daysUntilStockout !== null
                ? r.daysUntilStockout <= 0
                  ? 'out now'
                  : `~${r.daysUntilStockout}d left`
                : `${r.deliveryDays}d delivery`;
            const salesRateText =
              r.avgDailySales > 0 ? `${r.avgDailySales.toFixed(1)}/day` : 'low history';

            return (
              <div key={r.product.productId} className="py-3 flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-semibold text-[#1A1614] truncate">{r.product.name}</p>
                  <p className="text-xs text-[#63534B] tabular-nums">
                    Have {r.product.quantity} · Sells {salesRateText} · {runOutText}
                  </p>
                  <p className="text-xs font-semibold text-[#1A1614] tabular-nums">
                    Buy <span className="text-[#C4663A]">{formatNumber(r.suggestedQty)}</span>{' '}
                    {r.product.unit || 'units'}
                    <span className="font-normal text-[#8A766C]"> ({r.deliveryDays + 30}d cover)</span>
                    {isOwner && estCost > 0 && (
                      <span className="text-[#5C4D46]"> · est. {formatNaira(estCost)}</span>
                    )}
                  </p>
                </div>
                <div className="shrink-0 pt-0.5">
                  <StatusLabel
                    tone={r.urgency === 'critical' ? 'red' : 'amber'}
                    label={r.urgency === 'critical' ? 'Urgent' : r.urgency === 'soon' ? 'Soon' : 'Watch'}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {isOwner && estimatedReorderBudget > 0 && (
        <div className="pt-2.5 border-t border-[#F4E8DF] flex items-center justify-between text-xs tabular-nums">
          <span className="text-[#63534B]">Est. budget ({activeReorders.length} active item(s))</span>
          <span className="font-bold text-[#1A1614]">{formatNaira(estimatedReorderBudget)}</span>
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 1. EXECUTIVE OVERVIEW
// =========================================================================
export function ExecutiveDashboardView({ data }: { data: DashboardViewData }) {
  const { isOwner, period, loading, displaySales, displayItems, salesChange, profitChange, ownerTotals } = data;
  return (
    <div className="space-y-6">
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="soft-card p-6 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#63534B]">
                Sales ({period === 'day' ? 'Today' : period === 'week' ? '7 days' : '30 days'})
              </span>
              <MiniSparkline data={data.chartSeries} dataKey="sales" stroke="#E07D50" />
            </div>
            <p className="text-2xl sm:text-[26px] font-bold text-[#1A1614] tabular-nums tracking-tight">
              {formatNaira(displaySales)}
            </p>
            <div className="flex flex-col gap-0.5">
              <DeltaLabel delta={salesChange} period={period} />
              {isOwner && (
                <span className="text-[11px] text-[#63534B] tabular-nums">
                  COGS {formatCompactNaira(ownerTotals.cogs)}
                </span>
              )}
            </div>
          </div>

          {isOwner ? (
            <div className="soft-card p-6 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#63534B]">
                  Net profit ({period === 'day' ? 'Today' : period === 'week' ? '7 days' : '30 days'})
                </span>
                <MiniSparkline data={data.chartSeries} dataKey="netProfit" stroke="#5C4033" />
              </div>
              <p className="text-2xl sm:text-[26px] font-bold text-[#1A1614] tabular-nums tracking-tight">
                {formatNaira(ownerTotals.netProfit)}
              </p>
              <div className="flex flex-col gap-0.5">
                <DeltaLabel delta={profitChange} period={period} />
                <span className="text-[11px] text-[#63534B] tabular-nums">
                  Gross {formatCompactNaira(ownerTotals.grossProfit)} · Exp {formatCompactNaira(ownerTotals.expenses)} · Write-offs {formatCompactNaira(ownerTotals.writeOffs)}
                </span>
              </div>
            </div>
          ) : (
            <div className="soft-card p-6 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#63534B]">Items sold</span>
                <ShoppingBag className="w-4 h-4 text-[#C4663A]" />
              </div>
              <p className="text-2xl sm:text-[26px] font-bold text-[#1A1614] tabular-nums tracking-tight">
                {formatNumber(displayItems)}
              </p>
              <span className="text-xs text-[#63534B]">Units sold this {period}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => data.onNavigate('reorder')}
            className="soft-card p-6 space-y-2 text-left hover:-translate-y-0.5 transition-transform"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#63534B]">Low stock items</span>
              <Package className="w-4 h-4 text-[#C4663A]" />
            </div>
            <p className="text-2xl sm:text-[26px] font-bold text-[#1A1614] tabular-nums tracking-tight">
              {formatNumber(data.lowStockList.length)}
            </p>
            <StatusLabel
              tone={data.lowStockList.length > 0 ? 'amber' : 'green'}
              label={data.lowStockList.length > 0 ? 'Needs reorder review' : 'Stock healthy'}
            />
          </button>

          <button
            type="button"
            onClick={() => data.onNavigate('expiry')}
            className="soft-card p-6 space-y-2 text-left hover:-translate-y-0.5 transition-transform"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#63534B]">Expiring soon (≤30d)</span>
              <Clock className="w-4 h-4 text-[#C4663A]" />
            </div>
            <p className="text-2xl sm:text-[26px] font-bold text-[#1A1614] tabular-nums tracking-tight">
              {formatNumber(data.expiringSoonList.length)}
            </p>
            <StatusLabel
              tone={data.expiredCount > 0 ? 'red' : data.expiringSoonList.length > 0 ? 'amber' : 'green'}
              label={
                data.expiredCount > 0
                  ? `${data.expiredCount} expired batch(es)`
                  : data.expiringSoonList.length > 0
                    ? 'Sell first'
                    : 'All clear'
              }
            />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[1.6fr_1fr] gap-5">
        <div className="soft-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
            <div>
              <h2 className="text-base font-bold text-[#1A1614]">
                {isOwner ? 'Sales & net profit trend' : 'Sales trend'}
              </h2>
              <p className="text-xs text-[#63534B]">
                {data.usingHistoricalNote
                  ? 'Showing latest available recorded dates from daily summaries'
                  : `Daily summary view (${period})`}
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs font-medium text-[#5C4D46]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#F4A27A]" />
                Sales
              </span>
              {isOwner && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#5C4033]" />
                  Net profit
                </span>
              )}
            </div>
          </div>
          <SalesTrendChart data={data.chartSeries} isOwner={isOwner} />
        </div>

        <div className="soft-card p-6 flex flex-col">
          <h2 className="text-base font-bold text-[#1A1614] mb-1">Sales by section</h2>
          <p className="text-xs text-[#63534B] mb-4">Share of revenue across store sections</p>
          <SectionDonut data={data.sectionDonutData} />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <AttentionPanel data={data} />
        <SellFirstPanel data={data} />
        <TopSellersPanel data={data} />
        <SlowMoversPanel data={data} />
      </div>
    </div>
  );
}

// =========================================================================
// 2. ACTION-FIRST COMMAND CENTER
// =========================================================================
export function CommandDashboardView({ data }: { data: DashboardViewData }) {
  const { isOwner, loading, period, onNavigate } = data;
  const activeReorders = data.allReorders.filter((r) => !r.isSlowMover);

  return (
    <div className="space-y-6">
      {/* Priority Strip */}
      <div>
        <p className="text-xs font-semibold text-[#63534B] mb-3">Today's priority strip</p>
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <button
              type="button"
              onClick={() => onNavigate('expiry')}
              className="soft-card p-5 flex items-center justify-between gap-3 text-left hover:-translate-y-0.5 transition-transform"
            >
              <div className="flex items-center gap-3.5">
                <span className="w-11 h-11 rounded-xl bg-[#FEE2E2] text-[#B91C1C] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </span>
                <div>
                  <p className="text-2xl font-bold text-[#1A1614] tabular-nums leading-none">
                    {formatNumber(data.expiredCount)}
                  </p>
                  <p className="text-xs font-semibold text-[#63534B] mt-1">Expired batches</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#8A766C] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('expiry')}
              className="soft-card p-5 flex items-center justify-between gap-3 text-left hover:-translate-y-0.5 transition-transform"
            >
              <div className="flex items-center gap-3.5">
                <span className="w-11 h-11 rounded-xl bg-[#FEF3C7] text-[#B45309] flex items-center justify-center shrink-0">
                  <Clock className="w-5 h-5" />
                </span>
                <div>
                  <p className="text-2xl font-bold text-[#1A1614] tabular-nums leading-none">
                    {formatNumber(data.expiring15Count)}
                  </p>
                  <p className="text-xs font-semibold text-[#63534B] mt-1">Expiring ≤ 15 days</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#8A766C] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('reorder')}
              className="soft-card p-5 flex items-center justify-between gap-3 text-left hover:-translate-y-0.5 transition-transform"
            >
              <div className="flex items-center gap-3.5">
                <span className="w-11 h-11 rounded-xl bg-[#FEF3C7] text-[#B45309] flex items-center justify-center shrink-0">
                  <Package className="w-5 h-5" />
                </span>
                <div>
                  <p className="text-2xl font-bold text-[#1A1614] tabular-nums leading-none">
                    {formatNumber(data.lowStockList.length)}
                  </p>
                  <p className="text-xs font-semibold text-[#63534B] mt-1">Low stock items</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#8A766C] shrink-0" />
            </button>

            {isOwner ? (
              <button
                type="button"
                onClick={() => onNavigate('pricing')}
                className="soft-card p-5 flex items-center justify-between gap-3 text-left hover:-translate-y-0.5 transition-transform"
              >
                <div className="flex items-center gap-3.5">
                  <span className="w-11 h-11 rounded-xl bg-[#FFE5D4] text-[#C4663A] flex items-center justify-center shrink-0">
                    <Tag className="w-5 h-5" />
                  </span>
                  <div>
                    <p className="text-2xl font-bold text-[#1A1614] tabular-nums leading-none">
                      {formatNumber(data.pendingApprovals.length)}
                    </p>
                    <p className="text-xs font-semibold text-[#63534B] mt-1">Price approvals</p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#8A766C] shrink-0" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('sales')}
                className="soft-card p-5 flex items-center justify-between gap-3 text-left hover:-translate-y-0.5 transition-transform"
              >
                <div className="flex items-center gap-3.5">
                  <span className="w-11 h-11 rounded-xl bg-[#FFE5D4] text-[#C4663A] flex items-center justify-center shrink-0">
                    <ShoppingBag className="w-5 h-5" />
                  </span>
                  <div>
                    <p className="text-2xl font-bold text-[#1A1614] tabular-nums leading-none">
                      {formatNumber(data.displayItems)}
                    </p>
                    <p className="text-xs font-semibold text-[#63534B] mt-1">Units sold ({period})</p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#8A766C] shrink-0" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Combined Metrics + Compact Trend */}
      <div className="soft-card p-6 grid grid-cols-1 lg:grid-cols-[1fr_1.6fr] gap-6 items-center">
        <div className="grid grid-cols-2 gap-6 lg:border-r lg:border-[#EFE0D6] lg:pr-6">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[#63534B]">Sales ({period})</p>
            <p className="text-2xl sm:text-3xl font-bold text-[#1A1614] tabular-nums tracking-tight">
              {formatCompactNaira(data.displaySales)}
            </p>
            <DeltaLabel delta={data.salesChange} period={period} />
          </div>
          {isOwner ? (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[#63534B]">Net profit ({period})</p>
              <p className="text-2xl sm:text-3xl font-bold text-[#1A1614] tabular-nums tracking-tight">
                {formatCompactNaira(data.ownerTotals.netProfit)}
              </p>
              <DeltaLabel delta={data.profitChange} period={period} />
            </div>
          ) : (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[#63534B]">Items sold</p>
              <p className="text-2xl sm:text-3xl font-bold text-[#1A1614] tabular-nums tracking-tight">
                {formatNumber(data.displayItems)}
              </p>
              <span className="text-xs text-[#63534B]">Units sold</span>
            </div>
          )}
        </div>
        <SalesTrendChart data={data.chartSeries} isOwner={isOwner} height={180} />
      </div>

      {/* 3 Watchlists */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <ReorderNowPanel data={data} maxItems={5} />
        <SlowMoversPanel data={data} />
        <TopSellersPanel data={data} />
      </div>
    </div>
  );
}

// =========================================================================
// 3. PROFIT & FINANCIAL LEDGER
// =========================================================================
export function LedgerDashboardView({ data }: { data: DashboardViewData }) {
  const { isOwner, ownerTotals, period, onNavigate } = data;

  // Build waterfall chart using transparent base + value bar (owner only)
  const grossBase = Math.max(0, Math.min(ownerTotals.grossProfit, ownerTotals.sales));
  const afterExp = Math.max(0, grossBase - ownerTotals.expenses);
  const netBase = Math.max(0, ownerTotals.netProfit);

  const waterfallData = [
    { name: 'Sales', base: 0, value: Math.max(0, ownerTotals.sales), raw: ownerTotals.sales, color: '#1A1614' },
    { name: 'COGS', base: grossBase, value: Math.max(0, ownerTotals.cogs), raw: -ownerTotals.cogs, color: '#63534B' },
    { name: 'Gross profit', base: 0, value: Math.max(0, ownerTotals.grossProfit), raw: ownerTotals.grossProfit, color: '#3F3029' },
    { name: 'Expenses', base: afterExp, value: Math.max(0, ownerTotals.expenses), raw: -ownerTotals.expenses, color: '#F4A27A' },
    { name: 'Write-offs', base: netBase, value: Math.max(0, ownerTotals.writeOffs), raw: -ownerTotals.writeOffs, color: '#DC2626' },
    { name: 'Net profit', base: 0, value: Math.max(0, ownerTotals.netProfit), raw: ownerTotals.netProfit, color: '#E07D50' },
  ];

  const hasFinancialData = ownerTotals.sales > 0 || ownerTotals.expenses > 0 || ownerTotals.writeOffs > 0;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1fr_290px] gap-5 items-start">
      <div className="space-y-5">
        {isOwner ? (
          <div className="soft-card p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#1A1614]">Profit waterfall breakdown</h2>
                <p className="text-xs text-[#63534B]">
                  Sales − COGS = Gross profit − Expenses − Write-offs = Net profit ({period})
                </p>
              </div>
              <span className="text-lg font-bold text-[#1A1614] tabular-nums">
                Net {formatNaira(ownerTotals.netProfit)}
              </span>
            </div>

            {!hasFinancialData ? (
              <div className="h-[220px] flex items-center justify-center text-sm text-[#63534B] text-center">
                No sales or expense records for this period yet.
              </div>
            ) : (
              <div className="h-[240px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={waterfallData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F3E5DC" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#5C4D46' }} axisLine={false} tickLine={false} />
                    <YAxis
                      tickFormatter={(v) => formatCompactNaira(Number(v))}
                      tick={{ fontSize: 11, fill: '#63534B' }}
                      axisLine={false}
                      tickLine={false}
                      width={58}
                    />
                    <Tooltip
                      formatter={(_val: unknown, _name: unknown, props: { payload?: { raw?: number; name?: string } }) => [
                        formatNaira(Math.abs(props?.payload?.raw ?? 0)),
                        props?.payload?.name ?? '',
                      ]}
                      contentStyle={{ borderRadius: '12px', border: '1px solid #EFE0D6', fontSize: '12px' }}
                    />
                    <Bar dataKey="base" stackId="wf" fill="transparent" />
                    <Bar dataKey="value" stackId="wf" radius={[6, 6, 6, 6]} maxBarSize={54}>
                      {waterfallData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-2 border-t border-[#F4E8DF]">
              {waterfallData.map((item) => (
                <div key={item.name} className="space-y-0.5">
                  <p className="text-[11px] text-[#63534B]">{item.name}</p>
                  <p className="text-sm font-bold text-[#1A1614] tabular-nums">
                    {item.raw < 0 ? `-${formatCompactNaira(Math.abs(item.raw))}` : formatCompactNaira(item.raw)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="soft-card p-6 grid grid-cols-2 gap-6">
            <div>
              <p className="text-xs font-semibold text-[#63534B]">Sales ({period})</p>
              <p className="text-3xl font-bold text-[#1A1614] tabular-nums mt-1">{formatNaira(data.displaySales)}</p>
              <DeltaLabel delta={data.salesChange} period={period} />
            </div>
            <div>
              <p className="text-xs font-semibold text-[#63534B]">Items sold ({period})</p>
              <p className="text-3xl font-bold text-[#1A1614] tabular-nums mt-1">{formatNumber(data.displayItems)}</p>
              <span className="text-xs text-[#63534B]">Units recorded</span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[1.3fr_1fr] gap-5">
          <div className="soft-card p-6 space-y-3">
            <h2 className="text-base font-bold text-[#1A1614]">
              {isOwner ? 'Profit & sales trend' : 'Sales trend'}
            </h2>
            <SalesTrendChart data={data.chartSeries} isOwner={isOwner} height={220} barCombo />
          </div>

          <div className="soft-card p-6 flex flex-col">
            <h2 className="text-base font-bold text-[#1A1614] mb-1">
              {isOwner ? 'Section margin rankings' : 'Sales by section'}
            </h2>
            <p className="text-xs text-[#63534B] mb-4">
              {isOwner ? 'Gross margin share by store section' : 'Share of sales by section'}
            </p>
            {isOwner ? (
              data.sectionMargins.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-sm text-[#63534B] text-center min-h-[160px]">
                  Section margins appear once costed sales exist.
                </div>
              ) : (
                <div className="space-y-3">
                  {data.sectionMargins.slice(0, 5).map((sec, idx) => (
                    <div key={sec.name} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-semibold text-[#1A1614] truncate">
                          {idx + 1}. {sec.name}
                        </span>
                        <span className="font-bold text-[#5C4D46] tabular-nums whitespace-nowrap">
                          {formatPct(sec.marginPct)}
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-[#F5E8DF] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#F4A27A]"
                          style={{ width: `${Math.max(4, Math.min(100, sec.marginPct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <SectionDonut data={data.sectionDonutData} compact />
            )}
          </div>
        </div>
      </div>

      {/* Right Alert Rail */}
      <aside className="soft-card p-5 space-y-4">
        <h2 className="text-base font-bold text-[#1A1614]">Stock & expiry alerts</h2>
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => onNavigate('expiry')}
            className="w-full p-3.5 rounded-xl bg-[#FFF8F3] hover:bg-[#FFE5D4] transition-colors text-left space-y-1"
          >
            <StatusLabel tone={data.expiredCount > 0 ? 'red' : 'green'} label={data.expiredCount > 0 ? 'Expired' : 'Clear'} />
            <p className="text-sm font-bold text-[#1A1614] tabular-nums">{data.expiredCount} expired batch(es)</p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('expiry')}
            className="w-full p-3.5 rounded-xl bg-[#FFF8F3] hover:bg-[#FFE5D4] transition-colors text-left space-y-1"
          >
            <StatusLabel
              tone={data.expiringSoonList.length > 0 ? 'amber' : 'green'}
              label={data.expiringSoonList.length > 0 ? 'Sell first' : 'Healthy'}
            />
            <p className="text-sm font-bold text-[#1A1614] tabular-nums">{data.expiringSoonList.length} expiring ≤ 30d</p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('reorder')}
            className="w-full p-3.5 rounded-xl bg-[#FFF8F3] hover:bg-[#FFE5D4] transition-colors text-left space-y-1"
          >
            <StatusLabel
              tone={data.lowStockList.length > 0 ? 'amber' : 'green'}
              label={data.lowStockList.length > 0 ? 'Low stock' : 'Stocked'}
            />
            <p className="text-sm font-bold text-[#1A1614] tabular-nums">{data.lowStockList.length} low stock items</p>
          </button>

          {isOwner && (
            <button
              type="button"
              onClick={() => onNavigate('pricing')}
              className="w-full p-3.5 rounded-xl bg-[#FFF8F3] hover:bg-[#FFE5D4] transition-colors text-left space-y-1"
            >
              <StatusLabel
                tone={data.pendingApprovals.length > 0 ? 'amber' : 'green'}
                label={data.pendingApprovals.length > 0 ? 'Pending' : 'Aligned'}
              />
              <p className="text-sm font-bold text-[#1A1614] tabular-nums">
                {data.pendingApprovals.length} price approvals
              </p>
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => onNavigate(isOwner ? 'reports' : 'inventory')}
          className="w-full py-2.5 rounded-xl bg-[#F4A27A] text-[#1A1614] text-xs font-semibold hover:bg-[#EC9165] transition-colors"
        >
          {isOwner ? 'Open full reports' : 'View inventory'}
        </button>
      </aside>
    </div>
  );
}

// =========================================================================
// 4. COMPACT BENTO GRID
// =========================================================================
export function BentoDashboardView({ data }: { data: DashboardViewData }) {
  const { isOwner, ownerTotals, period, onNavigate, expiryBuckets } = data;
  const timelineRows = [
    { label: 'Expired', count: expiryBuckets.expired, tone: 'red' as const },
    { label: '1 day', count: expiryBuckets.d1, tone: 'red' as const },
    { label: '15 days', count: expiryBuckets.d15, tone: 'amber' as const },
    { label: '30 days', count: expiryBuckets.d30, tone: 'amber' as const },
    { label: '60 days', count: expiryBuckets.d60, tone: 'neutral' as const },
    { label: '90 days', count: expiryBuckets.d90, tone: 'neutral' as const },
  ];

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
      {/* Sales & Net Profit tile */}
      <div className="soft-card p-5 flex flex-col justify-between gap-3">
        <div className="space-y-2">
          <p className="text-sm font-bold text-[#1A1614]">{isOwner ? 'Sales & net profit' : 'Sales snapshot'}</p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-[11px] text-[#63534B]">Sales ({period})</p>
              <p className="text-lg font-bold text-[#1A1614] tabular-nums">{formatCompactNaira(data.displaySales)}</p>
            </div>
            {isOwner ? (
              <div>
                <p className="text-[11px] text-[#63534B]">Net profit</p>
                <p className="text-lg font-bold text-[#1A1614] tabular-nums">{formatCompactNaira(ownerTotals.netProfit)}</p>
              </div>
            ) : (
              <div>
                <p className="text-[11px] text-[#63534B]">Items sold</p>
                <p className="text-lg font-bold text-[#1A1614] tabular-nums">{formatNumber(data.displayItems)}</p>
              </div>
            )}
          </div>
        </div>
        <SalesTrendChart data={data.chartSeries} isOwner={isOwner} height={115} />
      </div>

      {/* Tall Expiry Timeline tile */}
      <div className="soft-card p-5 flex flex-col justify-between gap-3 md:row-span-2">
        <div>
          <h2 className="text-sm font-bold text-[#1A1614] mb-3">Expiry timeline</h2>
          <div className="space-y-2.5">
            {timelineRows.map((row) => (
              <div
                key={row.label}
                className={`flex items-center justify-between px-3 py-2.5 rounded-xl ${
                  row.tone === 'red' && row.count > 0 ? 'bg-[#FEE2E2]/60' : 'bg-[#FFF8F3]'
                }`}
              >
                <StatusLabel tone={row.count > 0 ? row.tone : 'green'} label={row.label} />
                <span className="text-sm font-bold text-[#1A1614] tabular-nums">{row.count}</span>
              </div>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('expiry')}
          className="w-full py-2 rounded-xl border border-[#E6D2C5] text-xs font-semibold text-[#1A1614] hover:bg-[#FFF4EC] transition-colors"
        >
          View all expiry dates
        </button>
      </div>

      {/* Section Donut tile */}
      <div className="soft-card p-5 flex flex-col">
        <h2 className="text-sm font-bold text-[#1A1614] mb-2">Sales by section</h2>
        <SectionDonut data={data.sectionDonutData} compact />
      </div>

      {/* Reorder Budget / Low Stock tile */}
      <div className="soft-card p-5 flex flex-col justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-[#1A1614]">{isOwner ? 'Reorder budget' : 'Reorder status'}</p>
          <p className="text-2xl font-bold text-[#1A1614] tabular-nums mt-2">
            {isOwner ? formatNaira(data.estimatedReorderBudget) : `${data.allReorders.filter((r) => !r.isSlowMover).length} items`}
          </p>
          <p className="text-xs text-[#63534B] mt-1 tabular-nums">
            {data.allReorders.filter((r) => !r.isSlowMover).length} product(s) recommended · {data.slowMovers.length} slow mover(s)
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('reorder')}
          className="text-xs font-semibold text-[#C4663A] hover:underline self-start"
        >
          Open reorder planner →
        </button>
      </div>

      {/* Top Sellers tile */}
      <div className="soft-card p-5 space-y-3">
        <h2 className="text-sm font-bold text-[#1A1614]">Top sellers</h2>
        {data.topSellers.length === 0 ? (
          <p className="text-xs text-[#63534B]">No sales recorded yet.</p>
        ) : (
          <div className="divide-y divide-[#F4E8DF]">
            {data.topSellers.slice(0, 4).map((p) => (
              <div key={p.productId} className="py-2 flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#1A1614] truncate">{p.name}</span>
                <span className="font-bold tabular-nums text-[#5C4D46] whitespace-nowrap">
                  {formatNumber(p.totalSoldQty ?? 0)} sold
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Low Stock Watchlist */}
      <div className="soft-card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#1A1614]">Low stock</h2>
          <span className="text-xs font-semibold text-[#63534B] tabular-nums">{data.lowStockList.length}</span>
        </div>
        {data.lowStockList.length === 0 ? (
          <p className="text-xs text-[#63534B]">All products above minimum stock.</p>
        ) : (
          <div className="divide-y divide-[#F4E8DF]">
            {data.lowStockList.slice(0, 4).map((p) => (
              <div key={p.productId} className="py-2 flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#1A1614] truncate">{p.name}</span>
                <StatusLabel tone={p.quantity === 0 ? 'red' : 'amber'} label={`${p.quantity} left`} />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Price Approvals (Owner) or Quick Sales shortcut (Staff) */}
      {isOwner ? (
        <div className="soft-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#1A1614]">Price approvals</h2>
            <button
              type="button"
              onClick={() => onNavigate('pricing')}
              className="text-xs font-semibold text-[#C4663A] hover:underline"
            >
              Review
            </button>
          </div>
          {data.pendingApprovals.length === 0 ? (
            <p className="text-xs text-[#63534B]">No pending price suggestions.</p>
          ) : (
            <div className="divide-y divide-[#F4E8DF]">
              {data.pendingApprovals.slice(0, 3).map((a) => (
                <div key={a.approvalId} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#1A1614] truncate">{a.productName}</span>
                  <span className="font-bold tabular-nums text-[#C4663A] whitespace-nowrap">
                    {formatNaira(a.suggestedPrice)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="soft-card p-5 flex flex-col justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#1A1614]">Quick counter sale</h2>
            <p className="text-xs text-[#63534B] mt-1">Ring up cash, transfer, or POS receipts quickly.</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('sales')}
            className="w-full py-2.5 rounded-xl bg-[#F4A27A] text-[#1A1614] text-xs font-semibold hover:bg-[#EC9165] transition-colors"
          >
            Open Quick Sale
          </button>
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 5. SPLIT STORE SNAPSHOT
// =========================================================================
export function SnapshotDashboardView({ data }: { data: DashboardViewData }) {
  const { isOwner, ownerTotals, period, onNavigate } = data;
  const [subTab, setSubTab] = useState<'overview' | 'alerts' | 'movers'>('overview');
  const marginPct = ownerTotals.sales > 0 ? (ownerTotals.netProfit / ownerTotals.sales) * 100 : 0;

  return (
    <div className="space-y-6">
      {/* Greeting & Quick Actions Hero */}
      <div className="soft-card p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-3">
          <p className="text-sm font-semibold text-[#63534B]">
            {getGreeting()}, {data.displayName.split(' ')[0]} · {data.formattedToday}
          </p>
          <div className="flex flex-wrap items-end gap-8">
            <div>
              <p className="text-xs text-[#63534B]">Sales ({period})</p>
              <p className="text-3xl font-bold text-[#1A1614] tabular-nums tracking-tight">
                {formatNaira(data.displaySales)}
              </p>
            </div>
            {isOwner ? (
              <div>
                <p className="text-xs text-[#63534B]">Net margin</p>
                <p className="text-3xl font-bold text-[#1A1614] tabular-nums tracking-tight">
                  {formatPct(marginPct)}
                </p>
              </div>
            ) : (
              <div>
                <p className="text-xs text-[#63534B]">Items sold</p>
                <p className="text-3xl font-bold text-[#1A1614] tabular-nums tracking-tight">
                  {formatNumber(data.displayItems)}
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('sales')}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#F4A27A] text-[#1A1614] text-xs font-semibold hover:bg-[#EC9165] transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            New Sale
          </button>
          <button
            type="button"
            onClick={() => onNavigate('purchases')}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#FFF4EC] text-[#1A1614] text-xs font-semibold hover:bg-[#FFE5D4] transition-colors whitespace-nowrap"
          >
            <Truck className="w-4 h-4" />
            Log Delivery
          </button>
          {isOwner && (
            <>
              <button
                type="button"
                onClick={() => onNavigate('expenses')}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#FFF4EC] text-[#1A1614] text-xs font-semibold hover:bg-[#FFE5D4] transition-colors whitespace-nowrap"
              >
                <Receipt className="w-4 h-4" />
                Add Expense
              </button>
              <button
                type="button"
                onClick={() => onNavigate('import')}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#FFF4EC] text-[#1A1614] text-xs font-semibold hover:bg-[#FFE5D4] transition-colors whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                Import CSV
              </button>
            </>
          )}
        </div>
      </div>

      {/* Clean Underlined Tabs */}
      <div className="flex items-center gap-6 border-b border-[#EED9CB]">
        {[
          { id: 'overview' as const, label: 'Overview', icon: TrendingUp },
          { id: 'alerts' as const, label: 'Stock alerts', icon: Clock },
          { id: 'movers' as const, label: 'Top & slow', icon: RefreshCw },
        ].map(({ id, label, icon: Icon }) => {
          const active = subTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`inline-flex items-center gap-1.5 pb-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                active
                  ? 'border-[#1A1614] text-[#1A1614]'
                  : 'border-transparent text-[#63534B] hover:text-[#1A1614]'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          );
        })}
      </div>

      {subTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-[1.5fr_1fr] gap-5">
          <div className="soft-card p-6 space-y-3">
            <h2 className="text-base font-bold text-[#1A1614]">
              {isOwner ? 'Sales & profit trend' : 'Sales trend'}
            </h2>
            <SalesTrendChart data={data.chartSeries} isOwner={isOwner} height={250} />
          </div>
          <SellFirstPanel data={data} maxItems={6} />
        </div>
      )}

      {subTab === 'alerts' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <AttentionPanel data={data} maxItems={8} />
          <SellFirstPanel data={data} maxItems={8} />
        </div>
      )}

      {subTab === 'movers' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <TopSellersPanel data={data} />
          <SlowMoversPanel data={data} />
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 6. HYBRID: SPLIT STORE SNAPSHOT + ACTION-FIRST COMMAND CENTER
// =========================================================================
export function HybridDashboardView({ data }: { data: DashboardViewData }) {
  const { isOwner, ownerTotals, period, loading, onNavigate } = data;
  const [subTab, setSubTab] = useState<'overview' | 'alerts' | 'movers'>('overview');
  const [chartStyle, setChartStyle] = useState<SalesChartStyle>('area');
  const [selectedSection, setSelectedSection] = useState<string | null>(null);
  const [drawerKind, setDrawerKind] = useState<PriorityDrawerKind>(null);

  const animatedSales = useCountUp(data.displaySales);
  const animatedItems = useCountUp(data.displayItems);
  const marginPct = ownerTotals.sales > 0 ? (ownerTotals.netProfit / ownerTotals.sales) * 100 : 0;
  const animatedMargin = useCountUp(marginPct);
  const activeReorders = data.allReorders.filter((r) => !r.isSlowMover);
  const pulseText = buildStorePulse(data);
  const activeSectionMargin =
    isOwner && selectedSection
      ? data.sectionMargins.find((m) => m.name === selectedSection)
      : undefined;

  return (
    <div className="space-y-6">
      {/* Greeting, Store Pulse, Sales Goal Ring & Quick Actions Hero */}
      <div className="card-rise soft-card p-6 sm:p-7 flex flex-col xl:flex-row xl:items-center justify-between gap-6">
        <div className="space-y-3 min-w-0 flex-1">
          <div>
            <p className="text-sm font-semibold text-[#63534B]">
              {getGreeting()}, {data.displayName.split(' ')[0]} · {data.formattedToday}
            </p>
            <p className="text-xs text-[#8A766C] mt-1 leading-relaxed">{pulseText}</p>
          </div>
          <div className="flex flex-wrap items-end gap-8">
            <div>
              <p className="text-xs text-[#63534B]">
                Sales ({period === 'day' ? 'Today' : period === 'week' ? '7 days' : '30 days'})
              </p>
              <p className="text-3xl font-bold text-[#1A1614] tabular-nums tracking-tight">
                {formatNaira(Math.round(animatedSales))}
              </p>
              <DeltaLabel delta={data.salesChange} period={period} />
            </div>
            {isOwner ? (
              <div>
                <p className="text-xs text-[#63534B]">Net margin</p>
                <p className="text-3xl font-bold text-[#1A1614] tabular-nums tracking-tight">
                  {formatPct(animatedMargin)}
                </p>
                <p className="text-[11px] text-[#63534B] tabular-nums">
                  Net {formatCompactNaira(ownerTotals.netProfit)} · Exp {formatCompactNaira(ownerTotals.expenses)}
                </p>
              </div>
            ) : (
              <div>
                <p className="text-xs text-[#63534B]">Items sold</p>
                <p className="text-3xl font-bold text-[#1A1614] tabular-nums tracking-tight">
                  {formatNumber(Math.round(animatedItems))}
                </p>
                <span className="text-xs text-[#63534B]">Units this {period}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row xl:flex-row items-stretch sm:items-center gap-4 shrink-0">
          {isOwner && <SalesGoalRing period={period} currentSales={data.displaySales} />}

          <div className="grid grid-cols-2 gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('sales')}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#F4A27A] text-[#1A1614] text-xs font-semibold hover:bg-[#EC9165] active:scale-[0.97] transition-all whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              New Sale
            </button>
            <button
              type="button"
              onClick={() => onNavigate('purchases')}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#FFF4EC] text-[#1A1614] text-xs font-semibold hover:bg-[#FFE5D4] active:scale-[0.97] transition-all whitespace-nowrap"
            >
              <Truck className="w-4 h-4" />
              Log Delivery
            </button>
            {isOwner && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('expenses')}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#FFF4EC] text-[#1A1614] text-xs font-semibold hover:bg-[#FFE5D4] active:scale-[0.97] transition-all whitespace-nowrap"
                >
                  <Receipt className="w-4 h-4" />
                  Add Expense
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('import')}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#FFF4EC] text-[#1A1614] text-xs font-semibold hover:bg-[#FFE5D4] active:scale-[0.97] transition-all whitespace-nowrap"
                >
                  <Upload className="w-4 h-4" />
                  Import CSV
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Today's Priority Strip (Click any card to open quick-preview drawer) */}
      <div className="card-rise" style={{ animationDelay: '60ms' }}>
        <p className="text-xs font-semibold text-[#63534B] mb-3">
          Today's priority strip <span className="font-normal text-[#8A766C]">· click any card to preview</span>
        </p>
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <button
              type="button"
              onClick={() => setDrawerKind('expired')}
              className="soft-card soft-card-interactive p-5 flex items-center justify-between gap-3 text-left"
            >
              <div className="flex items-center gap-3.5">
                <span className="w-10 h-10 rounded-xl bg-[#FEE2E2] text-[#B91C1C] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </span>
                <span className="text-sm font-semibold text-[#1A1614]">Expired batches</span>
              </div>
              <span className="text-lg font-bold text-[#B91C1C] bg-[#FEE2E2]/60 px-2.5 py-0.5 rounded-lg tabular-nums">
                {formatNumber(data.expiredCount)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setDrawerKind('expiring15')}
              className="soft-card soft-card-interactive p-5 flex items-center justify-between gap-3 text-left"
            >
              <div className="flex items-center gap-3.5">
                <span className="w-10 h-10 rounded-xl bg-[#FEF3C7] text-[#B45309] flex items-center justify-center shrink-0">
                  <Clock className="w-5 h-5" />
                </span>
                <span className="text-sm font-semibold text-[#1A1614]">Expiring ≤ 15d</span>
              </div>
              <span className="text-lg font-bold text-[#B45309] bg-[#FEF3C7]/70 px-2.5 py-0.5 rounded-lg tabular-nums">
                {formatNumber(data.expiring15Count)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setDrawerKind('lowStock')}
              className="soft-card soft-card-interactive p-5 flex items-center justify-between gap-3 text-left"
            >
              <div className="flex items-center gap-3.5">
                <span className="w-10 h-10 rounded-xl bg-[#FEF3C7] text-[#B45309] flex items-center justify-center shrink-0">
                  <Package className="w-5 h-5" />
                </span>
                <span className="text-sm font-semibold text-[#1A1614]">Low stock</span>
              </div>
              <span className="text-lg font-bold text-[#B45309] bg-[#FEF3C7]/70 px-2.5 py-0.5 rounded-lg tabular-nums">
                {formatNumber(data.lowStockList.length)}
              </span>
            </button>

            {isOwner ? (
              <button
                type="button"
                onClick={() => setDrawerKind('approvals')}
                className="soft-card soft-card-interactive p-5 flex items-center justify-between gap-3 text-left"
              >
                <div className="flex items-center gap-3.5">
                  <span className="w-10 h-10 rounded-xl bg-[#FFE5D4] text-[#C4663A] flex items-center justify-center shrink-0">
                    <Tag className="w-5 h-5" />
                  </span>
                  <span className="text-sm font-semibold text-[#1A1614]">Price approvals</span>
                </div>
                <span className="text-lg font-bold text-[#C4663A] bg-[#FFE5D4]/80 px-2.5 py-0.5 rounded-lg tabular-nums">
                  {formatNumber(data.pendingApprovals.length)}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('sales')}
                className="soft-card soft-card-interactive p-5 flex items-center justify-between gap-3 text-left"
              >
                <div className="flex items-center gap-3.5">
                  <span className="w-10 h-10 rounded-xl bg-[#FFE5D4] text-[#C4663A] flex items-center justify-center shrink-0">
                    <ShoppingBag className="w-5 h-5" />
                  </span>
                  <span className="text-sm font-semibold text-[#1A1614]">Units sold</span>
                </div>
                <span className="text-lg font-bold text-[#C4663A] bg-[#FFE5D4]/80 px-2.5 py-0.5 rounded-lg tabular-nums">
                  {formatNumber(data.displayItems)}
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Underlined Tabs */}
      <div className="flex items-center gap-6 border-b border-[#EED9CB]">
        {[
          { id: 'overview' as const, label: 'Overview', icon: TrendingUp },
          { id: 'alerts' as const, label: 'Stock alerts', icon: Clock },
          { id: 'movers' as const, label: 'Top & slow', icon: RefreshCw },
        ].map(({ id, label, icon: Icon }) => {
          const active = subTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`inline-flex items-center gap-1.5 pb-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                active
                  ? 'border-[#1A1614] text-[#1A1614]'
                  : 'border-transparent text-[#63534B] hover:text-[#1A1614]'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          );
        })}
      </div>

      {subTab === 'overview' && (
        <div className="space-y-5 card-rise" style={{ animationDelay: '100ms' }}>
          <div className="grid grid-cols-1 lg:grid-cols-[1.55fr_1fr] gap-5">
            <div className="soft-card p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3 flex-wrap">
                  <h2 className="text-base font-bold text-[#1A1614]">
                    {isOwner ? 'Sales & net profit' : 'Sales trend'}
                  </h2>
                  <div className="flex items-center gap-3 text-xs font-medium text-[#5C4D46]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-[#F4A27A]" />
                      Sales
                    </span>
                    {isOwner && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm bg-[#5C4033]" />
                        Net profit
                      </span>
                    )}
                  </div>
                </div>
                <div className="inline-flex p-0.5 rounded-lg bg-[#FFF4EC]">
                  {(['area', 'bar', 'line'] as SalesChartStyle[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setChartStyle(st)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold capitalize transition-colors ${
                        chartStyle === st
                          ? 'bg-white text-[#1A1614] shadow-sm'
                          : 'text-[#63534B] hover:text-[#1A1614]'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
              <SalesTrendChart
                data={data.chartSeries}
                isOwner={isOwner}
                height={240}
                chartStyle={chartStyle}
                onNavigate={onNavigate}
              />
            </div>

            <div className="soft-card p-6 flex flex-col">
              <div className="flex items-center justify-between gap-2 mb-1">
                <h2 className="text-base font-bold text-[#1A1614]">Sales by section</h2>
                {selectedSection && (
                  <button
                    type="button"
                    onClick={() => setSelectedSection(null)}
                    className="text-[11px] font-semibold text-[#C4663A] hover:underline"
                  >
                    Clear filter
                  </button>
                )}
              </div>
              <p className="text-xs text-[#63534B] mb-3">
                {selectedSection
                  ? `Focused on ${selectedSection}`
                  : 'Click a slice or label to inspect a section'}
              </p>
              <SectionDonut
                data={data.sectionDonutData}
                compact
                selectedSection={selectedSection}
                onSelectSection={setSelectedSection}
              />
              {activeSectionMargin && (
                <div className="mt-3 pt-2.5 border-t border-[#F4E8DF] flex items-center justify-between text-xs tabular-nums">
                  <span className="text-[#63534B]">{activeSectionMargin.name} margin</span>
                  <span className="font-bold text-[#1A1614]">
                    {formatPct(activeSectionMargin.marginPct)}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <SellFirstPanel data={data} maxItems={5} />
            <ReorderNowPanel data={data} maxItems={5} />
            <TopSellersPanel data={data} />
            <SlowMoversPanel data={data} />
          </div>
        </div>
      )}

      {subTab === 'alerts' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 card-rise">
          <AttentionPanel data={data} maxItems={8} />
          <SellFirstPanel data={data} maxItems={8} />
        </div>
      )}

      {subTab === 'movers' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 card-rise">
          <TopSellersPanel data={data} />
          <SlowMoversPanel data={data} />
        </div>
      )}

      <PriorityPreviewDrawer
        kind={drawerKind}
        data={data}
        onClose={() => setDrawerKind(null)}
      />
    </div>
  );
}
