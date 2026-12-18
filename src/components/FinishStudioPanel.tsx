import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Home,
  Layers,
  Palette,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import type { HouseMeta } from '../types';
import {
  BUILDER_DEFAULT_FINISHES,
  FINISH_SURFACES,
  SURFACE_LABELS,
  getFinishById,
  getFinishesForSurface,
  isExteriorRoom,
  type FinishSpec,
  type FinishSurface,
  type RoomFinishRecord,
} from '../lib/finishCatalog';
import { getFinishSwatchDataUrl } from '../lib/proceduralTextures';
import { pickAccentWallSide } from './Scene3D';

interface FinishStudioPanelProps {
  house: HouseMeta;
  finishes: RoomFinishRecord[];
  selectedRoomId: string;
  saving?: boolean;
  error?: string | null;
  onSelectRoom: (roomId: string) => void;
  onApplyFinish: (roomId: string, surface: FinishSurface, finishId: string) => Promise<void> | void;
  onApplyFloorToWholeHouse: (finishId: string) => Promise<void> | void;
  onResetRoom: (roomId: string) => Promise<void> | void;
  onResetHouse: () => Promise<void> | void;
  onClose: () => void;
}

const TONE_BADGE_CLASS: Record<FinishSpec['tone'], string> = {
  Warm: 'bg-amber-50 text-amber-800 border-amber-200',
  Neutral: 'bg-stone-100 text-stone-700 border-stone-200',
  Cool: 'bg-slate-100 text-slate-700 border-slate-200',
  Natural: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Bold: 'bg-stone-800 text-stone-100 border-stone-700',
};

