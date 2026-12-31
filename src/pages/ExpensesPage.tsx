import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Receipt, Trash2 } from 'lucide-react';
import { addExpense, deleteExpense, listExpenses } from '../lib/db';
import { friendlyErrorMessage } from '../lib/firebase';
import { formatDateLong, formatNaira, todayISO } from '../lib/format';
import type { ExpenseRecord, RoleRecord } from '../lib/types';
import {
  EmptyState,
  inputClass,
  labelClass,
  PrimaryButton,
  TableSkeleton,
  type ToastMessage,
} from '../components/ui';

const CATEGORIES = [
  'Rent',
  'Electricity & Fuel',
  'Salaries',
  'Transport & Logistics',
  'Repairs & Maintenance',
  'Packaging & Bags',
  'Internet & Phone',
  'Other',
];

export function ExpensesPage({
  userRole,
  onToast,
  onDataChanged,
}: {
  userRole: RoleRecord;
  onToast: (msg: Omit<ToastMessage, 'id'>) => void;
  onDataChanged: () => void;
}) {
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [date, setDate] = useState(todayISO());
  const [category, setCategory] = useState('Electricity & Fuel');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');

  const loadAll = async () => {
    setLoading(true);
    try {
      const list = await listExpenses(300);
      setExpenses(list);
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const totalAmount = useMemo(() => expenses.reduce((s, e) => s + e.amount, 0), [expenses]);
  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of expenses) map.set(e.category, (map.get(e.category) || 0) + e.amount);
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [expenses]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number(amount) || Number(amount) <= 0) {
      onToast({ tone: 'error', text: 'Enter an amount greater than ₦0.' });
      return;
    }
    setSaving(true);
    try {
      await addExpense({
        date,
        category,
        amount: Number(amount),
        note,
        createdByUid: userRole.uid,
      });
      setAmount('');
      setNote('');
      onToast({ tone: 'success', text: 'Expense saved and applied to daily net profit.' });
      await loadAll();
      onDataChanged();
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (exp: ExpenseRecord) => {
    try {
      await deleteExpense(exp);
      onToast({ tone: 'success', text: 'Expense removed.' });
      await loadAll();
      onDataChanged();
    } catch (err) {
      onToast({ tone: 'error', text: friendlyErrorMessage(err) });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1A1614] tracking-tight">Expenses</h1>
          <p className="text-sm text-[#63534B] mt-1">
            Owner-only operating costs deducted from gross profit to calculate net profit.
          </p>
        </div>
        <div className="soft-card px-5 py-3 text-right self-start sm:self-auto">
          <p className="text-xs font-semibold text-[#63534B]">Total recorded</p>
          <p className="text-xl font-bold text-[#1A1614] tabular-nums">{formatNaira(totalAmount)}</p>
        </div>
      </div>

      <form onSubmit={handleAdd} className="soft-card p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[160px_200px_160px_1fr_auto] gap-3 items-end">
        <div>
          <label className={labelClass}>Date</label>
          <input type="date" className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} required />
        </div>
        <div>
          <label className={labelClass}>Category</label>
          <select className={inputClass} value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass}>Amount (₦)</label>
          <input
            type="number"
            min={0}
            step="0.01"
            placeholder="0"
            className={`${inputClass} tabular-nums`}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        </div>
        <div>
          <label className={labelClass}>Note (optional)</label>
          <input className={inputClass} placeholder="Brief description" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <PrimaryButton type="submit" disabled={saving}>
          <Plus className="w-4 h-4" />
          {saving ? 'Adding…' : 'Add'}
        </PrimaryButton>
      </form>

      {byCategory.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {byCategory.slice(0, 8).map(([cat, sum]) => (
            <div key={cat} className="soft-card p-4">
              <p className="text-xs font-medium text-[#63534B] truncate">{cat}</p>
              <p className="text-lg font-bold text-[#1A1614] tabular-nums mt-1">{formatNaira(sum)}</p>
            </div>
          ))}
        </div>
      )}

      {loading ? (
        <TableSkeleton rows={6} cols={5} />
      ) : expenses.length === 0 ? (
        <EmptyState
          icon={<Receipt className="w-6 h-6" />}
          title="No expenses recorded yet"
          description="Add your first operating expense above or import expenses.csv under Import."
        />
      ) : (
        <div className="soft-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#FFF8F3] border-b border-[#EFE0D6] text-xs text-[#5C4D46]">
                <tr>
                  <th className="py-3 px-5 font-semibold">Date</th>
                  <th className="py-3 px-4 font-semibold">Category</th>
                  <th className="py-3 px-4 font-semibold">Note</th>
                  <th className="py-3 px-4 font-semibold text-right">Amount</th>
                  <th className="py-3 px-5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4E8DF]">
                {expenses.map((e) => (
                  <tr key={e.expenseId} className="hover:bg-[#FFFBF8]">
                    <td className="py-3 px-5 text-[#5C4D46] tabular-nums whitespace-nowrap">
                      {formatDateLong(e.date)}
                    </td>
                    <td className="py-3 px-4 font-semibold text-[#1A1614] whitespace-nowrap">{e.category}</td>
                    <td className="py-3 px-4 text-[#63534B]">{e.note || '—'}</td>
                    <td className="py-3 px-4 text-right font-semibold tabular-nums whitespace-nowrap">
                      {formatNaira(e.amount)}
                    </td>
                    <td className="py-3 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDelete(e)}
                        aria-label="Delete expense"
                        className="p-1.5 rounded-lg text-[#63534B] hover:text-[#B91C1C] hover:bg-[#FEECEC]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
