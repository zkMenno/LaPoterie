import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  FlipHorizontal2,
  Globe,
  Lock,
  Move,
  Pencil,
  RotateCcw,
  RotateCw,
  Ruler,
  ShoppingBag,
  StickyNote,
  Tag,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type { CeilingMount, HouseMeta, ItemStatus, PlacedItem } from '../../types';
import { extensionCmFor, setTableExtended, useExtendedTables } from '../../lib/tableExtension';
import { ROTATION_STEPS_DEG, pushOutOfWalls, type RotationStepDeg } from '../../lib/snapAndMeasure';
import { FLOOR_TOP_Y, getCeilingInfoAt, getWallReadout } from './snapping';
import { itemFrontBearing, screenNudgeToHouseLocal, type NudgeDir } from '../../lib/itemNudge';

interface ItemInfoCardProps {
  item: PlacedItem;
  house: HouseMeta;
  canEdit: boolean;
  /** True when signed in as an owner/editor of this house while currently in View mode. */
  canStartEdit?: boolean;
  /** True when the Design toolbar occupies the top bar above left-rail drawers. */
  inDesignMode?: boolean;
  rotationStepDeg?: RotationStepDeg;
  onChangeRotationStep?: (step: RotationStepDeg) => void;
  onStartEdit?: () => void;
  /** Close without saving anything (read-only card). */
  onClose: () => void;
  /** Close after all drafts are saved (Done, ×, Esc, Enter outside a field). Shows the confirmation toast. */
  onDone?: () => void;
  /** Resolves true when the server accepted the change. */
  onUpdate: (item: PlacedItem, patch: Partial<PlacedItem>) => Promise<boolean | void>;
  onDuplicate: (item: PlacedItem) => Promise<void>;
  /** Asks for confirmation first, then deletes. */
  onDelete: (item: PlacedItem) => Promise<void>;
  onReplaceWithUrl?: (item: PlacedItem) => void;
  /** House-local move in metres. */
  onNudge: (item: PlacedItem, dxM: number, dzM: number) => void;
  /** Shared with the move keys. */
  nudgeStepCm?: 1 | 5 | 10;
  onChangeNudgeStep?: (cm: 1 | 5 | 10) => void;
  onRotate: (item: PlacedItem, deltaRad: number) => void;
  onRotateByStep?: (item: PlacedItem, stepDeg: RotationStepDeg, direction: 1 | -1) => void;
  onToast?: (message: string, tone?: 'info' | 'success' | 'error') => void;
  /** Lets App's Enter/Esc shortcuts close through the same save-then-close path as Done. */
  registerDone?: (done: (() => Promise<void>) | null) => void;
}

const STATUS_OPTIONS: ItemStatus[] = ['Idea', 'Approved', 'Ordered', 'Delivered'];

type DraftKey = 'name' | 'store' | 'priceEur' | 'productUrl' | 'notes' | 'widthCm' | 'depthCm' | 'heightCm';
type Drafts = Record<DraftKey, string>;

const DRAFT_LABEL: Record<DraftKey, string> = {
  name: 'name',
  store: 'store',
  priceEur: 'price',
  productUrl: 'product link',
  notes: 'notes',
  widthCm: 'width',
  depthCm: 'depth',
  heightCm: 'height',
};

function draftsFrom(item: PlacedItem): Drafts {
  return {
    name: item.name,
    store: item.store,
    priceEur: String(item.priceEur),
    productUrl: item.productUrl,
    notes: item.notes,
    widthCm: String(item.widthCm),
    depthCm: String(item.depthCm),
    heightCm: String(item.heightCm),
  };
}

/** Patch for every draft that differs from the saved item and is valid. */
function patchFromDrafts(item: PlacedItem, d: Drafts): { patch: Partial<PlacedItem>; changed: DraftKey[] } {
  const patch: Partial<PlacedItem> = {};
  const changed: DraftKey[] = [];
  const name = d.name.trim();
  if (name && name !== item.name) {
    patch.name = name;
    changed.push('name');
  }
  for (const key of ['store', 'productUrl', 'notes'] as const) {
    const v = d[key].trim();
    if (v !== item[key]) {
      patch[key] = v;
      changed.push(key);
    }
  }
  const price = Number(d.priceEur);
  if (d.priceEur.trim() !== '' && Number.isFinite(price) && price >= 0 && price !== item.priceEur) {
    patch.priceEur = price;
    changed.push('priceEur');
  }
  for (const key of ['widthCm', 'depthCm', 'heightCm'] as const) {
    const n = Number(d[key]);
    if (Number.isFinite(n) && n >= 1 && n !== item[key]) {
      patch[key] = n;
      changed.push(key);
    }
  }
  return { patch, changed };
}

