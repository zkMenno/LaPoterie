import { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  BookmarkPlus,
  Check,
  FolderKanban,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import type { DesignScenario, ScenarioComparison } from '../../api';
import { confirmAction } from '../ConfirmDialog';

interface ScenariosPanelProps {
  homeId: number;
  scenarios: DesignScenario[];
  loading: boolean;
  currentItemCount: number;
  currentTotalEur: number;
  onSaveScenario: (name: string, description: string) => Promise<DesignScenario | null>;
  onApplyScenario: (scenario: DesignScenario) => Promise<boolean>;
  onDeleteScenario: (scenario: DesignScenario) => Promise<boolean>;
  onCompareScenarios: (idA: number, idB: number) => Promise<ScenarioComparison>;
  onClose: () => void;
}

export function ScenariosPanel({
  homeId,
  scenarios,
  loading,
  currentItemCount,
  currentTotalEur,
  onSaveScenario,
  onApplyScenario,
  onDeleteScenario,
  onCompareScenarios,
  onClose,
}: ScenariosPanelProps) {
  const [tab, setTab] = useState<'list' | 'compare'>('list');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmApplyId, setConfirmApplyId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Compare state
  const [compareA, setCompareA] = useState<number | ''>('');
  const [compareB, setCompareB] = useState<number | ''>('');
  const [comparison, setComparison] = useState<ScenarioComparison | null>(null);
  const [comparing, setComparing] = useState(false);

  // Auto-select first two scenarios when switching to compare tab
  useEffect(() => {
    if (scenarios.length >= 2) {
      if (compareA === '' || !scenarios.some((s) => s.id === compareA)) {
        setCompareA(scenarios[1].id);
      }
      if (compareB === '' || !scenarios.some((s) => s.id === compareB)) {
        setCompareB(scenarios[0].id);
      }
    } else {
      setCompareA('');
      setCompareB('');
      setComparison(null);
    }
  }, [scenarios, compareA, compareB]);

  useEffect(() => {
    if (tab !== 'compare' || typeof compareA !== 'number' || typeof compareB !== 'number') {
      return;
    }
    let active = true;
    setComparing(true);
    setError(null);
    onCompareScenarios(compareA, compareB)
      .then((res) => {
        if (active) setComparison(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Comparison failed');
      })
      .finally(() => {
        if (active) setComparing(false);
      });
    return () => {
      active = false;
    };
  }, [tab, compareA, compareB, onCompareScenarios]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    setError(null);
    try {
      await onSaveScenario(trimmed, description.trim());
      setName('');
      setDescription('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save scenario');
    } finally {
      setSaving(false);
    }
  };

  const handleApply = async (s: DesignScenario) => {
    setBusyId(s.id);
    setError(null);
    try {
      await onApplyScenario(s);
      setConfirmApplyId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply scenario');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (s: DesignScenario) => {
    if (!(await confirmAction({ title: `Delete saved design "${s.name}"?`, body: 'The furniture in the house now stays as it is. Only this saved snapshot is removed.' }))) return;
    setBusyId(s.id);
    setError(null);
    try {
      await onDeleteScenario(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete scenario');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <aside className="absolute top-20 lg:top-(--lp-panel-top) left-3 lg:left-[88px] bottom-20 lg:bottom-4 z-20 w-96 max-w-[calc(100vw-1.5rem)] bg-white/96 sm:backdrop-blur-md border border-stone-200/90 shadow-xl rounded-2xl flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-stone-200 bg-emerald-950 text-emerald-50 flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <FolderKanban className="w-4 h-4 text-emerald-300 shrink-0" />
          <div className="min-w-0">
            <div className="text-sm font-semibold leading-tight truncate">
              Design Scenarios · House #{homeId}
            </div>
            <div className="text-[11px] text-emerald-200/80">
              Live: {currentItemCount} items · €{Math.round(currentTotalEur).toLocaleString('fr-FR')}
            </div>
          </div>
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-emerald-800 text-emerald-200 cursor-pointer"
          title="Close Scenarios"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tabs */}
      <div className="px-3 pt-2.5 pb-2 border-b border-stone-100 flex items-center gap-1.5 bg-stone-50/70">
        <button
          type="button"
          onClick={() => setTab('list')}
          className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
            tab === 'list'
              ? 'bg-emerald-700 text-white shadow-xs'
              : 'bg-white text-stone-600 hover:bg-stone-100 border border-stone-200'
          }`}
        >
          Saved ({scenarios.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('compare')}
          disabled={scenarios.length < 2}
          className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
            tab === 'compare'
              ? 'bg-emerald-700 text-white shadow-xs'
              : 'bg-white text-stone-600 hover:bg-stone-100 border border-stone-200'
          }`}
        >
          <ArrowRightLeft className="w-3.5 h-3.5" />
          Compare A vs B
        </button>
      </div>

      {error && (
        <div className="mx-3 mt-2 px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
          {error}
        </div>
      )}

      {tab === 'list' ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {/* Save current layout form */}
          <form
            onSubmit={handleSave}
            className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200/80 space-y-2"
          >
            <div className="text-xs font-semibold text-emerald-950 flex items-center gap-1.5">
              <BookmarkPlus className="w-3.5 h-3.5 text-emerald-700" />
              Snapshot current layout
            </div>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Option A — Warm Oak & Linen"
              maxLength={120}
              className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-stone-300 text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional notes (budget focus, sofa layout…)"
              maxLength={500}
              className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-stone-300 text-xs text-stone-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="w-full py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
            >
              {saving ? 'Saving snapshot…' : 'Save Scenario Snapshot'}
            </button>
          </form>

          {/* Saved scenarios list */}
          {loading ? (
            <div className="text-xs text-stone-500 text-center py-6">Loading scenarios…</div>
          ) : scenarios.length === 0 ? (
            <div className="text-xs text-stone-500 text-center py-6 px-4">
              No saved scenarios for House #{homeId} yet. Save your current layout as Option A to compare alternatives.
            </div>
          ) : (
            <div className="space-y-2">
              {scenarios.map((s) => {
                const confirming = confirmApplyId === s.id;
                const isBusy = busyId === s.id;
                return (
                  <div
                    key={s.id}
                    className="p-3 rounded-xl border border-stone-200 bg-white hover:border-emerald-300 transition space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-stone-900 truncate">{s.name}</div>
                        {s.description && (
                          <div className="text-[11px] text-stone-500 mt-0.5 line-clamp-2">
                            {s.description}
                          </div>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs font-bold text-emerald-800">
                          €{Math.round(s.totalEur).toLocaleString('fr-FR')}
                        </div>
                        <div className="text-[10px] text-stone-500">{s.itemCount} items</div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-stone-100">
                      <span className="text-[10px] text-stone-400 truncate">
                        {s.createdByName ? `by ${s.createdByName} · ` : ''}
                        {s.createdAt.slice(0, 10)}
                      </span>
                      <div className="flex items-center gap-1">
                        {confirming ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleApply(s)}
                              className="px-2 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              Confirm
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmApplyId(null)}
                              className="px-2 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-[11px] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmApplyId(s.id)}
                              className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                              title="Load this scenario into live layout (can Undo with Ctrl+Z)"
                            >
                              <Play className="w-3 h-3" />
                              Apply
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDelete(s)}
                              className="p-1 rounded-lg text-stone-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                              title="Delete scenario"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {/* Scenario A vs B selectors */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-stone-500 mb-1">
                Option A (Baseline)
              </label>
              <select
                value={compareA}
                onChange={(e) => setCompareA(Number(e.target.value))}
                className="w-full px-2 py-1.5 rounded-lg border border-stone-300 bg-white text-xs text-stone-900"
              >
                {scenarios.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-stone-500 mb-1">
                Option B (Candidate)
              </label>
              <select
                value={compareB}
                onChange={(e) => setCompareB(Number(e.target.value))}
                className="w-full px-2 py-1.5 rounded-lg border border-stone-300 bg-white text-xs text-stone-900"
              >
                {scenarios.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {comparing ? (
            <div className="text-xs text-stone-500 text-center py-6">Comparing scenarios…</div>
          ) : comparison ? (
            <>
              {/* Side-by-side summary cards */}
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2.5 rounded-xl bg-stone-50 border border-stone-200">
                  <div className="text-[10px] font-semibold text-stone-500 truncate">
                    A · {comparison.scenarioA.name}
                  </div>
                  <div className="text-sm font-bold text-stone-900 mt-0.5">
                    €{Math.round(comparison.scenarioA.totalEur).toLocaleString('fr-FR')}
                  </div>
                  <div className="text-[11px] text-stone-500">
                    {comparison.scenarioA.itemCount} items
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <div className="text-[10px] font-semibold text-emerald-800 truncate">
                    B · {comparison.scenarioB.name}
                  </div>
                  <div className="text-sm font-bold text-emerald-950 mt-0.5">
                    €{Math.round(comparison.scenarioB.totalEur).toLocaleString('fr-FR')}
                  </div>
                  <div className="text-[11px] text-emerald-700">
                    {comparison.scenarioB.itemCount} items
                  </div>
                </div>
              </div>

              {/* Delta banner */}
              <div className="p-2.5 rounded-xl bg-stone-900 text-white flex items-center justify-between text-xs">
                <div>
                  <span className="text-stone-400">Budget Δ (B − A): </span>
                  <span
                    className={`font-bold ${
                      comparison.budgetDeltaEur > 0
                        ? 'text-rose-300'
                        : comparison.budgetDeltaEur < 0
                          ? 'text-emerald-300'
                          : 'text-stone-200'
                    }`}
                  >
                    {comparison.budgetDeltaEur > 0 ? '+' : ''}€
                    {Math.round(comparison.budgetDeltaEur).toLocaleString('fr-FR')}
                  </span>
                </div>
                <div className="text-[11px] text-stone-300">
                  {comparison.itemCountDelta > 0 ? '+' : ''}
                  {comparison.itemCountDelta} items · {comparison.keptCount} kept
                </div>
              </div>

              {/* Added in B */}
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-emerald-800">
                  Added in Option B ({comparison.added.reduce((a, x) => a + x.quantity, 0)})
                </div>
                {comparison.added.length === 0 ? (
                  <div className="text-[11px] text-stone-400 italic">No added items</div>
                ) : (
                  <div className="space-y-1">
                    {comparison.added.map((it, idx) => (
                      <div
                        key={`add-${idx}`}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-between text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-emerald-950">
                            +{it.quantity} {it.name}
                          </span>
                          {it.roomName && (
                            <span className="text-[10px] text-emerald-700 ml-1.5">({it.roomName})</span>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-emerald-900 shrink-0">
                          +€{Math.round(it.totalEur).toLocaleString('fr-FR')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Removed from A */}
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-rose-800">
                  Removed from Option A ({comparison.removed.reduce((a, x) => a + x.quantity, 0)})
                </div>
                {comparison.removed.length === 0 ? (
                  <div className="text-[11px] text-stone-400 italic">No removed items</div>
                ) : (
                  <div className="space-y-1">
                    {comparison.removed.map((it, idx) => (
                      <div
                        key={`rem-${idx}`}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200/70 flex items-center justify-between text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-rose-950">
                            −{it.quantity} {it.name}
                          </span>
                          {it.roomName && (
                            <span className="text-[10px] text-rose-700 ml-1.5">({it.roomName})</span>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-rose-900 shrink-0">
                          −€{Math.round(it.totalEur).toLocaleString('fr-FR')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}
    </aside>
  );
}