function FinishSwatchCard({
  spec,
  active,
  isDefault,
  disabled,
  onSelect,
}: {
  spec: FinishSpec;
  active: boolean;
  isDefault: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const thumbUrl = useMemo(() => getFinishSwatchDataUrl(spec.id), [spec.id]);

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      className={`group text-left rounded-xl border transition overflow-hidden cursor-pointer disabled:opacity-60 ${
        active
          ? 'border-emerald-600 ring-2 ring-emerald-500/35 bg-emerald-50/40 shadow-xs'
          : 'border-stone-200 bg-white hover:border-stone-300 hover:shadow-xs'
      }`}
      title={spec.description}
    >
      <div
        className="relative h-16 w-full overflow-hidden border-b border-stone-200/70"
        style={{
          background: thumbUrl
            ? `url(${thumbUrl}) center / cover no-repeat`
            : `linear-gradient(135deg, ${spec.swatchHex} 0%, ${spec.secondaryHex} 100%)`,
        }}
      >
        {active && (
          <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-sm">
            <Check className="w-3 h-3" />
          </span>
        )}
        {isDefault && !active && (
          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-white/88 text-[9px] font-semibold text-stone-600 border border-stone-200/80">
            Default
          </span>
        )}
      </div>

      <div className="p-2 space-y-1">
        <div className="text-[11px] font-semibold text-stone-900 leading-tight line-clamp-1">
          {spec.name}
        </div>
        {spec.subtitle && (
          <div className="text-[10px] text-stone-500 leading-tight line-clamp-1">
            {spec.subtitle}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1 pt-0.5">
          <span
            className={`px-1.5 py-0.5 rounded-full text-[9px] font-medium border ${TONE_BADGE_CLASS[spec.tone]}`}
          >
            {spec.tone}
          </span>
          <span className="px-1.5 py-0.5 rounded-full text-[9px] font-medium bg-stone-50 text-stone-600 border border-stone-200">
            {spec.sheen}
          </span>
        </div>
      </div>
    </button>
  );
}

export function FinishStudioPanel({
  house,
  finishes,
  selectedRoomId,
  saving = false,
  error = null,
  onSelectRoom,
  onApplyFinish,
  onApplyFloorToWholeHouse,
  onResetRoom,
  onResetHouse,
  onClose,
}: FinishStudioPanelProps) {
  const [surface, setSurface] = useState<FinishSurface>('floor');
  const [confirmHouseReset, setConfirmHouseReset] = useState(false);

  const interiorRooms = useMemo(
    () => house.rooms.filter((r) => !isExteriorRoom(r.id)),
    [house.rooms]
  );

  const activeRoom = useMemo(
    () => house.rooms.find((r) => r.id === selectedRoomId) ?? interiorRooms[0] ?? house.rooms[0],
    [house.rooms, interiorRooms, selectedRoomId]
  );

  // Reset confirmation prompt when switching rooms or houses
  useEffect(() => {
    setConfirmHouseReset(false);
  }, [house.id, selectedRoomId]);

  const houseFinishes = useMemo(
    () => finishes.filter((f) => f.homeId === house.id),
    [finishes, house.id]
  );

  const customizedRooms = useMemo(() => {
    const set = new Set<string>();
    for (const f of houseFinishes) set.add(f.roomId);
    return set;
  }, [houseFinishes]);

  const activeRoomSurfaceMap = useMemo(() => {
    const map = new Map<FinishSurface, string>();
    if (!activeRoom) return map;
    // Builder defaults from house JSON first (e.g. tiled shower walls), then saved choices override them.
    for (const [surf, id] of Object.entries(activeRoom.defaultFinishes ?? {})) {
      if (id) map.set(surf as FinishSurface, id);
    }
    for (const f of houseFinishes) {
      if (f.roomId === activeRoom.id) map.set(f.surface, f.finishId);
    }
    return map;
  }, [houseFinishes, activeRoom]);

  const activeFinishId =
    activeRoomSurfaceMap.get(surface) ?? BUILDER_DEFAULT_FINISHES[surface];
  const activeFinishSpec = getFinishById(activeFinishId);
  const surfaceOptions = useMemo(() => getFinishesForSurface(surface), [surface]);

  const accentWallSide = useMemo(
    () => (activeRoom ? pickAccentWallSide(house, activeRoom) : 'north'),
    [house, activeRoom]
  );

  const roomHasOverrides = activeRoomSurfaceMap.size > 0;
  const houseHasOverrides = houseFinishes.length > 0;

  return (
    <aside className="absolute top-20 lg:top-(--lp-panel-top) left-2.5 sm:left-3 lg:left-[88px] bottom-20 lg:bottom-4 z-20 w-[calc(100vw-20px)] sm:w-[344px] flex flex-col bg-white/95 sm:backdrop-blur-md border border-stone-200/90 shadow-xl rounded-2xl overflow-hidden pointer-events-auto">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-stone-200/80 flex items-center justify-between gap-2 bg-stone-50/70">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
            <Palette className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-stone-900 truncate">
              Material &amp; Finish Studio · #{house.id}
            </div>
            <div className="text-[10px] text-stone-500 truncate">
              Click any room in 3D or pick below · live sunlight
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-stone-500 hover:text-stone-800 hover:bg-stone-200/70 cursor-pointer shrink-0"
          title="Close Finish Studio"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Room Picker */}
      <div className="px-3.5 py-2.5 border-b border-stone-100 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="finish-room-select"
            className="text-[11px] font-semibold uppercase tracking-wide text-stone-500"
          >
            Room
          </label>
          {activeRoom && (
            <span className="text-[11px] text-stone-500">
              {activeRoom.areaM2} m²
              {activeRoom.vaulted ? ' · Vaulted' : ''}
            </span>
          )}
        </div>

        <select
          id="finish-room-select"
          value={activeRoom?.id ?? ''}
          onChange={(e) => onSelectRoom(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs font-medium text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
        >
          {interiorRooms.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} ({r.areaM2} m²){customizedRooms.has(r.id) ? ' ●' : ''}
            </option>
          ))}
        </select>

        {/* Quick room chips */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {interiorRooms.slice(0, 6).map((r) => {
            const isSel = activeRoom?.id === r.id;
            const hasCustom = customizedRooms.has(r.id);
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => onSelectRoom(r.id)}
                className={`px-2 py-1 rounded-lg text-[10px] font-medium whitespace-nowrap flex items-center gap-1 transition cursor-pointer shrink-0 ${
                  isSel
                    ? 'bg-emerald-700 text-white'
                    : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                }`}
              >
                <span>{r.name}</span>
                {hasCustom && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isSel ? 'bg-emerald-200' : 'bg-emerald-500'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Surface Selector Tabs */}
      <div className="px-3 py-2 border-b border-stone-100 bg-stone-50/50">
        <div className="grid grid-cols-5 gap-1">
          {FINISH_SURFACES.map((s) => {
            const isSel = surface === s;
            const customId = activeRoomSurfaceMap.get(s);
            const customSpec = customId ? getFinishById(customId) : null;
            return (
              <button
                key={s}
                type="button"
                onClick={() => setSurface(s)}
                className={`px-1 py-1.5 rounded-lg text-[10px] font-semibold flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                  isSel
                    ? 'bg-stone-900 text-white shadow-2xs'
                    : 'bg-white text-stone-600 border border-stone-200 hover:bg-stone-100'
                }`}
              >
                <span className="truncate max-w-full">{SURFACE_LABELS[s]}</span>
                <span
                  className="w-3.5 h-1.5 rounded-full border border-black/15"
                  style={{
                    backgroundColor:
                      customSpec?.swatchHex ??
                      getFinishById(BUILDER_DEFAULT_FINISHES[s])?.swatchHex ??
                      '#e5e7eb',
                  }}
                />
              </button>
            );
          })}
        </div>

        {/* Contextual architectural tip */}
        <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-stone-500">
          <span className="truncate">
            {surface === 'accent_wall'
              ? `Feature wall: ${accentWallSide.charAt(0).toUpperCase() + accentWallSide.slice(1)} solid wall`
              : surface === 'kitchen'
                ? 'Applies to kitchen cabinetry & tall units'
                : surface === 'ceiling'
                  ? 'Visible with Roofs ON (Orbit & Walkthrough)'
                  : activeFinishSpec
                    ? `${activeFinishSpec.name} · ${activeFinishSpec.sheen}`
                    : 'Builder default'}
          </span>
          {saving && (
            <span className="text-emerald-700 font-medium shrink-0">Saving…</span>
          )}
        </div>
      </div>

      {/* Swatch Grid */}
      <div className="flex-1 overflow-y-auto p-3">
        {error && (
          <div className="mb-2.5 px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-700">
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          {surfaceOptions.map((spec) => (
            <FinishSwatchCard
              key={spec.id}
              spec={spec}
              active={activeFinishId === spec.id}
              isDefault={BUILDER_DEFAULT_FINISHES[surface] === spec.id}
              disabled={saving || !activeRoom}
              onSelect={() => {
                if (!activeRoom) return;
                onApplyFinish(activeRoom.id, surface, spec.id);
              }}
            />
          ))}
        </div>

        {activeFinishSpec && (
          <div className="mt-3 p-2.5 rounded-xl bg-stone-50 border border-stone-200/80 text-[11px] text-stone-600 leading-snug">
            <div className="font-semibold text-stone-800 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              {activeFinishSpec.name}
              <span className="ml-auto text-[10px] font-normal text-stone-500">
                Roughness {activeFinishSpec.roughness.toFixed(2)}
              </span>
            </div>
            <p className="mt-1">{activeFinishSpec.description}</p>
          </div>
        )}
      </div>

      {/* Quick Actions Footer */}
      <div className="px-3.5 py-2.5 border-t border-stone-200/80 bg-stone-50/80 space-y-2">
        {surface === 'floor' && (
          <button
            type="button"
            disabled={saving}
            onClick={() => onApplyFloorToWholeHouse(activeFinishId)}
            className="w-full px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition"
          >
            <Home className="w-3.5 h-3.5" />
            Apply floor to whole house ({interiorRooms.length} rooms)
          </button>
        )}

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={saving || !activeRoom || !roomHasOverrides}
            onClick={() => activeRoom && onResetRoom(activeRoom.id)}
            className="flex-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-stone-100 disabled:opacity-40 border border-stone-200 text-stone-700 text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Reset room
          </button>

          {!confirmHouseReset ? (
            <button
              type="button"
              disabled={saving || !houseHasOverrides}
              onClick={() => setConfirmHouseReset(true)}
              className="flex-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 disabled:opacity-40 border border-stone-200 text-stone-700 text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
            >
              <Layers className="w-3 h-3" />
              Reset house
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setConfirmHouseReset(false);
                onResetHouse();
              }}
              className="flex-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
            >
              Confirm reset #{house.id}
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