const inputCls =
  'w-full h-8 px-2.5 border border-stone-200 rounded-lg bg-white text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600';
const noSpin = '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';
const padBtn =
  'h-9 rounded-lg border border-stone-200 bg-white text-stone-700 flex items-center justify-center hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 active:bg-emerald-100 cursor-pointer';
const softBtn =
  'h-8 rounded-lg bg-white border border-stone-200 hover:bg-stone-100 text-[11px] font-medium text-stone-700 flex items-center justify-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600';

function Section({ icon, title, aside, children }: { icon: ReactNode; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2.5 pt-4 border-t border-stone-200 first-of-type:pt-0 first-of-type:border-t-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500 uppercase tracking-wide">
          <span className="text-emerald-700">{icon}</span>
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="px-1 py-px rounded border border-stone-200 bg-stone-50 font-sans text-[10px] text-stone-500">{children}</kbd>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1 min-w-0">
      <span className="block text-[11px] text-stone-500">{label}</span>
      {children}
    </label>
  );
}

export function ItemInfoCard({
  item,
  house,
  canEdit,
  canStartEdit = false,
  inDesignMode = false,
  rotationStepDeg = 15,
  onChangeRotationStep,
  onStartEdit,
  onClose,
  onDone,
  onUpdate,
  onDuplicate,
  onDelete,
  onReplaceWithUrl,
  onNudge,
  nudgeStepCm = 5,
  onChangeNudgeStep,
  onRotate,
  onRotateByStep,
  onToast,
  registerDone,
}: ItemInfoCardProps) {
  const leafCm = extensionCmFor(item);
  const isExtended = useExtendedTables().has(item.id);

  // Local drafts, saved on blur / Enter / Done — never on every keystroke.
  const [drafts, setDrafts] = useState<Drafts>(() => draftsFrom(item));
  const [dropCm, setDropCm] = useState(String(item.dropCm));
  const [wallFloorCm, setWallFloorCm] = useState('100');
  const prevItemRef = useRef(item);
  // Values already on their way to the server, so blur + Done never send the same change twice.
  const inflightRef = useRef<{ values: Partial<Drafts>; tasks: Set<Promise<unknown>> }>({ values: {}, tasks: new Set() });

  useEffect(() => {
    const prev = prevItemRef.current;
    prevItemRef.current = item;
    const fresh = draftsFrom(item);
    if (prev.id !== item.id) {
      setDrafts(fresh);
    } else {
      // Same item, new server version: take the new value only where the user is not mid-edit,
      // so a save of one field never wipes what they are typing in another.
      const before = draftsFrom(prev);
      setDrafts((curr) => {
        const next = { ...curr };
        for (const k of Object.keys(fresh) as DraftKey[]) {
          if (curr[k] === before[k]) next[k] = fresh[k];
        }
        return next;
      });
    }
    setDropCm(String(item.dropCm));
    setWallFloorCm(String(Math.max(0, Math.round((item.y - item.heightCm / 200 - FLOOR_TOP_Y) * 100))));
  }, [item]);

  const setDraft = (key: DraftKey) => (value: string) => setDrafts((d) => ({ ...d, [key]: value }));

  const wallReadout = useMemo(
    () => (item.mountType === 'wall' ? getWallReadout(house, item) : null),
    [house, item]
  );

  const ceilingInfo = useMemo(
    () => (item.mountType === 'ceiling' ? getCeilingInfoAt(house, item.x, item.z) : null),
    [house, item.mountType, item.x, item.z]
  );

  // An extended table is view-only: fold it first, so nudge/rotate never act on a shape the user is not seeing.
  const editableAndUnlocked = canEdit && !item.isLocked && !isExtended;
  const front = itemFrontBearing(house, item.rotationY);
  /** Model 90°: turn the model in its box and swap width/depth; a floor item is pushed back out of any wall it now cuts. */
  const quarterModelPatch = (): Partial<PlacedItem> => {
    const patch: Partial<PlacedItem> = { modelRotationY: turnModel(Math.PI / 2), widthCm: item.depthCm, depthCm: item.widthCm };
    if (item.mountType !== 'floor') return patch;
    const out = pushOutOfWalls(house, item.x, item.z, { ...item, widthCm: item.depthCm, depthCm: item.widthCm });
    return out.pushed ? { ...patch, x: Number(out.x.toFixed(3)), z: Number(out.z.toFixed(3)) } : patch;
  };
  /** New model-in-box rotation, kept in [0, 2π). */
  const turnModel = (delta: number) => {
    const r = ((item.modelRotationY ?? 0) + delta) % (Math.PI * 2);
    return Number((r < 0 ? r + Math.PI * 2 : r).toFixed(4));
  };
  const nudge = (dir: NudgeDir) => {
    const [dx, dz] = screenNudgeToHouseLocal(house, dir, nudgeStepCm / 100);
    onNudge(item, dx, dz);
  };

  /** Save a patch now and confirm with a toast. */
  const save = async (patch: Partial<PlacedItem>, what: string, message?: string): Promise<boolean> => {
    const ok = await onUpdate(item, patch).catch(() => false);
    if (ok !== false) onToast?.(message ?? `Saved ${what}`, 'success');
    return ok !== false;
  };

  /** Save every changed draft field. Returns false if the server refused. */
  const saveDrafts = async (opts: { toast: boolean }): Promise<boolean> => {
    if (!canEdit) return true;
    const inflight = inflightRef.current;
    const { patch, changed: all } = patchFromDrafts(item, drafts);
    const changed = all.filter((k) => inflight.values[k] !== drafts[k]);
    if (changed.length === 0) return true;
    const sendPatch: Partial<PlacedItem> = {};
    for (const k of changed) {
      (sendPatch as Record<string, unknown>)[k] = patch[k];
      inflight.values[k] = drafts[k];
    }
    const task = onUpdate(item, sendPatch).catch(() => false);
    inflight.tasks.add(task);
    const ok = await task;
    inflight.tasks.delete(task);
    for (const k of changed) if (inflight.values[k] === drafts[k]) delete inflight.values[k];
    if (ok !== false && opts.toast) onToast?.(`Saved ${changed.map((k) => DRAFT_LABEL[k]).join(', ')}`, 'success');
    return ok !== false;
  };

  const handleDone = async () => {
    if (!canEdit) {
      onClose();
      return;
    }
    const pending = [...inflightRef.current.tasks];
    const ok = await saveDrafts({ toast: false });
    const earlier = await Promise.all(pending);
    if (!ok || earlier.some((r) => r === false)) return; // keep the card open; the error toast explains why
    (onDone ?? onClose)();
  };

  // Fresh closure every render, so App always calls the current drafts' save.
  useEffect(() => {
    registerDone?.(handleDone);
    return () => registerDone?.(null);
  });

  /** Enter saves a single-line field; Ctrl/Cmd+Enter saves the notes. */
  const onFieldKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.key !== 'Enter') return;
    const isTextarea = e.currentTarget instanceof HTMLTextAreaElement;
    if (isTextarea && !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    e.currentTarget.blur(); // blur saves (see onBlur below)
  };
  const onFieldBlur = () => {
    void saveDrafts({ toast: true });
  };

  const commitWallHeight = (nextHeightAboveFloorCm: number) => {
    if (!editableAndUnlocked) return;
    const hM = item.heightCm / 100;
    const clampedCm = Math.max(0, Math.min(260, nextHeightAboveFloorCm));
    const nextY = Number((FLOOR_TOP_Y + clampedCm / 100 + hM / 2).toFixed(3));
    if (Math.abs(nextY - item.y) > 0.002) void save({ y: nextY }, `height above floor (${clampedCm} cm)`);
  };

  const pendantClearanceCm = ceilingInfo
    ? Math.round((ceilingInfo.ceilingY - item.dropCm / 100 - item.heightCm / 100 - FLOOR_TOP_Y) * 100)
    : null;

  const rotate = (deg: RotationStepDeg, dir: 1 | -1) =>
    onRotateByStep ? onRotateByStep(item, deg, dir) : onRotate(item, (dir * deg * Math.PI) / 180);

  return (
    <aside
      aria-label={`Item details: ${item.name}`}
      onKeyDown={(e) => {
        // Esc anywhere in the card (outside a field) closes it the same way as Done.
        if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
          e.stopPropagation();
          void handleDone();
        }
      }}
      className={`animate-slide-in-left fixed left-3 lg:left-[88px] z-30 w-[340px] max-w-[calc(100vw-1.5rem)] lg:max-w-[calc(100vw-104px)] bg-white/97 sm:backdrop-blur-md border border-stone-200/90 shadow-xl rounded-2xl flex flex-col overflow-hidden pointer-events-auto ${
        inDesignMode
          ? 'top-20 lg:top-(--lp-panel-top) max-h-[calc(100dvh-7rem)] lg:max-h-[calc(100dvh-var(--lp-panel-top)-12px)]'
          : 'top-16 lg:top-(--lp-panel-top) max-h-[calc(100dvh-6rem)] lg:max-h-[calc(100dvh-var(--lp-panel-top)-12px)]'
      }`}
    >
      {/* Header */}
      <div className="px-3.5 py-3 border-b border-stone-200 flex items-start gap-2.5 bg-stone-50/90 shrink-0">
        <div
          className="w-10 h-10 rounded-lg border border-stone-200 shrink-0 overflow-hidden"
          style={{ backgroundColor: item.imageUrl ? '#f5f5f4' : item.color }}
        >
          {item.imageUrl && <img src={item.imageUrl} alt="" className="w-full h-full object-cover" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-stone-900 leading-snug line-clamp-2 break-words" title={item.name}>
            {item.name}
          </div>
          <div className="text-[11px] text-stone-500 truncate">
            House {item.homeId} · {item.roomName || 'Unassigned'}
            {item.mirrored ? ' · mirrored' : ''}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {canEdit && (
            <button
              type="button"
              onClick={() => void save({ isLocked: !item.isLocked }, '', item.isLocked ? `Unlocked ${item.name}` : `Locked ${item.name}`)}
              aria-pressed={item.isLocked}
              aria-label={item.isLocked ? 'Unlock item' : 'Lock item'}
              className={`w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer ${
                item.isLocked
                  ? 'bg-amber-100 text-amber-800 hover:bg-amber-200'
                  : 'text-stone-500 hover:bg-stone-200/70 hover:text-stone-900'
              }`}
              title={item.isLocked ? 'Unlock to move or edit (L)' : 'Lock position (L)'}
            >
              {item.isLocked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleDone()}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 cursor-pointer"
            aria-label="Close item card"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-4 text-xs">
        {!canEdit && !canStartEdit && (
          <div className="px-2.5 py-1.5 rounded-lg bg-stone-100 text-stone-600 text-[11px]">
            Read-only view (House {item.homeId})
          </div>
        )}
        {canEdit && item.isLocked && (
          <div className="px-2.5 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            Locked against accidental moves. Unlock it with the lock button above.
          </div>
        )}

        {/* Surface-specific readouts */}
        {item.mountType === 'wall' && wallReadout && (
          <div className="p-2.5 rounded-xl bg-sky-50/70 border border-sky-200/80 space-y-2">
            <div className="flex justify-between text-[11px] font-medium text-sky-900">
              <span>Wall mount ({wallReadout.wallLabel})</span>
              <span>{wallReadout.distToCornerCm} cm to corner</span>
            </div>
            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-sky-800">
                <span>Height above floor</span>
                <span className="font-semibold tabular-nums">{wallFloorCm} cm</span>
              </div>
              {editableAndUnlocked && (
                <input
                  type="range"
                  min={0}
                  max={240}
                  step={1}
                  value={Number(wallFloorCm) || 0}
                  onChange={(e) => setWallFloorCm(e.target.value)}
                  onMouseUp={() => commitWallHeight(Number(wallFloorCm))}
                  onTouchEnd={() => commitWallHeight(Number(wallFloorCm))}
                  onKeyUp={() => commitWallHeight(Number(wallFloorCm))}
                  className="w-full accent-sky-700"
                />
              )}
            </label>
          </div>
        )}

        {item.mountType === 'ceiling' && ceilingInfo && (
          <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-2">
            <div className="flex justify-between text-[11px] font-medium text-amber-950">
              <span>{ceilingInfo.isSloped ? 'Sloped ceiling' : 'Flat ceiling'}</span>
              <span className="tabular-nums">{Math.round(ceilingInfo.ceilingY * 100)} cm</span>
            </div>
            {editableAndUnlocked && (
              <div className="grid grid-cols-2 gap-1">
                {(['pendant', 'flush'] as CeilingMount[]).map((cm) => (
                  <button
                    key={cm}
                    type="button"
                    aria-pressed={item.ceilingMount === cm}
                    onClick={() =>
                      void save(
                        { ceilingMount: cm, dropCm: cm === 'pendant' ? Math.max(20, item.dropCm || 90) : 0 },
                        cm === 'pendant' ? 'pendant mount' : 'flush mount'
                      )
                    }
                    className={`h-7 rounded-lg text-[11px] font-medium cursor-pointer ${
                      item.ceilingMount === cm ? 'bg-amber-700 text-white' : 'bg-white text-amber-900 border border-amber-200'
                    }`}
                  >
                    {cm === 'pendant' ? 'Pendant (cord)' : 'Flush'}
                  </button>
                ))}
              </div>
            )}
            {item.ceilingMount === 'pendant' && (
              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-amber-900">
                  <span>Cord drop</span>
                  <span className="font-semibold tabular-nums">
                    {dropCm} cm{pendantClearanceCm !== null ? ` · ${pendantClearanceCm} cm above floor` : ''}
                  </span>
                </div>
                {editableAndUnlocked && (
                  <input
                    type="range"
                    min={10}
                    max={300}
                    step={5}
                    value={Number(dropCm) || 90}
                    onChange={(e) => setDropCm(e.target.value)}
                    onMouseUp={() => void save({ dropCm: Number(dropCm) || 0 }, `cord drop (${dropCm} cm)`)}
                    onTouchEnd={() => void save({ dropCm: Number(dropCm) || 0 }, `cord drop (${dropCm} cm)`)}
                    onKeyUp={() => void save({ dropCm: Number(dropCm) || 0 }, `cord drop (${dropCm} cm)`)}
                    className="w-full accent-amber-700"
                  />
                )}
              </label>
            )}
          </div>
        )}

        {/* Move: position (screen-relative), turn, flip */}
        {editableAndUnlocked && (
          <Section
            icon={<Move className="w-3.5 h-3.5" />}
            title="Move"
            aside={
              <span className="text-[11px] text-stone-500" title={`Front of the item points ${front.deg}° from north`}>
                Front faces <span className="font-medium text-stone-800">{front.name}</span>
              </span>
            }
          >
            {/* Position: d-pad, relative to your view */}
            <div className="flex items-start gap-3">
              <div className="grid grid-cols-3 gap-1 w-[132px] shrink-0" role="group" aria-label="Move item">
                <span />
                <button type="button" onClick={() => nudge('up')} className={padBtn} aria-label={`Move away from you ${nudgeStepCm} cm`} title="Away from you (↑ / W / Z)">
                  <ArrowUp className="w-4 h-4" />
                </button>
                <span />
                <button type="button" onClick={() => nudge('left')} className={padBtn} aria-label={`Move left ${nudgeStepCm} cm`} title="Left (← / A / Q)">
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <button type="button" onClick={() => nudge('down')} className={padBtn} aria-label={`Move towards you ${nudgeStepCm} cm`} title="Towards you (↓ / S)">
                  <ArrowDown className="w-4 h-4" />
                </button>
                <button type="button" onClick={() => nudge('right')} className={padBtn} aria-label={`Move right ${nudgeStepCm} cm`} title="Right (→ / D)">
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="text-[11px] text-stone-500">Step</div>
                <div className="inline-flex rounded-lg bg-stone-100 p-0.5" role="group" aria-label="Move step">
                  {([1, 5, 10] as const).map((cm) => (
                    <button
                      key={cm}
                      type="button"
                      aria-pressed={nudgeStepCm === cm}
                      onClick={() => onChangeNudgeStep?.(cm)}
                      className={`h-6 px-2 rounded-md text-[11px] font-medium tabular-nums cursor-pointer ${
                        nudgeStepCm === cm ? 'bg-white text-emerald-800 shadow-xs' : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      {cm} cm
                    </button>
                  ))}
                </div>
                <p className="text-[11px] leading-snug text-stone-500">
                  Or use the arrow keys, <Kbd>WASD</Kbd> or <Kbd>ZQSD</Kbd>. Up moves it away from you.
                </p>
              </div>
            </div>

            {/* Turn */}
            <div className="pt-2.5 border-t border-dashed border-stone-200 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-stone-500">Turn</span>
                <div className="inline-flex rounded-lg bg-stone-100 p-0.5" role="group" aria-label="Turn step">
                  {ROTATION_STEPS_DEG.map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      aria-pressed={rotationStepDeg === deg}
                      onClick={() => onChangeRotationStep?.(deg)}
                      className={`h-6 px-2 rounded-md text-[11px] font-medium tabular-nums cursor-pointer ${
                        rotationStepDeg === deg ? 'bg-white text-emerald-800 shadow-xs' : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      {deg}°
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                <button type="button" onClick={() => rotate(rotationStepDeg, -1)} className={softBtn} title={`Turn left ${rotationStepDeg}° (Shift+R)`}>
                  <RotateCcw className="w-3.5 h-3.5" /> {rotationStepDeg}°
                </button>
                <button type="button" onClick={() => rotate(rotationStepDeg, 1)} className={softBtn} title={`Turn right ${rotationStepDeg}° (R)`}>
                  <RotateCw className="w-3.5 h-3.5" /> {rotationStepDeg}°
                </button>
                <button type="button" onClick={() => onRotate(item, Math.PI)} className={softBtn} title="Turn around: the front faces the other way">
                  <RotateCw className="w-3.5 h-3.5" /> 180°
                </button>
                <button
                  type="button"
                  aria-pressed={Boolean(item.mirrored)}
                  onClick={() => void save({ mirrored: !item.mirrored }, '', item.mirrored ? `Flipped ${item.name} back` : `Mirrored ${item.name}`)}
                  className={`${softBtn} ${item.mirrored ? '!bg-emerald-50 !border-emerald-300 !text-emerald-800' : ''}`}
                  title="Mirror left–right; the front stays the front, e.g. put the chaise of an L-sofa on the other side (F)"
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5" /> Flip
                </button>
              </div>
            </div>

            {/* Imported 3D models can come in facing the wrong way: turn the model inside its box, not the placement */}
            {item.modelUrl && (
              <div className="pt-2.5 border-t border-dashed border-stone-200 space-y-1.5">
                <div className="text-[11px] text-stone-500">Front of the 3D model looks wrong?</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => void save({ modelRotationY: turnModel(Math.PI) }, '', `Turned the 3D model of ${item.name} around`)}
                    className={softBtn}
                    title="Swap front and back of the 3D model. Size and position stay the same."
                  >
                    <RotateCw className="w-3.5 h-3.5" /> Front ↔ back
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void save(
                        quarterModelPatch(),
                        '',
                        `Turned the 3D model of ${item.name} a quarter`
                      )
                    }
                    className={softBtn}
                    title="Turn the 3D model a quarter inside its box (width and depth swap)"
                  >
                    <RotateCw className="w-3.5 h-3.5" /> Model 90°
                  </button>
                </div>
              </div>
            )}
          </Section>
        )}

        {/* Size */}
        <Section icon={<Ruler className="w-3.5 h-3.5" />} title="Size">
          {editableAndUnlocked ? (
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['Width', 'widthCm'],
                  ['Depth', 'depthCm'],
                  ['Height', 'heightCm'],
                ] as const
              ).map(([label, key]) => (
                <Field key={key} label={label}>
                  <div className="relative">
                    <input
                      type="number"
                      inputMode="decimal"
                      min={1}
                      max={1000}
                      value={drafts[key]}
                      onChange={(e) => setDraft(key)(e.target.value)}
                      onBlur={onFieldBlur}
                      onKeyDown={onFieldKeyDown}
                      className={`${inputCls} ${noSpin} pr-7 tabular-nums`}
                    />
                    <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-stone-400">cm</span>
                  </div>
                </Field>
              ))}
            </div>
          ) : (
            <div className="text-sm font-medium text-stone-900 tabular-nums">
              {item.widthCm} × {item.depthCm} × {item.heightCm} cm
            </div>
          )}

          {/* Extendable table: anyone can pull it out to look (view only, nothing is saved) */}
          {leafCm > 0 && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-stone-50 border border-stone-200">
              <div className="text-[11px] text-stone-600 leading-snug">
                {isExtended ? 'Extended' : 'Folded'}: {item.widthCm + (isExtended ? leafCm : 0)} cm long
                <span className="block text-stone-400">Extends to {item.widthCm + leafCm} cm</span>
              </div>
              <button
                type="button"
                aria-pressed={isExtended}
                onClick={() => setTableExtended(item.id, !isExtended)}
                className="shrink-0 h-7 px-2.5 rounded-lg bg-stone-900 text-white text-[11px] font-medium hover:bg-stone-700 cursor-pointer"
              >
                {isExtended ? `Fold to ${item.widthCm} cm` : `Extend to ${item.widthCm + leafCm} cm`}
              </button>
            </div>
          )}
          {leafCm > 0 && isExtended && canEdit && <div className="text-[11px] text-stone-500">Fold the table to move it.</div>}
        </Section>

        {canEdit ? (
          <>
            {/* Details */}
            <Section icon={<Tag className="w-3.5 h-3.5" />} title="Details">
              <Field label="Name">
                <input
                  type="text"
                  value={drafts.name}
                  onChange={(e) => setDraft('name')(e.target.value)}
                  onBlur={onFieldBlur}
                  onKeyDown={onFieldKeyDown}
                  className={inputCls}
                />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Room">
                  <select
                    value={item.roomId}
                    onChange={(e) => {
                      const r = house.rooms.find((x) => x.id === e.target.value);
                      void save({ roomId: r?.id ?? '', roomName: r?.name ?? '' }, `room · ${r?.name ?? 'Unassigned'}`);
                    }}
                    className={`${inputCls} px-2`}
                  >
                    <option value="">Unassigned</option>
                    {house.rooms.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Status">
                  <select
                    value={item.status}
                    onChange={(e) => void save({ status: e.target.value as ItemStatus }, `status · ${e.target.value}`)}
                    className={`${inputCls} px-2`}
                  >
                    {STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            </Section>

            {/* Shop */}
            <Section icon={<ShoppingBag className="w-3.5 h-3.5" />} title="Shop">
              <div className="grid grid-cols-[1fr_7rem] gap-2">
                <Field label="Store / brand">
                  <input
                    type="text"
                    value={drafts.store}
                    onChange={(e) => setDraft('store')(e.target.value)}
                    onBlur={onFieldBlur}
                    onKeyDown={onFieldKeyDown}
                    className={inputCls}
                  />
                </Field>
                <Field label="Price">
                  <div className="relative">
                    <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] text-stone-400">€</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step={1}
                      value={drafts.priceEur}
                      onChange={(e) => setDraft('priceEur')(e.target.value)}
                      onBlur={onFieldBlur}
                      onKeyDown={onFieldKeyDown}
                      className={`${inputCls} ${noSpin} pl-6 tabular-nums`}
                    />
                  </div>
                </Field>
              </div>
              <Field label="Product link">
                <div className="flex gap-1.5">
                  <input
                    type="url"
                    value={drafts.productUrl}
                    onChange={(e) => setDraft('productUrl')(e.target.value)}
                    onBlur={onFieldBlur}
                    onKeyDown={onFieldKeyDown}
                    placeholder="https://…"
                    className={inputCls}
                  />
                  {item.productUrl && (
                    <a
                      href={item.productUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-8 h-8 shrink-0 rounded-lg border border-stone-200 bg-white hover:bg-stone-100 text-stone-700 flex items-center justify-center"
                      title="Open product page"
                      aria-label="Open product page"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              </Field>
              {onReplaceWithUrl && (
                <button
                  type="button"
                  onClick={() => onReplaceWithUrl(item)}
                  disabled={item.isLocked}
                  className="w-full h-8 rounded-lg border border-emerald-200 bg-emerald-50/60 hover:bg-emerald-50 disabled:opacity-45 disabled:cursor-not-allowed text-emerald-800 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  title={
                    item.isLocked
                      ? 'Unlock the item first'
                      : 'Paste a product link (IKEA, Maisons du Monde, Leroy Merlin…) to swap this item in place'
                  }
                >
                  <Globe className="w-3.5 h-3.5" />
                  Replace with a product link
                </button>
              )}
            </Section>

            {/* Notes */}
            <Section icon={<StickyNote className="w-3.5 h-3.5" />} title="Notes">
              <textarea
                rows={3}
                value={drafts.notes}
                onChange={(e) => setDraft('notes')(e.target.value)}
                onBlur={onFieldBlur}
                onKeyDown={onFieldKeyDown}
                placeholder="Finish, fabric swatch, delivery time…"
                aria-label="Notes"
                className={`${inputCls} h-auto py-1.5 resize-none leading-relaxed`}
              />
            </Section>

            <div className="pt-3 border-t border-stone-100 space-y-1 text-[11px] text-stone-400">
              <div>Placed by {item.placedByName || 'Family'}</div>
              <div className="leading-relaxed">
                Keys: <Kbd>R</Kbd> rotate · <Kbd>F</Kbd> flip · <Kbd>L</Kbd> lock · <Kbd>←↑↓→</Kbd>/<Kbd>WASD</Kbd> move ·{' '}
                <Kbd>Del</Kbd> delete · <Kbd>Enter</Kbd> done
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-1.5 text-[11px] text-stone-600">
            <div className="flex items-center justify-between">
              <span className="text-stone-500">Room</span>
              <span className="font-medium text-stone-900">{item.roomName || 'Unassigned'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-stone-500">Mount</span>
              <span className="capitalize text-stone-800">
                {item.mountType}
                {item.mountType === 'ceiling' ? ` (${item.ceilingMount})` : ''}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Footer: signed in, not in Design mode yet → one-click entry */}
      {!canEdit && canStartEdit && onStartEdit && (
        <div className="px-3.5 py-3 border-t border-stone-200 bg-stone-50/90 space-y-1.5 shrink-0">
          <button
            type="button"
            onClick={onStartEdit}
            className="w-full h-9 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
            Edit in Design mode
          </button>
          {onReplaceWithUrl && (
            <button
              type="button"
              onClick={() => onReplaceWithUrl(item)}
              className="w-full h-8 rounded-lg bg-white border border-stone-200 hover:bg-stone-100 text-stone-800 text-[11px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              title="Paste an IKEA or store product link to turn it into a 3D model in place"
            >
              <Globe className="w-3.5 h-3.5 text-emerald-700" />
              Replace with a product link
            </button>
          )}
        </div>
      )}

      {/* Footer (own house in Design mode): Delete · Duplicate · Done */}
      {canEdit && (
        <div className="px-3.5 py-3 border-t border-stone-200 bg-stone-50/80 grid grid-cols-3 gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void onDelete(item)}
            disabled={item.isLocked}
            className="h-9 rounded-lg bg-white border border-red-200 hover:bg-red-50 disabled:opacity-45 disabled:cursor-not-allowed text-red-700 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
            title={item.isLocked ? 'Unlock the item first' : 'Delete (Del)'}
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete
          </button>
          <button
            type="button"
            onClick={() => void onDuplicate(item)}
            className="h-9 rounded-lg bg-white border border-stone-200 hover:bg-stone-100 text-stone-700 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
            title="Duplicate (Ctrl+D)"
          >
            <Copy className="w-3.5 h-3.5" />
            Duplicate
          </button>
          <button
            type="button"
            onClick={() => void handleDone()}
            className="h-9 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1"
            title="Save and close (Enter)"
          >
            <Check className="w-3.5 h-3.5" />
            Done
          </button>
        </div>
      )}
    </aside>
  );
}
