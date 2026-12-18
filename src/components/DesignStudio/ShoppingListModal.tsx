import { useMemo, useState } from 'react';
import { Download, ExternalLink, ShoppingBag, X } from 'lucide-react';
import type { ItemStatus, PlacedItem } from '../../types';

interface ShoppingListModalProps {
  items: PlacedItem[];
  defaultHomeId: number;
  onSelectItem: (item: PlacedItem) => void;
  onClose: () => void;
}

const STATUSES: Array<'All' | ItemStatus> = ['All', 'Idea', 'Approved', 'Ordered', 'Delivered'];

const STATUS_BADGE: Record<ItemStatus, string> = {
  Idea: 'bg-stone-100 text-stone-700',
  Approved: 'bg-sky-100 text-sky-800',
  Ordered: 'bg-amber-100 text-amber-800',
  Delivered: 'bg-emerald-100 text-emerald-800',
};

function csvCell(val: string | number): string {
  let str = String(val ?? '');
  // Guard against spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function ShoppingListModal({
  items,
  defaultHomeId,
  onSelectItem,
  onClose,
}: ShoppingListModalProps) {
  // Own house only (prices are private per house).
  const homeId = defaultHomeId;
  const [statusFilter, setStatusFilter] = useState<'All' | ItemStatus>('All');
  const [groupBy, setGroupBy] = useState<'room' | 'status'>('room');

  const filtered = useMemo(() => {
    return items.filter((it) => {
      if (it.homeId !== homeId) return false;
      if (statusFilter !== 'All' && it.status !== statusFilter) return false;
      return true;
    });
  }, [items, homeId, statusFilter]);

  const groups = useMemo(() => {
    const map = new Map<string, PlacedItem[]>();
    for (const it of filtered) {
      const key = groupBy === 'room' ? it.roomName || 'Unassigned' : it.status;
      const list = map.get(key) ?? [];
      list.push(it);
      map.set(key, list);
    }
    return Array.from(map.entries()).map(([label, list]) => ({
      label,
      items: list,
      subtotal: list.reduce((acc, x) => acc + (x.priceEur || 0), 0),
    }));
  }, [filtered, groupBy]);

  const grandTotal = useMemo(
    () => filtered.reduce((acc, x) => acc + (x.priceEur || 0), 0),
    [filtered]
  );

  const exportCsv = () => {
    const headers = [
      'House',
      'Room',
      'Item',
      'Store',
      'Status',
      'Mount',
      'W (cm)',
      'D (cm)',
      'H (cm)',
      'Drop (cm)',
      'Price (EUR)',
      'Placed By',
      'Product URL',
      'Notes',
    ];
    const rows = filtered.map((it) => [
      `House ${it.homeId}`,
      it.roomName || 'Unassigned',
      it.name,
      it.store,
      it.status,
      it.mountType === 'ceiling' ? `ceiling (${it.ceilingMount})` : it.mountType,
      it.widthCm,
      it.depthCm,
      it.heightCm,
      it.mountType === 'ceiling' ? it.dropCm : '',
      it.priceEur.toFixed(2),
      it.placedByName,
      it.productUrl,
      it.notes,
    ]);

    const csv =
      '\uFEFF' +
      [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lapoterie-house${homeId}-shopping-list.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-stone-950/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-stone-200 w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2 bg-stone-50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-700 text-white flex items-center justify-center">
              <ShoppingBag className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-stone-900">Shopping List &amp; Budget Tracker</h2>
              <p className="text-xs text-stone-500">
                House {homeId} · {filtered.length} item{filtered.length === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={exportCsv}
              disabled={filtered.length === 0}
              className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-200 cursor-pointer"
              aria-label="Close shopping list"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="px-5 py-2.5 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1">
            <span className="px-2.5 py-1 rounded-lg font-medium bg-stone-900 text-white">House {homeId}</span>

            <span className="mx-1 text-stone-300">|</span>

            {STATUSES.map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`px-2 py-1 rounded-lg font-medium cursor-pointer ${
                  statusFilter === st
                    ? 'bg-emerald-700 text-white'
                    : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <span className="text-stone-500">Group:</span>
            {(['room', 'status'] as const).map((g) => (
              <button
                key={g}
                onClick={() => setGroupBy(g)}
                className={`px-2 py-1 rounded-lg capitalize font-medium cursor-pointer ${
                  groupBy === g ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-600'
                }`}
              >
                {g}
              </button>
            ))}
          </div>
        </div>

        {/* Grouped list */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {groups.map((grp) => (
            <div key={grp.label} className="border border-stone-200 rounded-xl overflow-hidden">
              <div className="px-3.5 py-2 bg-stone-50 border-b border-stone-200 flex items-center justify-between text-xs font-semibold text-stone-800">
                <span>
                  {grp.label} ({grp.items.length})
                </span>
                <span>€{grp.subtotal.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</span>
              </div>
              <div className="divide-y divide-stone-100">
                {grp.items.map((it) => (
                  <div
                    key={it.id}
                    onClick={() => {
                      onSelectItem(it);
                      onClose();
                    }}
                    className="px-3.5 py-2 flex items-center justify-between gap-3 hover:bg-stone-50 cursor-pointer text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-stone-900 truncate flex items-center gap-1.5">
                        <span>{it.name}</span>
                        {it.productUrl && (
                          <a
                            href={it.productUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="text-emerald-700 hover:text-emerald-900"
                            title="Open product link"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                      <div className="text-[11px] text-stone-500">
                        {it.store || '—'} · {it.widthCm}×{it.depthCm}×{it.heightCm} cm · {it.roomName || 'Unassigned'}
                      </div>
                    </div>

                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${STATUS_BADGE[it.status]}`}>
                      {it.status}
                    </span>

                    <div className="w-20 text-right font-semibold text-stone-900">
                      €{it.priceEur.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}

          {groups.length === 0 && (
            <div className="text-center py-12 text-xs text-stone-400">
              No items placed in House {homeId} matching this filter yet.
            </div>
          )}
        </div>

        {/* Grand Total Footer */}
        <div className="px-5 py-3 border-t border-stone-200 bg-emerald-50/70 flex items-center justify-between">
          <div className="text-xs text-emerald-900">
            Showing <strong>{filtered.length}</strong> items in <strong>House {homeId}</strong>
          </div>
          <div className="text-base font-bold text-emerald-900">
            Total: €{grandTotal.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
          </div>
        </div>
      </div>
    </div>
  );
}
