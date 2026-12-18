import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Coins,
  Flower2,
  Lamp,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Search,
  Sparkles,
  Sprout,
  Trash2,
  Trees,
  X,
} from 'lucide-react';
import type { GardenCatalogItem, GardenCategory, GardenItem } from '../api';
import { computeGardenGrowth } from './GardenLayer3D';

interface GardenStudioPanelProps {
  catalog: GardenCatalogItem[];
  items: GardenItem[];
  simYears: number;
  onSimYearsChange: (years: number) => void;
  editableHouseId: number | null;
  placingCatalogItem: GardenCatalogItem | null;
  onSelectForPlace: (item: GardenCatalogItem | null) => void;
  selectedItem: GardenItem | null;
  onSelectItem: (item: GardenItem | null) => void;
  onUpdateItem: (
    item: GardenItem,
    patch: Partial<{
      label: string;
      rotationY: number;
      scale: number;
      plantedYearOffset: number;
      notes: string;
    }>
  ) => void;
  onDeleteItem: (item: GardenItem) => void;
  onClose: () => void;
}

const CATEGORY_TABS: { id: GardenCategory; label: string; icon: typeof Trees }[] = [
  { id: 'trees', label: 'Trees', icon: Trees },
  { id: 'hedges_beds', label: 'Hedges & Beds', icon: Sprout },
  { id: 'structures_lighting', label: 'Structures', icon: Lamp },
];

