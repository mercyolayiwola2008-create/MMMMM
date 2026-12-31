export const OWNER_EMAIL = 'mercyolayiwola2008@gmail.com';

export const DEFAULT_SECTIONS = [
  { sectionId: 'drugs', name: 'Drugs', icon: 'Pill', isDefault: true, sortOrder: 1 },
  { sectionId: 'toiletries', name: 'Toiletries', icon: 'Sparkles', isDefault: true, sortOrder: 2 },
  { sectionId: 'snacks', name: 'Snacks', icon: 'Cookie', isDefault: true, sortOrder: 3 },
  { sectionId: 'drinks_and_water', name: 'Drinks and Water', icon: 'Droplets', isDefault: true, sortOrder: 4 },
  { sectionId: 'clothing', name: 'Clothing', icon: 'Shirt', isDefault: true, sortOrder: 5 },
  { sectionId: 'others', name: 'Others', icon: 'Package', isDefault: true, sortOrder: 6 },
];

export const DEFAULT_SETTINGS = {
  storeName: 'M.Pharm Store',
  address: 'Nigeria',
  phone: '',
  targetMarginPct: 20,
  minMarginPct: 10,
  slowMoverDays: 60,
  slowMoverMaxSold: 3,
  currency: 'NGN' as const,
};

export function formatNaira(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatCompactNaira(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const abs = Math.abs(safe);
  const sign = safe < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}₦${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}₦${(abs / 1_000).toFixed(abs >= 100_000 ? 0 : 1)}k`;
  return `${sign}₦${Math.round(abs)}`;
}

export function formatNumber(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('en-NG').format(safe);
}

export function formatPct(value: number): string {
  if (!Number.isFinite(value)) return '0%';
  return `${value >= 0 ? '' : ''}${value.toFixed(1)}%`;
}

export function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysISO(baseISO: string, days: number): string {
  const [y, m, d] = baseISO.split('-').map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  date.setDate(date.getDate() + days);
  const yy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function daysBetweenISO(fromISO: string, toISO: string): number {
  const [fy, fm, fd] = fromISO.split('-').map(Number);
  const [ty, tm, td] = toISO.split('-').map(Number);
  const a = Date.UTC(fy, (fm || 1) - 1, fd || 1);
  const b = Date.UTC(ty, (tm || 1) - 1, td || 1);
  return Math.round((b - a) / 86_400_000);
}

export function formatDateLong(dateISO?: string): string {
  if (!dateISO) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateISO);
  if (!match) return dateISO;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function getGreeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function isValidISODate(value: string): boolean {
  if (!value) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Deterministic FNV-1a 32-bit hex hash for idempotent CSV doc IDs. */
export function stableHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** Converts arbitrary string into a Firestore-rule-safe ID matching ^[a-zA-Z0-9_\-]+$. */
export function toSafeId(raw: string, prefix = ''): string {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_\-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  const base = cleaned || stableHash(String(raw ?? 'id'));
  const combined = prefix ? `${prefix}_${base}` : base;
  if (combined.length <= 120) return combined;
  return `${combined.slice(0, 108)}_${stableHash(raw)}`;
}

export function emailToKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

export function buildSearchTokens(parts: Array<string | undefined>): string[] {
  const tokens = new Set<string>();
  for (const part of parts) {
    if (!part) continue;
    const words = part
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 2);
    for (const w of words) {
      tokens.add(w);
      if (tokens.size >= 24) break;
    }
    if (tokens.size >= 24) break;
  }
  return Array.from(tokens).slice(0, 24);
}

export function parseBoolFlag(val: string | undefined): boolean {
  if (!val) return false;
  const s = val.trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === '1' || s === 'y' || s === 'rx';
}

export function parseNumber(val: string | number | undefined, fallback = 0): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (!val) return fallback;
  const cleaned = String(val).replace(/[₦,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}
