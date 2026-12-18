import {
  Download,
  FolderKanban,
  Magnet,
  Package,
  Radio,
  Redo2,
  Ruler,
  ShoppingBag,
  Trash2,
  Undo2,
} from 'lucide-react';

interface DesignToolbarProps {
  homeId: number;
  showCatalog: boolean;
  showScenarios: boolean;
  scenarioCount: number;
  magneticSnap: boolean;
  measureMode: boolean;
  measurementCount: number;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  liveConnected: boolean;
  houseItemCount: number;
  houseTotalEur: number;
  onToggleCatalog: () => void;
  onToggleScenarios: () => void;
  onOpenImporter: () => void;
  onToggleSnap: () => void;
  onToggleMeasure: () => void;
  onClearMeasurements: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenShoppingList: () => void;
}

export function DesignToolbar({
  homeId,
  showCatalog,
  showScenarios,
  scenarioCount,
  magneticSnap,
  measureMode,
  measurementCount,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  liveConnected,
  houseItemCount,
  houseTotalEur,
  onToggleCatalog,
  onToggleScenarios,
  onOpenImporter,
  onToggleSnap,
  onToggleMeasure,
  onClearMeasurements,
  onUndo,
  onRedo,
  onOpenShoppingList,
}: DesignToolbarProps) {
  return (
    <div className="pointer-events-auto self-start flex flex-wrap items-center gap-1.5 bg-emerald-950/92 text-emerald-50 border border-emerald-500/40 px-2 py-1.5 rounded-xl shadow-md text-xs max-w-full">
      <button
        onClick={onToggleCatalog}
        className={`px-2.5 py-1 rounded-lg font-medium flex items-center gap-1.5 cursor-pointer ${
          showCatalog
            ? 'bg-emerald-500 text-emerald-950'
            : 'bg-emerald-900/80 hover:bg-emerald-800 text-emerald-50'
        }`}
      >
        <Package className="w-3.5 h-3.5" />
        Catalog
      </button>

      <button
        onClick={onOpenImporter}
        className="px-2.5 py-1 rounded-lg font-medium flex items-center gap-1.5 bg-amber-400 hover:bg-amber-300 text-stone-950 cursor-pointer"
        title="Import from IKEA URL, Quick-Paste, .glb upload, Kitchen Planner PDF, or AI 3D"
      >
        <Download className="w-3.5 h-3.5" />
        Import
      </button>

      <button
        onClick={onToggleScenarios}
        className={`px-2.5 py-1 rounded-lg font-medium flex items-center gap-1.5 cursor-pointer ${
          showScenarios
            ? 'bg-emerald-500 text-emerald-950'
            : 'bg-emerald-900/80 hover:bg-emerald-800 text-emerald-50'
        }`}
        title="Saved Design Scenarios — save snapshots & compare Option A vs Option B"
      >
        <FolderKanban className="w-3.5 h-3.5" />
        <span>Scenarios</span>
        {scenarioCount > 0 && (
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
              showScenarios ? 'bg-emerald-950/20 text-emerald-950' : 'bg-emerald-700/80 text-emerald-100'
            }`}
          >
            {scenarioCount}
          </span>
        )}
      </button>

      <button
        onClick={onToggleSnap}
        className={`px-2.5 py-1 rounded-lg font-medium flex items-center gap-1.5 cursor-pointer ${
          magneticSnap
            ? 'bg-emerald-800 text-emerald-100 border border-emerald-400/40'
            : 'bg-emerald-950/60 text-emerald-300/70 border border-emerald-800'
        }`}
        title="10cm grid + 20cm magnetic wall & furniture edge snapping (hold Alt while dragging to bypass)"
      >
        <Magnet className="w-3.5 h-3.5" />
        Snap {magneticSnap ? 'ON' : 'OFF'}
      </button>

      {/* Interactive 3D Tape Measure Tool */}
      <div className="flex items-center gap-0.5">
        <button
          onClick={onToggleMeasure}
          className={`px-2.5 py-1 rounded-lg font-medium flex items-center gap-1.5 cursor-pointer ${
            measureMode
              ? 'bg-sky-500 text-slate-950 font-semibold shadow-xs'
              : 'bg-emerald-900/80 hover:bg-emerald-800 text-emerald-50'
          }`}
          title="3D Tape Measure (M): click any two points on floors, walls, terraces, or furniture"
        >
          <Ruler className="w-3.5 h-3.5" />
          <span>Measure</span>
          {measurementCount > 0 && (
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                measureMode ? 'bg-slate-950/20 text-slate-950' : 'bg-sky-600/80 text-white'
              }`}
            >
              {measurementCount}
            </span>
          )}
        </button>
        {measurementCount > 0 && (
          <button
            onClick={onClearMeasurements}
            className="p-1.5 rounded-lg bg-emerald-900/80 hover:bg-rose-700/90 text-emerald-200 hover:text-white cursor-pointer"
            title="Clear all measurements"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Undo / Redo with descriptive action labels */}
      <div className="flex items-center gap-0.5 pl-1 border-l border-emerald-700/70">
        <button
          onClick={onUndo}
          disabled={!canUndo}
          className="px-2 py-1 rounded-lg hover:bg-emerald-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1 max-w-44"
          title={undoLabel ? `${undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
        >
          <Undo2 className="w-3.5 h-3.5 shrink-0" />
          {undoLabel && (
            <span className="hidden xl:inline truncate text-[11px] font-medium text-emerald-100">
              {undoLabel}
            </span>
          )}
        </button>
        <button
          onClick={onRedo}
          disabled={!canRedo}
          className="px-2 py-1 rounded-lg hover:bg-emerald-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1 max-w-44"
          title={redoLabel ? `${redoLabel} (Ctrl+Shift+Z / Ctrl+Y)` : 'Redo (Ctrl+Shift+Z / Ctrl+Y)'}
        >
          <Redo2 className="w-3.5 h-3.5 shrink-0" />
          {redoLabel && (
            <span className="hidden xl:inline truncate text-[11px] font-medium text-emerald-100">
              {redoLabel}
            </span>
          )}
        </button>
      </div>

      <button
        onClick={onOpenShoppingList}
        className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-medium flex items-center gap-1.5 cursor-pointer"
        title={`House ${homeId} Shopping List & Budget`}
      >
        <ShoppingBag className="w-3.5 h-3.5 text-emerald-300" />
        <span>
          {houseItemCount} · €{Math.round(houseTotalEur).toLocaleString('fr-FR')}
        </span>
      </button>

      <div
        className="flex items-center gap-1 pl-1.5 border-l border-emerald-700/70 text-[10px] text-emerald-200/90"
        title={liveConnected ? 'Live partner sync active (SSE)' : 'Reconnecting live sync…'}
      >
        <Radio className={`w-3 h-3 ${liveConnected ? 'text-emerald-400' : 'text-amber-400'}`} />
        <span className="hidden sm:inline">{liveConnected ? 'Live' : 'Sync…'}</span>
      </div>
    </div>
  );
}
