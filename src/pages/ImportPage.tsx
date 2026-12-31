import React, { useEffect, useState } from 'react';
import Papa from 'papaparse';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  deleteAllImportedData,
  importCompetitorPricesCSV,
  importCostHistoryCSV,
  importExpensesCSV,
  importProductsCSV,
  importSalesHistoryCSV,
  importSuppliersCSV,
  listImportJobs,
} from '../lib/db';
import { friendlyErrorMessage } from '../lib/firebase';
import { formatDateLong, isValidISODate, parseBoolFlag, parseNumber } from '../lib/format';
import type { ImportJobRecord, ImportType, RoleRecord } from '../lib/types';
import {
  Modal,
  PrimaryButton,
  SecondaryButton,
  StatusLabel,
  type ToastMessage,
} from '../components/ui';

interface ImportSpec {
  type: ImportType;
  step: number;
  title: string;
  description: string;
  requiredHeaders: string[];
  allHeaders: string[];
  note?: string;
}

const IMPORT_SPECS: ImportSpec[] = [
  {
    type: 'products',
    step: 1,
    title: 'products.csv',
    description: 'Current stock catalog with batches, selling price, cost price, and expiry dates.',
    requiredHeaders: ['ProductID', 'Name', 'Section', 'SellPrice', 'Quantity'],
    allHeaders: [
      'ProductID',
      'Name',
      'Section',
      'Unit',
      'Strength',
      'Form',
      'Prescription',
      'Size',
      'Colour',
      'CostPrice',
      'SellPrice',
      'Quantity',
      'MinStock',
      'BatchNo',
      'Expiry',
      'Supplier',
    ],
    note: 'Quantity is treated as your CURRENT stock. Blank Expiry is allowed.',
  },
  {
    type: 'suppliers',
    step: 2,
    title: 'suppliers.csv',
    description: 'Supplier directory and delivery lead times used for stockout predictions.',
    requiredHeaders: ['Supplier', 'DeliveryDays'],
    allHeaders: ['Supplier', 'Phone', 'DeliveryDays'],
  },
  {
    type: 'sales_history',
    step: 3,
    title: 'sales_history.csv',
    description: 'Past receipts for reports, charts, top sellers, and daily sales velocity.',
    requiredHeaders: ['ReceiptNo', 'Date', 'ProductID', 'Quantity', 'UnitPrice'],
    allHeaders: ['ReceiptNo', 'Date', 'ProductID', 'Quantity', 'UnitPrice', 'UnitCost', 'PaymentMethod'],
    note: 'Past records only — does NOT change current product stock.',
  },
  {
    type: 'expenses',
    step: 4,
    title: 'expenses.csv',
    description: 'Operating expenses (rent, power, salaries, transport) subtracted from gross profit.',
    requiredHeaders: ['Date', 'Category', 'Amount'],
    allHeaders: ['Date', 'Category', 'Amount'],
  },
  {
    type: 'cost_history',
    step: 5,
    title: 'cost_history.csv',
    description: 'Historical supplier unit costs to detect rising prices and low margins.',
    requiredHeaders: ['ProductID', 'Date', 'UnitCost'],
    allHeaders: ['ProductID', 'Date', 'UnitCost', 'Supplier'],
    note: 'Past records only — flags low-margin items for owner approval without changing prices automatically.',
  },
  {
    type: 'competitor_prices',
    step: 6,
    title: 'competitor_prices.csv',
    description: 'Nearby pharmacy prices for margin-safe comparison and discount review.',
    requiredHeaders: ['ProductID', 'Store', 'Price', 'DateChecked'],
    allHeaders: ['ProductID', 'Store', 'Price', 'DateChecked'],
  },
];

interface ParsedPreview {
  spec: ImportSpec;
  filename: string;
  rawRows: Record<string, string>[];
  errors: string[];
  missingHeaders: string[];
}

