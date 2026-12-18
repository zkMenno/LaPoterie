import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useNavKeyHints } from '../lib/useNavKeyHints';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Gamepad2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import type { CameraMode } from '../types';
import { clearPadActions, setPadAction, type NavPadAction } from '../lib/navInput';

const STORAGE_KEY = 'lapoterie.navControlPadCollapsed';

function readInitialCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
  } catch {
    // Ignore storage errors (private browsing, etc.)
  }
  // Keep narrow mobile viewports uncluttered by default; expanded on desktop/tablet
  return window.innerWidth < 640;
}

interface Props {
  cameraMode: CameraMode;
}

/**
 * Compact, collapsible floating directional control pad for smooth press-and-hold
 * navigation (mouse & touch via pointer capture) in Orbit, 2D Plan, and Walk modes.
 */
export function NavControlPad({ cameraMode }: Props) {
  const [collapsed, setCollapsed] = useState<boolean>(readInitialCollapsed);
  const keyHints = useNavKeyHints();
  const [activeActions, setActiveActions] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(collapsed));
    } catch {
      // Ignore storage errors
    }
  }, [collapsed]);

  // Never leave a pad action stuck when collapsing or unmounting
  useEffect(() => {
    if (collapsed) {
      clearPadActions();
      setActiveActions({});
    }
    return () => {
      clearPadActions();
    };
  }, [collapsed]);

  const setHeld = useCallback((action: NavPadAction, active: boolean) => {
    setPadAction(action, active);
    setActiveActions((prev) => {
      if (Boolean(prev[action]) === active) return prev;
      return { ...prev, [action]: active };
    });
  }, []);

  const focusRing =
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1';

  if (collapsed) {
    return (
      <div className="relative group pointer-events-auto">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className={`min-h-10 sm:min-h-9 flex items-center gap-1.5 px-3 sm:px-2.5 py-2 rounded-xl bg-white/95 sm:backdrop-blur-md border border-stone-300/90 shadow-lg ring-1 ring-stone-950/10 text-xs font-medium text-stone-900 hover:bg-white cursor-pointer select-none transition ${focusRing}`}
          title={`Show navigation pad — Shortcuts: ${keyHints.move} / Arrows / ${keyHints.updown} / Shift`}
          aria-label={`Show on-screen navigation pad (Keyboard shortcuts: ${keyHints.move} or Arrows to move, ${keyHints.updown} for elevation, Shift for faster speed)`}
          aria-expanded={false}
        >
          <Gamepad2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-700" />
          <span>Nav</span>
        </button>
        <div
          role="tooltip"
          className="hidden sm:block pointer-events-none absolute right-full top-1/2 -translate-y-1/2 mr-2 whitespace-nowrap rounded-lg bg-stone-900/92 text-white border border-white/15 shadow-lg px-2.5 py-1 text-[10px] font-medium opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
        >
          {keyHints.move} / Arrows · {keyHints.updown} · Shift
        </div>
      </div>
    );
  }

  const isPlan2d = cameraMode === 'plan2d';
  const isWalk = cameraMode === 'walk';

  const downLabel = isPlan2d ? 'Zoom +' : isWalk ? 'Look ↓' : 'Lower';
  const upLabel = isPlan2d ? 'Zoom −' : isWalk ? 'Look ↑' : 'Raise';

  return (
    <div
      role="region"
      aria-label="On-screen camera navigation pad"
      className="relative group pointer-events-auto bg-white/95 sm:backdrop-blur-md border border-stone-300/90 shadow-xl ring-1 ring-stone-950/10 rounded-2xl p-2 w-[156px] sm:w-[148px] select-none touch-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Subtle floating shortcut tooltip on hover/focus (desktop) */}
      <div
        role="tooltip"
        className="hidden sm:block pointer-events-none absolute right-full top-2 mr-2 whitespace-nowrap rounded-lg bg-stone-900/92 text-white border border-white/15 shadow-lg px-2.5 py-1 text-[10px] font-medium opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
      >
        Keys: {keyHints.move} / Arrows · {keyHints.updown} · Shift
      </div>

      {/* Header */}
      <div className="flex items-center justify-between gap-1 pb-1.5 mb-1.5 border-b border-stone-200/80">
        <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-stone-700">
          <Gamepad2 className="w-3.5 h-3.5 text-emerald-700" />
          <span>Move</span>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          className={`min-h-9 min-w-9 sm:min-h-7 sm:min-w-7 rounded-lg bg-stone-100 hover:bg-stone-200 border border-stone-200/80 text-xs font-semibold text-stone-800 flex items-center justify-center cursor-pointer transition ${focusRing}`}
          title="Collapse navigation pad"
          aria-label="Collapse navigation pad"
          aria-expanded={true}
        >
          ×
        </button>
      </div>

      {/* 2x3 Directional + Rotate Grid */}
      <div className="grid grid-cols-3 gap-1">
        <HoldButton
          action="rotateLeft"
          active={Boolean(activeActions.rotateLeft)}
          disabled={isPlan2d}
          onHoldChange={setHeld}
          title="Rotate Left (Hold Shift for faster speed)"
          ariaLabel="Rotate camera left"
        >
          <RotateCcw className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
        </HoldButton>

        <HoldButton
          action="forward"
          active={Boolean(activeActions.forward)}
          onHoldChange={setHeld}
          title="Move Forward (W / ↑ · Shift faster)"
          ariaLabel="Move forward (W or Up Arrow)"
        >
          <ArrowUp className="w-4 h-4" />
        </HoldButton>

        <HoldButton
          action="rotateRight"
          active={Boolean(activeActions.rotateRight)}
          disabled={isPlan2d}
          onHoldChange={setHeld}
          title="Rotate Right (Hold Shift for faster speed)"
          ariaLabel="Rotate camera right"
        >
          <RotateCw className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
        </HoldButton>

        <HoldButton
          action="left"
          active={Boolean(activeActions.left)}
          onHoldChange={setHeld}
          title="Move Left (A / ← · Shift faster)"
          ariaLabel="Move left (A or Left Arrow)"
        >
          <ArrowLeft className="w-4 h-4" />
        </HoldButton>

        <HoldButton
          action="backward"
          active={Boolean(activeActions.backward)}
          onHoldChange={setHeld}
          title="Move Backward (S / ↓ · Shift faster)"
          ariaLabel="Move backward (S or Down Arrow)"
        >
          <ArrowDown className="w-4 h-4" />
        </HoldButton>

        <HoldButton
          action="right"
          active={Boolean(activeActions.right)}
          onHoldChange={setHeld}
          title="Move Right (D / → · Shift faster)"
          ariaLabel="Move right (D or Right Arrow)"
        >
          <ArrowRight className="w-4 h-4" />
        </HoldButton>
      </div>

      {/* Elevation / Zoom / Look Up-Down Row */}
      <div className="grid grid-cols-2 gap-1 mt-1.5 pt-1.5 border-t border-stone-200/70">
        <HoldButton
          action="down"
          active={Boolean(activeActions.down)}
          onHoldChange={setHeld}
          title={`${downLabel} (Q / PgDn · Shift faster)`}
          ariaLabel={`${downLabel} (Q or Page Down)`}
          wide
        >
          {isPlan2d ? <Plus className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          <span className="text-[10px] font-semibold">{downLabel}</span>
        </HoldButton>

        <HoldButton
          action="up"
          active={Boolean(activeActions.up)}
          onHoldChange={setHeld}
          title={`${upLabel} (E / PgUp · Shift faster)`}
          ariaLabel={`${upLabel} (E or Page Up)`}
          wide
        >
          {isPlan2d ? <Minus className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          <span className="text-[10px] font-semibold">{upLabel}</span>
        </HoldButton>
      </div>

      {/* Subtle compact keyboard shortcut hint */}
      <div className="hidden sm:block mt-1.5 pt-1 border-t border-stone-100 text-center text-[9px] font-medium text-stone-500 tracking-tight">
        {keyHints.move} / Arrows · {keyHints.updown} · Shift
      </div>
    </div>
  );
}

function HoldButton({
  action,
  active,
  disabled = false,
  wide = false,
  onHoldChange,
  title,
  ariaLabel,
  children,
}: {
  action: NavPadAction;
  active: boolean;
  disabled?: boolean;
  wide?: boolean;
  onHoldChange: (action: NavPadAction, active: boolean) => void;
  title: string;
  ariaLabel: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      aria-pressed={active}
      onPointerDown={(e) => {
        if (disabled) return;
        e.preventDefault();
        e.stopPropagation();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture is unavailable in synthetic events
        }
        onHoldChange(action, true);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        onHoldChange(action, false);
      }}
      onPointerCancel={() => onHoldChange(action, false)}
      onLostPointerCapture={() => onHoldChange(action, false)}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          onHoldChange(action, true);
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          onHoldChange(action, false);
        }
      }}
      onBlur={() => onHoldChange(action, false)}
      onContextMenu={(e) => e.preventDefault()}
      className={`${
        wide ? 'h-10 sm:h-8 px-1 gap-0.5' : 'h-10 sm:h-9 w-full'
      } rounded-lg flex items-center justify-center transition touch-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1 ${
        disabled
          ? 'bg-stone-100/70 text-stone-400 border border-stone-200/50 cursor-not-allowed'
          : active
            ? 'bg-emerald-700 text-white shadow-inner scale-95 cursor-pointer'
            : 'bg-stone-100 hover:bg-stone-200 text-stone-800 border border-stone-200/80 cursor-pointer'
      }`}
    >
      {children}
    </button>
  );
}