export function GardenStudioPanel({
  catalog,
  items,
  simYears,
  onSimYearsChange,
  editableHouseId,
  placingCatalogItem,
  onSelectForPlace,
  selectedItem,
  onSelectItem,
  onUpdateItem,
  onDeleteItem,
  onClose,
}: GardenStudioPanelProps) {
  const [activeTab, setActiveTab] = useState<GardenCategory | 'budget'>('trees');
  const [search, setSearch] = useState('');
  const [playingGrowth, setPlayingGrowth] = useState(false);

  const catalogMap = useMemo(() => new Map(catalog.map((c) => [c.id, c])), [catalog]);

  // Smooth growth playback animation (0 -> 10 yr loop)
  useEffect(() => {
    if (!playingGrowth) return;
    const id = window.setInterval(() => {
      onSimYearsChange(simYears >= 10 ? 0 : Math.min(10, Math.round((simYears + 0.25) * 100) / 100));
    }, 180);
    return () => window.clearInterval(id);
  }, [playingGrowth, simYears, onSimYearsChange]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((c) => {
      if (activeTab !== 'budget' && c.category !== activeTab) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.frenchName.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
      );
    });
  }, [catalog, activeTab, search]);

  // Garden costs are private to each house, like the shopping list: only the editor's own house.
  const ownItems = useMemo(
    () => (editableHouseId === null ? [] : items.filter((it) => it.homeId === editableHouseId)),
    [items, editableHouseId]
  );
  const budget = useMemo(() => {
    let totalEur = 0;
    for (const it of ownItems) totalEur += catalogMap.get(it.catalogId)?.estimatedCostEur ?? 0;
    return { totalEur, totalCount: ownItems.length };
  }, [ownItems, catalogMap]);

  const selectedEntry = selectedItem ? catalogMap.get(selectedItem.catalogId) ?? null : null;
  const selectedSize =
    selectedItem && selectedEntry
      ? computeGardenGrowth(selectedEntry, simYears, selectedItem.plantedYearOffset, selectedItem.scale)
      : null;
  const canEditSelected = Boolean(
    selectedItem && editableHouseId !== null && selectedItem.homeId === editableHouseId
  );

  return (
    <aside
      className={`pointer-events-auto absolute left-2.5 sm:left-3 lg:left-[88px] bottom-20 lg:bottom-4 z-20 w-[min(350px,calc(100vw-1.25rem))] flex flex-col bg-white/95 sm:backdrop-blur-md border border-emerald-200/80 shadow-xl rounded-2xl overflow-hidden ${
        editableHouseId !== null ? 'top-20 lg:top-(--lp-panel-top)' : 'top-16 lg:top-(--lp-panel-top)'
      }`}
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 bg-gradient-to-r from-emerald-800 to-emerald-700 text-white flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Flower2 className="w-4 h-4 shrink-0 text-emerald-200" />
          <div className="min-w-0">
            <div className="text-xs font-semibold tracking-tight truncate">
              Garden &amp; Landscaping Studio
            </div>
            <div className="text-[10px] text-emerald-100/90 truncate">
              {editableHouseId
                ? `Editing House #${editableHouseId} · Terrain-draped`
                : 'View-only mode · Sign in to place & edit'}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-white/15 transition cursor-pointer"
          title="Close Garden Studio"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* 10-Year Future Growth Simulator */}
      <div className="px-3.5 py-2.5 bg-emerald-50/80 border-b border-emerald-100">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-[11px] font-semibold text-emerald-950 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
            Future Growth Simulator
          </span>
          <div className="flex items-center gap-1.5">
            <span className="px-2 py-0.5 rounded-full bg-emerald-700 text-white text-[11px] font-semibold tabular-nums">
              {simYears === 0 ? 'Now (+0 yr)' : `+${simYears % 1 === 0 ? simYears : simYears.toFixed(1)} yr`}
            </span>
            <button
              type="button"
              onClick={() => setPlayingGrowth((v) => !v)}
              className="p-1 rounded-md bg-white border border-emerald-200 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
              title={playingGrowth ? 'Pause growth preview' : 'Animate 10-year growth'}
            >
              {playingGrowth ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            </button>
          </div>
        </div>

        <input
          type="range"
          min={0}
          max={10}
          step={0.5}
          value={simYears}
          onChange={(e) => {
            setPlayingGrowth(false);
            onSimYearsChange(Number(e.target.value));
          }}
          aria-label="Future Growth Years"
          className="w-full accent-emerald-700 cursor-pointer"
        />

        <div className="flex items-center justify-between gap-1 mt-1">
          {[0, 3, 5, 10].map((yr) => (
            <button
              key={yr}
              type="button"
              onClick={() => {
                setPlayingGrowth(false);
                onSimYearsChange(yr);
              }}
              className={`px-2 py-0.5 rounded-md text-[10px] font-medium cursor-pointer transition ${
                Math.abs(simYears - yr) < 0.01
                  ? 'bg-emerald-700 text-white'
                  : 'bg-white text-emerald-800 border border-emerald-200/80 hover:bg-emerald-100'
              }`}
            >
              {yr === 0 ? 'Now' : `+${yr} yr`}
            </button>
          ))}
        </div>
      </div>

      {/* Placement Mode Banner */}
      {placingCatalogItem && editableHouseId && (
        <div className="px-3.5 py-2 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2">
          <div className="text-[11px] text-amber-950 leading-snug">
            <span className="font-semibold">Click terrain to place:</span> {placingCatalogItem.name}
          </div>
          <button
            type="button"
            onClick={() => onSelectForPlace(null)}
            className="shrink-0 px-2 py-0.5 rounded-md bg-amber-200/80 hover:bg-amber-300 text-amber-950 text-[10px] font-semibold cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Selected Item Inspector */}
      {selectedItem && selectedEntry && selectedSize && (
        <div className="px-3.5 py-2.5 bg-stone-50 border-b border-stone-200 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-stone-900 truncate">
                  {selectedItem.label || selectedEntry.name}
                </span>
                <span className="px-1.5 py-0.2 rounded bg-stone-200 text-[10px] font-semibold text-stone-700">
                  #{selectedItem.homeId}
                </span>
              </div>
              <div className="text-[10px] text-stone-500 mt-0.5">
                {selectedEntry.frenchName} · H {selectedSize.heightM.toFixed(1)}m · W{' '}
                {selectedSize.widthM.toFixed(1)}m · €{selectedEntry.estimatedCostEur}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onSelectItem(null)}
              className="p-1 rounded hover:bg-stone-200 text-stone-500 cursor-pointer"
              title="Deselect"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {canEditSelected ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateItem(selectedItem, {
                        rotationY: selectedItem.rotationY - Math.PI / 4,
                      })
                    }
                    className="px-2 py-1 rounded-lg bg-white border border-stone-200 text-[11px] font-medium text-stone-700 hover:bg-stone-100 flex items-center gap-1 cursor-pointer"
                    title="Rotate -45°"
                  >
                    <RotateCcw className="w-3 h-3" />
                    45°
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateItem(selectedItem, {
                        rotationY: selectedItem.rotationY + Math.PI / 4,
                      })
                    }
                    className="px-2 py-1 rounded-lg bg-white border border-stone-200 text-[11px] font-medium text-stone-700 hover:bg-stone-100 flex items-center gap-1 cursor-pointer"
                    title="Rotate +45°"
                  >
                    <RotateCw className="w-3 h-3" />
                    45°
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onDeleteItem(selectedItem)}
                  className="px-2 py-1 rounded-lg bg-red-50 border border-red-200 text-[11px] font-medium text-red-700 hover:bg-red-100 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  Delete
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[10px] font-medium text-stone-600">
                    Scale ({selectedItem.scale.toFixed(2)}×)
                  </span>
                  <input
                    type="range"
                    min={0.6}
                    max={1.8}
                    step={0.05}
                    value={selectedItem.scale}
                    onChange={(e) => onUpdateItem(selectedItem, { scale: Number(e.target.value) })}
                    className="w-full accent-emerald-700"
                  />
                </label>

                {selectedEntry.growthRate !== 'none' && (
                  <label className="block">
                    <span className="text-[10px] font-medium text-stone-600">
                      Planted offset ({selectedItem.plantedYearOffset >= 0 ? `+${selectedItem.plantedYearOffset}` : selectedItem.plantedYearOffset} yr)
                    </span>
                    <input
                      type="range"
                      min={-5}
                      max={5}
                      step={1}
                      value={selectedItem.plantedYearOffset}
                      onChange={(e) =>
                        onUpdateItem(selectedItem, { plantedYearOffset: Number(e.target.value) })
                      }
                      className="w-full accent-emerald-700"
                    />
                  </label>
                )}
              </div>

              <div className="text-[10px] text-stone-500">
                Tip: Drag this item directly on the 3D terrain to reposition it.
              </div>
            </div>
          ) : (
            <div className="text-[10px] text-stone-500">
              Owned by House #{selectedItem.homeId} (read-only).
            </div>
          )}
        </div>
      )}

      {/* Category Tabs */}
      <div className="px-2.5 pt-2 pb-1.5 border-b border-stone-200 flex items-center gap-1 bg-white">
        {CATEGORY_TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`flex-1 px-2 py-1.5 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer transition ${
              activeTab === id
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => setActiveTab('budget')}
          className={`px-2 py-1.5 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer transition ${
            activeTab === 'budget'
              ? 'bg-stone-900 text-white'
              : 'text-stone-600 hover:bg-stone-100'
          }`}
          title="Outdoor Garden Budget & Placed Items"
        >
          <Coins className="w-3.5 h-3.5 shrink-0" />
          <span>{ownItems.length}</span>
        </button>
      </div>

      {/* Main Content Area */}
      {activeTab === 'budget' ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-stone-900 text-white text-xs">
            <span className="font-medium">House #{editableHouseId ?? '–'} garden estimate</span>
            <span className="font-bold">€{budget.totalEur.toLocaleString('fr-FR')}</span>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-stone-700">
              Placed Elements ({ownItems.length})
            </div>
            {ownItems.length === 0 ? (
              <div className="text-xs text-stone-500 py-4 text-center">
                No garden elements placed yet. Pick a tree, hedge, pergola, or light from the catalog!
              </div>
            ) : (
              ownItems.map((it) => {
                const entry = catalogMap.get(it.catalogId);
                const isSel = selectedItem?.id === it.id;
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => onSelectItem(it)}
                    className={`w-full text-left px-2.5 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 cursor-pointer transition ${
                      isSel
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                        : 'bg-white border-stone-200 hover:bg-stone-50 text-stone-800'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">
                        {it.label || entry?.name || it.catalogId}
                      </div>
                      <div className="text-[10px] text-stone-500">
                        House #{it.homeId} · ({it.x.toFixed(1)}, {it.z.toFixed(1)})
                      </div>
                    </div>
                    <span className="shrink-0 font-semibold text-stone-700">
                      €{entry?.estimatedCostEur ?? 0}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Search box */}
          <div className="px-3 pt-2 pb-1.5 bg-white">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Charente plants & structures…"
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-stone-200 bg-stone-50 focus:bg-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {/* Catalog Cards */}
          <div className="flex-1 overflow-y-auto px-3 pb-3 pt-1 space-y-1.5">
            {filteredCatalog.map((entry) => {
              const isPlacing = placingCatalogItem?.id === entry.id;
              const grows = entry.growthRate !== 'none';
              return (
                <button
                  key={entry.id}
                  type="button"
                  disabled={!editableHouseId}
                  onClick={() => onSelectForPlace(isPlacing ? null : entry)}
                  className={`w-full text-left p-2.5 rounded-xl border transition ${
                    isPlacing
                      ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-400'
                      : editableHouseId
                        ? 'bg-white border-stone-200 hover:border-emerald-300 hover:bg-emerald-50/40 cursor-pointer'
                        : 'bg-stone-50/70 border-stone-200 opacity-85 cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0 border border-black/15"
                        style={{ backgroundColor: entry.foliageColor }}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-stone-900 truncate">
                          {entry.name}
                        </div>
                        <div className="text-[10px] text-stone-500 truncate">{entry.frenchName}</div>
                      </div>
                    </div>
                    <div className="shrink-0 flex items-center gap-1">
                      <span className="text-[11px] font-semibold text-stone-700">
                        €{entry.estimatedCostEur}
                      </span>
                      {isPlacing && <Check className="w-3.5 h-3.5 text-emerald-700" />}
                    </div>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px]">
                    {grows ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-100/80 text-emerald-900 font-medium">
                        {entry.plantingSize.heightM}m → {entry.mature10YrSize.heightM}m (10yr)
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded bg-stone-100 text-stone-700 font-medium">
                        {entry.plantingSize.widthM}×{entry.plantingSize.depthM}×{entry.plantingSize.heightM}m
                      </span>
                    )}
                    {entry.foliageBehavior === 'evergreen' && (
                      <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800">Evergreen</span>
                    )}
                    {entry.foliageBehavior === 'deciduous' && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800">Deciduous</span>
                    )}
                    {entry.emissiveAtNight && (
                      <span className="px-1.5 py-0.5 rounded bg-yellow-100 text-amber-900 font-medium">
                        Dusk Glow
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* Footer Budget Bar */}
      <div className="px-3.5 py-2 bg-stone-50 border-t border-stone-200 flex items-center justify-between text-[11px] text-stone-700">
        <span>
          Garden total ({budget.totalCount}):{' '}
          <strong className="text-stone-900">€{budget.totalEur.toLocaleString('fr-FR')}</strong>
        </span>
        {activeTab !== 'budget' && (
          <button
            type="button"
            onClick={() => setActiveTab('budget')}
            className="text-emerald-700 font-semibold hover:underline cursor-pointer"
          >
            Budget →
          </button>
        )}
      </div>
    </aside>
  );
}