function downloadHeaderTemplate(spec: ImportSpec) {
  const csv = `${spec.allHeaders.join(',')}\n`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${spec.type}_template.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function ImportPage({
  userRole,
  onToast,
  onDataChanged,
}: {
  userRole: RoleRecord;
  onToast: (msg: Omit<ToastMessage, 'id'>) => void;
  onDataChanged: () => void;
}) {
  const [selectedType, setSelectedType] = useState<ImportType>('products');
  const [preview, setPreview] = useState<ParsedPreview | null>(null);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [jobs, setJobs] = useState<ImportJobRecord[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(true);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteStatus, setDeleteStatus] = useState('');

  const spec = IMPORT_SPECS.find((s) => s.type === selectedType) ?? IMPORT_SPECS[0];

  const loadJobs = async () => {
    setLoadingJobs(true);
    try {
      const list = await listImportJobs();
      setJobs(list);
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setLoadingJobs(false);
    }
  };

  useEffect(() => {
    void loadJobs();
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) => h.trim(),
      complete: (result) => {
        const headers = result.meta.fields ?? [];
        const missingHeaders = spec.requiredHeaders.filter((h) => !headers.includes(h));
        const errors: string[] = [];
        const rows = result.data.filter((r) =>
          Object.values(r).some((v) => String(v ?? '').trim() !== ''),
        );

        rows.forEach((row, idx) => {
          const line = idx + 2;
          if (spec.type === 'products') {
            if (!row.ProductID?.trim()) errors.push(`Row ${line}: missing ProductID`);
            if (!row.Name?.trim()) errors.push(`Row ${line}: missing Name`);
            const exp = row.Expiry?.trim();
            if (exp && !isValidISODate(exp)) errors.push(`Row ${line}: Expiry "${exp}" must be YYYY-MM-DD or blank`);
            if (parseNumber(row.Quantity, -1) < 0) errors.push(`Row ${line}: Quantity cannot be negative`);
          } else if (spec.type === 'suppliers') {
            if (!row.Supplier?.trim()) errors.push(`Row ${line}: missing Supplier name`);
          } else if (spec.type === 'sales_history') {
            if (!row.ReceiptNo?.trim()) errors.push(`Row ${line}: missing ReceiptNo`);
            if (!isValidISODate(row.Date?.trim() || '')) errors.push(`Row ${line}: Date must be YYYY-MM-DD`);
            if (!row.ProductID?.trim()) errors.push(`Row ${line}: missing ProductID`);
          } else if (spec.type === 'expenses') {
            if (!isValidISODate(row.Date?.trim() || '')) errors.push(`Row ${line}: Date must be YYYY-MM-DD`);
            if (!row.Category?.trim()) errors.push(`Row ${line}: missing Category`);
            if (parseNumber(row.Amount, -1) < 0) errors.push(`Row ${line}: Amount cannot be negative`);
          } else if (spec.type === 'cost_history') {
            if (!row.ProductID?.trim()) errors.push(`Row ${line}: missing ProductID`);
            if (!isValidISODate(row.Date?.trim() || '')) errors.push(`Row ${line}: Date must be YYYY-MM-DD`);
          } else if (spec.type === 'competitor_prices') {
            if (!row.ProductID?.trim()) errors.push(`Row ${line}: missing ProductID`);
            if (!row.Store?.trim()) errors.push(`Row ${line}: missing Store`);
            if (!isValidISODate(row.DateChecked?.trim() || '')) errors.push(`Row ${line}: DateChecked must be YYYY-MM-DD`);
          }
        });

        setPreview({
          spec,
          filename: file.name,
          rawRows: rows,
          errors,
          missingHeaders,
        });
      },
      error: (err) => {
        onToast({ tone: 'error', text: `Could not read CSV file: ${err.message}` });
      },
    });
  };

  const handleRunImport = async () => {
    if (!preview || preview.missingHeaders.length > 0 || preview.rawRows.length === 0) return;
    setImporting(true);
    setProgress({ done: 0, total: preview.rawRows.length });

    try {
      const onProg = (done: number, total: number) => setProgress({ done, total });
      let res;
      const rows = preview.rawRows;

      if (preview.spec.type === 'products') {
        res = await importProductsCSV(
          rows.map((r) => ({
            ProductID: (r.ProductID || '').trim(),
            Name: (r.Name || '').trim(),
            Section: (r.Section || 'Others').trim(),
            Unit: (r.Unit || 'pack').trim(),
            Strength: (r.Strength || '').trim(),
            Form: (r.Form || '').trim(),
            Prescription: parseBoolFlag(r.Prescription),
            Size: (r.Size || '').trim(),
            Colour: (r.Colour || '').trim(),
            CostPrice: parseNumber(r.CostPrice, 0),
            SellPrice: parseNumber(r.SellPrice, 0),
            Quantity: Math.max(0, Math.floor(parseNumber(r.Quantity, 0))),
            MinStock: Math.max(0, Math.floor(parseNumber(r.MinStock, 5))),
            BatchNo: (r.BatchNo || '').trim(),
            Expiry: (r.Expiry || '').trim(),
            Supplier: (r.Supplier || '').trim(),
          })),
          preview.filename,
          userRole.uid,
          onProg,
        );
      } else if (preview.spec.type === 'suppliers') {
        res = await importSuppliersCSV(
          rows.map((r) => ({
            Supplier: (r.Supplier || '').trim(),
            Phone: (r.Phone || '').trim(),
            DeliveryDays: parseNumber(r.DeliveryDays, 7),
          })),
          preview.filename,
          userRole.uid,
          onProg,
        );
      } else if (preview.spec.type === 'sales_history') {
        res = await importSalesHistoryCSV(
          rows.map((r) => ({
            ReceiptNo: (r.ReceiptNo || '').trim(),
            Date: (r.Date || '').trim(),
            ProductID: (r.ProductID || '').trim(),
            Quantity: Math.max(0, Math.floor(parseNumber(r.Quantity, 0))),
            UnitPrice: parseNumber(r.UnitPrice, 0),
            UnitCost: parseNumber(r.UnitCost, 0),
            PaymentMethod: (r.PaymentMethod || 'cash').trim(),
          })),
          preview.filename,
          userRole.uid,
          onProg,
        );
      } else if (preview.spec.type === 'expenses') {
        res = await importExpensesCSV(
          rows.map((r) => ({
            Date: (r.Date || '').trim(),
            Category: (r.Category || '').trim(),
            Amount: parseNumber(r.Amount, 0),
          })),
          preview.filename,
          userRole.uid,
          onProg,
        );
      } else if (preview.spec.type === 'cost_history') {
        res = await importCostHistoryCSV(
          rows.map((r) => ({
            ProductID: (r.ProductID || '').trim(),
            Date: (r.Date || '').trim(),
            UnitCost: parseNumber(r.UnitCost, 0),
            Supplier: (r.Supplier || '').trim(),
          })),
          preview.filename,
          userRole.uid,
          onProg,
        );
      } else {
        res = await importCompetitorPricesCSV(
          rows.map((r) => ({
            ProductID: (r.ProductID || '').trim(),
            Store: (r.Store || '').trim(),
            Price: parseNumber(r.Price, 0),
            DateChecked: (r.DateChecked || '').trim(),
          })),
          preview.filename,
          userRole.uid,
          onProg,
        );
      }

      onToast({ tone: 'success', text: res.message });
      setPreview(null);
      await loadJobs();
      onDataChanged();

      // Advance smoothly to next CSV step
      const nextIdx = IMPORT_SPECS.findIndex((s) => s.type === preview.spec.type) + 1;
      if (nextIdx < IMPORT_SPECS.length) setSelectedType(IMPORT_SPECS[nextIdx].type);
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setImporting(false);
      setProgress(null);
    }
  };

  const handleDeleteAllImported = async () => {
    setDeleting(true);
    try {
      const deleted = await deleteAllImportedData((stage, count) => {
        setDeleteStatus(`${stage} (${count} removed)`);
      });
      setDeleteModalOpen(false);
      setDeleteStatus('');
      onToast({
        tone: 'success',
        text: `Removed ${deleted.toLocaleString()} imported record(s). Live entries were kept safe.`,
      });
      await loadJobs();
      onDataChanged();
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setDeleting(false);
    }
  };

  const lastJobByType = new Map<ImportType, ImportJobRecord>();
  for (const j of jobs) {
    if (!lastJobByType.has(j.type)) lastJobByType.set(j.type, j);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1A1614] tracking-tight">Import Data</h1>
          <p className="text-sm text-[#63534B] mt-1">
            Upload your 6 CSV files in order. Re-importing updates existing IDs with zero duplicates.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDeleteModalOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-[#FEECEC] border border-[#FECACA] text-[#B91C1C] text-sm font-semibold transition-colors whitespace-nowrap self-start sm:self-auto"
        >
          <Trash2 className="w-4 h-4" />
          Delete all imported data
        </button>
      </div>

      {/* Step selector */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {IMPORT_SPECS.map((s) => {
          const active = selectedType === s.type;
          const doneJob = lastJobByType.get(s.type);
          return (
            <button
              key={s.type}
              type="button"
              onClick={() => {
                setSelectedType(s.type);
                setPreview(null);
              }}
              className={`p-3.5 rounded-2xl text-left transition-all ${
                active
                  ? 'bg-[#F4A27A] text-[#1A1614] shadow-[0_4px_16px_-4px_rgba(196,102,58,0.35)]'
                  : 'bg-white text-[#1A1614] hover:bg-[#FFF4EC] shadow-[0_2px_12px_-4px_rgba(74,39,22,0.06)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-xs font-bold tabular-nums opacity-75">Step {s.step}</span>
                {doneJob && (
                  <CheckCircle2 className={`w-3.5 h-3.5 ${active ? 'text-[#1A1614]' : 'text-[#15803D]'}`} />
                )}
              </div>
              <p className="text-xs font-semibold truncate">{s.title.replace('.csv', '')}</p>
            </button>
          );
        })}
      </div>

      {/* Active Upload Card */}
      <div className="soft-card p-6 sm:p-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-[#1A1614]">
              {spec.step}. {spec.title}
            </h2>
            <p className="text-sm text-[#63534B] mt-1">{spec.description}</p>
            {spec.note && (
              <p className="text-xs font-semibold text-[#B45309] mt-2">{spec.note}</p>
            )}
          </div>
          <SecondaryButton type="button" onClick={() => downloadHeaderTemplate(spec)}>
            <Download className="w-4 h-4" />
            Blank CSV header
          </SecondaryButton>
        </div>

        <div className="bg-[#FFF8F3] border border-dashed border-[#DFC0AD] rounded-2xl p-5">
          <p className="text-xs font-semibold text-[#5C4D46] mb-2">Expected CSV columns (dates YYYY-MM-DD)</p>
          <p className="text-xs font-mono text-[#1A1614] break-words leading-relaxed">
            {spec.allHeaders.join(', ')}
          </p>
        </div>

        {!preview ? (
          <label className="flex flex-col items-center justify-center border-2 border-dashed border-[#E4C8B6] hover:border-[#F4A27A] rounded-2xl py-12 px-6 bg-[#FFFDFB] hover:bg-[#FFF8F3] transition-colors cursor-pointer text-center">
            <div className="w-12 h-12 rounded-2xl bg-[#FFF4EC] text-[#C4663A] flex items-center justify-center mb-3">
              <Upload className="w-6 h-6" />
            </div>
            <p className="text-sm font-semibold text-[#1A1614] mb-1">
              Choose {spec.title} from your device
            </p>
            <p className="text-xs text-[#63534B]">
              We will validate and preview rows before writing anything to the database.
            </p>
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={handleFileChange} />
          </label>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#EFE0D6]">
              <div className="flex items-center gap-3 min-w-0">
                <FileSpreadsheet className="w-5 h-5 text-[#C4663A] shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#1A1614] truncate">{preview.filename}</p>
                  <p className="text-xs text-[#63534B] tabular-nums">
                    {preview.rawRows.length.toLocaleString()} row(s) detected
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {preview.missingHeaders.length > 0 ? (
                  <StatusLabel tone="red" label="Missing required headers" />
                ) : preview.errors.length > 0 ? (
                  <StatusLabel tone="amber" label={`${preview.errors.length} validation warning(s)`} />
                ) : (
                  <StatusLabel tone="green" label="Ready to import" />
                )}
              </div>
            </div>

            {preview.missingHeaders.length > 0 && (
              <div className="p-4 rounded-xl bg-[#FEECEC] text-[#B91C1C] text-xs font-medium flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>Missing required column(s): {preview.missingHeaders.join(', ')}</span>
              </div>
            )}

            {preview.errors.length > 0 && (
              <div className="p-4 rounded-xl bg-[#FEF6E7] text-[#B45309] text-xs space-y-1 max-h-36 overflow-y-auto peach-scroll">
                <p className="font-semibold mb-1">Please review validation warnings:</p>
                {preview.errors.slice(0, 15).map((e, i) => (
                  <p key={i}>· {e}</p>
                ))}
                {preview.errors.length > 15 && (
                  <p className="font-semibold">…and {preview.errors.length - 15} more</p>
                )}
              </div>
            )}

            {/* Preview first 8 rows */}
            <div className="overflow-x-auto border border-[#EFE0D6] rounded-2xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FFF4EC] text-[#5C4D46]">
                  <tr>
                    {spec.allHeaders.slice(0, 8).map((h) => (
                      <th key={h} className="px-3.5 py-2.5 font-semibold whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F4E8DF]">
                  {preview.rawRows.slice(0, 8).map((row, rIdx) => (
                    <tr key={rIdx} className="bg-white">
                      {spec.allHeaders.slice(0, 8).map((h) => (
                        <td key={h} className="px-3.5 py-2.5 text-[#1A1614] whitespace-nowrap max-w-[180px] truncate">
                          {row[h] || '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {importing && progress && (
              <div className="space-y-2">
                <div className="flex justify-between text-xs font-semibold text-[#5C4D46] tabular-nums">
                  <span>Importing in batches of up to 400…</span>
                  <span>
                    {Math.min(100, Math.round((progress.done / Math.max(1, progress.total)) * 100))}%
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-[#F5E7DD] overflow-hidden">
                  <div
                    className="h-full bg-[#F4A27A] transition-all duration-200 rounded-full"
                    style={{
                      width: `${Math.min(100, Math.round((progress.done / Math.max(1, progress.total)) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
              <SecondaryButton type="button" onClick={() => setPreview(null)} disabled={importing}>
                Cancel
              </SecondaryButton>
              <PrimaryButton
                type="button"
                onClick={() => void handleRunImport()}
                disabled={importing || preview.missingHeaders.length > 0 || preview.rawRows.length === 0 || preview.errors.length > 0}
              >
                {importing ? 'Importing…' : `Import ${preview.rawRows.length.toLocaleString()} row(s)`}
              </PrimaryButton>
            </div>
          </div>
        )}
      </div>

      {/* Import History */}
      <div className="soft-card p-6">
        <h3 className="text-base font-bold text-[#1A1614] mb-4">Recent imports</h3>
        {loadingJobs ? (
          <p className="text-sm text-[#63534B]">Loading import history…</p>
        ) : jobs.length === 0 ? (
          <p className="text-sm text-[#63534B]">
            No CSV files imported yet. Upload products.csv first to populate your store catalog.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs text-[#63534B] border-b border-[#EFE0D6]">
                  <th className="py-2.5 pr-4 font-semibold">Type</th>
                  <th className="py-2.5 pr-4 font-semibold">File</th>
                  <th className="py-2.5 pr-4 font-semibold text-right">Rows</th>
                  <th className="py-2.5 pr-4 font-semibold text-right">Imported</th>
                  <th className="py-2.5 font-semibold text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4E8DF]">
                {jobs.map((j) => (
                  <tr key={j.jobId}>
                    <td className="py-3 pr-4 font-medium text-[#1A1614] whitespace-nowrap">{j.type}</td>
                    <td className="py-3 pr-4 text-[#63534B] max-w-[240px] truncate">{j.filename}</td>
                    <td className="py-3 pr-4 text-right tabular-nums text-[#1A1614]">{j.rowCount.toLocaleString()}</td>
                    <td className="py-3 pr-4 text-right tabular-nums text-[#15803D] font-semibold">
                      {j.importedCount.toLocaleString()}
                    </td>
                    <td className="py-3 text-right text-xs text-[#63534B] whitespace-nowrap tabular-nums">
                      {formatDateLong(j.importedAt.slice(0, 10))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confirm Delete All Imported Data */}
      <Modal
        open={deleteModalOpen}
        title="Delete all imported data?"
        subtitle="This removes every record marked as imported from CSV files."
        onClose={() => !deleting && setDeleteModalOpen(false)}
      >
        <p className="text-sm text-[#63534B] leading-relaxed mb-4">
          All imported products, batches, suppliers, past sales, expenses, cost history, competitor prices, and summaries created by CSV import will be permanently deleted. Manually added live store entries are not affected.
        </p>
        {deleting && (
          <p className="text-xs font-semibold text-[#B91C1C] mb-4">{deleteStatus || 'Deleting imported records…'}</p>
        )}
        <div className="flex justify-end gap-3">
          <SecondaryButton type="button" onClick={() => setDeleteModalOpen(false)} disabled={deleting}>
            Cancel
          </SecondaryButton>
          <button
            type="button"
            disabled={deleting}
            onClick={() => void handleDeleteAllImported()}
            className="px-4 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
          >
            {deleting ? 'Deleting…' : 'Yes, delete imported data'}
          </button>
        </div>
      </Modal>
    </div>
  );
}
