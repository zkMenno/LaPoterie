import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Copy,
  MapPin,
  Plug,
  Plus,
  RotateCcw,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { HouseMeta } from '../../types';
import { navCodeForEvent } from '../../lib/navInput';
import { MOVE_KEY_DIR } from '../../lib/itemNudge';
import {
  ADD_PRESETS,
  FIXTURE_LABEL,
  currentSelectedDrafts,
  deleteSelectedGroup,
  describeGroup,
  duplicateSelectedGroup,
  groupPlates,
  planChanges,
  relocateGroup,
  resetFixturesToPlan,
  saveSelectedGroup,
  screenSideToAlong,
  selectFixtureGroup,
  setFixturePlacing,
  setFixtureStep,
  slideGroup,
  undoLastFixtureChange,
  useFixtureState,
  type PlateDraft,
} from '../../lib/wallFixtures';

const softBtn =
  'h-8 px-2 rounded-lg border border-stone-200 bg-white text-stone-700 text-[11px] font-medium flex items-center justify-center gap-1 hover:bg-stone-50 hover:border-stone-300 cursor-pointer disabled:opacity-50 disabled:cursor-default';
const padBtn =
  'h-9 rounded-lg border border-stone-200 bg-white text-stone-700 flex items-center justify-center hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 active:bg-emerald-100 cursor-pointer disabled:opacity-50';

/**
 * "Edit sockets & taps" panel (Menno 16/12). Select a socket, outdoor socket or tap in 3D, then drag it along the wall,
 * use the pad / keys, type a height, or tap another wall to move it there. Plan Electrique stays the reference:
 * the panel counts the changes and can reset the house to the plan.
 */
export function FixtureEditCard({ house, onClose }: { house: HouseMeta; onClose: () => void }) {
  const data = useFixtureState((s) => s.byHome[house.id]);
  const selectedGroupId = useFixtureState((s) => s.selectedGroupId);
  const placing = useFixtureState((s) => s.placing);
  const stepCm = useFixtureState((s) => s.stepCm);
  const undo = useFixtureState((s) => s.undo);
  const busy = useFixtureState((s) => s.busy);
  const error = useFixtureState((s) => s.error);
  const [confirmReset, setConfirmReset] = useState(false);

  const fixtures = data?.fixtures ?? [];
  const plan = data?.plan ?? [];
  const group = useMemo(() => (selectedGroupId ? groupPlates(fixtures, selectedGroupId) : []), [fixtures, selectedGroupId]);
  const drafts: PlateDraft[] = group.map((f) => ({ type: f.type, x: f.x, y: f.y, z: f.z, facing: f.facing, planKey: f.planKey || undefined }));
  const info = group.length ? describeGroup(house, drafts) : null;
  const changes = planChanges(fixtures, plan);
  const changeCount = changes.moved + changes.removed + changes.added;
  const groupMoved = useMemo(() => {
    if (!group.length || !group.every((f) => f.planKey)) return group.length > 0 && group.some((f) => !f.planKey);
    const byKey = new Map(plan.map((p) => [p.planKey, p]));
    return group.some((f) => {
      const p = byKey.get(f.planKey);
      return !p || p.facing !== f.facing || Math.abs(p.x - f.x) > 0.005 || Math.abs(p.y - f.y) > 0.005 || Math.abs(p.z - f.z) > 0.005;
    });
  }, [group, plan]);

  const [heightDraft, setHeightDraft] = useState('');
  useEffect(() => setHeightDraft(info ? String(info.heightCm) : ''), [info?.heightCm, selectedGroupId]); // eslint-disable-line react-hooks/exhaustive-deps

  const step = stepCm / 100;
  // Build on the latest position, also while an earlier move is still saving.
  const slide = (dir: 'left' | 'right') => {
    const base = currentSelectedDrafts();
    if (!base.length) return;
    const sign = screenSideToAlong(house, base[0].facing, dir);
    void saveSelectedGroup(slideGroup(base, sign * step));
  };
  const raise = (dy: number) => {
    const base = currentSelectedDrafts();
    if (!base.length) return;
    const first = base[0];
    void saveSelectedGroup(relocateGroup(base, 0, { x: first.x, z: first.z, facing: first.facing }, dy));
  };
  const commitHeight = () => {
    const cm = Number(heightDraft);
    if (!drafts.length || !Number.isFinite(cm) || info == null || Math.round(cm) === info.heightCm) return;
    const clamped = Math.min(260, Math.max(5, cm));
    raise(clamped / 100 - currentSelectedDrafts()[0].y);
  };

  // Keys while a fixture is selected: ← → / A D (Q D) along the wall, ↑ ↓ / W S (Z S) height, Del delete, Ctrl+Z undo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        void undoLastFixtureChange();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (placing) setFixturePlacing(null);
        else if (selectedGroupId) selectFixtureGroup(null);
        else onClose();
        return;
      }
      if (!selectedGroupId || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        void deleteSelectedGroup();
        return;
      }
      const dir = MOVE_KEY_DIR[navCodeForEvent(e)];
      if (!dir) return;
      e.preventDefault();
      if (dir === 'left' || dir === 'right') slide(dir);
      else raise(dir === 'up' ? step : -step);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <aside
      aria-label="Edit sockets and taps"
      className="animate-slide-in-left fixed z-30 pointer-events-auto bg-white/97 sm:backdrop-blur-md border border-stone-200/90 shadow-xl rounded-2xl flex flex-col overflow-hidden
        left-3 right-3 bottom-24 max-h-[46dvh]
        sm:right-auto sm:w-[320px] lg:left-[88px] lg:bottom-auto lg:top-(--lp-panel-top) lg:max-h-[calc(100dvh-var(--lp-panel-top)-12px)]"
    >
      <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-stone-200/80 bg-stone-50/80">
        <div className="w-8 h-8 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
          <Plug className="w-4 h-4" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-stone-900 leading-tight">Sockets & taps</div>
          <div className="text-[11px] text-stone-500">House {house.id}</div>
        </div>
        <button type="button" onClick={onClose} className="w-8 h-8 rounded-lg flex items-center justify-center text-stone-500 hover:bg-stone-200/70 cursor-pointer" aria-label="Stop editing sockets and taps" title="Done (Esc)">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 text-xs">
        {error && <div className="px-2.5 py-1.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-[11px]">{error}</div>}

        {placing && (
          <div className="px-2.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] flex items-center gap-2">
            <MapPin className="w-3.5 h-3.5 shrink-0" />
            <span className="flex-1">
              {placing.kind === 'add' ? 'Tap the wall where it goes.' : 'Tap the wall to move it there.'}
            </span>
            <button type="button" onClick={() => setFixturePlacing(null)} className="underline cursor-pointer">
              Cancel
            </button>
          </div>
        )}

        {group.length > 0 && info ? (
          <section className="space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-[13px] font-semibold text-stone-900">
                  {group.length > 1 && group.every((f) => f.type === group[0].type) ? `${group.length} × ` : ''}
                  {group.length > 1 && !group.every((f) => f.type === group[0].type)
                    ? group.map((f) => FIXTURE_LABEL[f.type]).join(' + ')
                    : FIXTURE_LABEL[group[0].type]}
                </div>
                <div className="text-[11px] text-stone-500">
                  {info.roomName ?? 'Outside'} · {info.wallLabel}
                </div>
              </div>
              {groupMoved && (
                <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[10px] font-semibold" title="Not where Plan Electrique has it">
                  {group.some((f) => !f.planKey) ? 'Added' : 'Moved'}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="text-[11px] text-stone-500">Height above floor</span>
                <div className="relative">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={5}
                    max={260}
                    value={heightDraft}
                    onChange={(e) => setHeightDraft(e.target.value)}
                    onBlur={commitHeight}
                    onKeyDown={(e) => e.key === 'Enter' && commitHeight()}
                    className="w-full h-8 pl-2 pr-8 rounded-lg border border-stone-200 text-xs tabular-nums"
                    aria-label="Height above floor in cm"
                  />
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-stone-400">cm</span>
                </div>
              </label>
              <div className="space-y-1">
                <span className="block text-[11px] text-stone-500">To nearest corner</span>
                <div className="h-8 flex items-center text-xs font-medium text-stone-800 tabular-nums">
                  {info.cornerCm != null ? `≈ ${info.cornerCm} cm` : '—'}
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3 pt-2.5 border-t border-stone-200">
              <div className="grid grid-cols-3 gap-1 w-[120px] shrink-0" role="group" aria-label="Move fixture">
                <span />
                <button type="button" disabled={busy} onClick={() => raise(step)} className={padBtn} aria-label={`Up ${stepCm} cm`} title="Higher (↑ / W / Z)">
                  <ArrowUp className="w-4 h-4" />
                </button>
                <span />
                <button type="button" disabled={busy} onClick={() => slide('left')} className={padBtn} aria-label={`Left along the wall ${stepCm} cm`} title="Left along the wall (← / A / Q)">
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <button type="button" disabled={busy} onClick={() => raise(-step)} className={padBtn} aria-label={`Down ${stepCm} cm`} title="Lower (↓ / S)">
                  <ArrowDown className="w-4 h-4" />
                </button>
                <button type="button" disabled={busy} onClick={() => slide('right')} className={padBtn} aria-label={`Right along the wall ${stepCm} cm`} title="Right along the wall (→ / D)">
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="inline-flex rounded-lg bg-stone-100 p-0.5" role="group" aria-label="Move step">
                  {([1, 5, 10] as const).map((cm) => (
                    <button
                      key={cm}
                      type="button"
                      aria-pressed={stepCm === cm}
                      onClick={() => setFixtureStep(cm)}
                      className={`h-6 px-2 rounded-md text-[11px] font-medium tabular-nums cursor-pointer ${stepCm === cm ? 'bg-white text-emerald-800 shadow-xs' : 'text-stone-600'}`}
                    >
                      {cm} cm
                    </button>
                  ))}
                </div>
                <p className="text-[11px] leading-snug text-stone-500">Drag it along the wall, or use the arrow keys / WASD / ZQSD.</p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              <button type="button" disabled={busy} onClick={() => setFixturePlacing({ kind: 'move' })} className={softBtn} title="Then tap any wall, in any room">
                <MapPin className="w-3.5 h-3.5" /> Other wall
              </button>
              <button type="button" disabled={busy} onClick={() => void duplicateSelectedGroup()} className={softBtn}>
                <Copy className="w-3.5 h-3.5" /> Duplicate
              </button>
              <button type="button" disabled={busy} onClick={() => void deleteSelectedGroup()} className={`${softBtn} !text-red-700 hover:!bg-red-50`}>
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
            </div>
          </section>
        ) : (
          !placing && <p className="text-[11px] text-stone-600 leading-relaxed">Tap a socket, an outdoor socket or a tap to select it.</p>
        )}

        <section className="space-y-1.5 pt-2.5 border-t border-stone-200">
          <div className="text-[11px] font-semibold text-stone-500 uppercase tracking-wide">Add</div>
          <div className="grid grid-cols-2 gap-1.5">
            {ADD_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={busy}
                aria-pressed={placing?.kind === 'add' && placing.preset === p.id}
                onClick={() => setFixturePlacing({ kind: 'add', preset: p.id })}
                className={`${softBtn} ${placing?.kind === 'add' && placing.preset === p.id ? '!bg-emerald-50 !border-emerald-300 !text-emerald-800' : ''}`}
              >
                <Plus className="w-3.5 h-3.5" /> {p.label}
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-1.5 pt-2.5 border-t border-stone-200 text-[11px] text-stone-600">
          {plan.length > 0 ? (
            <div>
              {changeCount === 0
                ? 'Same as Plan Electrique.'
                : `Changed from Plan Electrique: ${[
                    changes.moved && `${changes.moved} moved`,
                    changes.removed && `${changes.removed} removed`,
                    changes.added && `${changes.added} added`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}.`}
            </div>
          ) : (
            <div>No electrical plan for this house yet: add your own sockets and taps.</div>
          )}
          <div className="flex items-center gap-1.5">
            <button type="button" disabled={!undo || busy} onClick={() => void undoLastFixtureChange()} className={softBtn} title="Undo the last change (Ctrl+Z)">
              <Undo2 className="w-3.5 h-3.5" /> Undo{undo ? ` ${undo.label.toLowerCase()}` : ''}
            </button>
            {plan.length > 0 && changeCount > 0 && !confirmReset && (
              <button type="button" disabled={busy} onClick={() => setConfirmReset(true)} className={softBtn}>
                <RotateCcw className="w-3.5 h-3.5" /> Reset to plan
              </button>
            )}
            {confirmReset && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmReset(false);
                    void resetFixturesToPlan();
                  }}
                  className={`${softBtn} !bg-red-600 !text-white !border-red-600`}
                >
                  Reset all {changeCount}
                </button>
                <button type="button" onClick={() => setConfirmReset(false)} className={softBtn}>
                  Keep
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    </aside>
  );
}
