import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useNavKeyHints } from '../lib/useNavKeyHints';
import {
  ChevronDown,
  Eye,
  Footprints,
  Gamepad2,
  Ghost,
  Lamp,
  MapPin,
  ShieldCheck,
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react';
import type { FamilyMember } from '../types';
import type { InteriorLightMode } from './InteriorLights';

export const DEFAULT_WALK_FOV_DEG = 82;

export const WALK_SPEED_PRESETS = [
  { id: 'slow', label: 'Slow', speed: 2.5 },
  { id: 'normal', label: 'Medium', speed: 4.5 },
  { id: 'fast', label: 'Fast', speed: 7.5 },
] as const;

export const WALK_FOV_PRESETS = [
  { id: 'narrow', label: '55°', shortName: 'Narrow', title: 'Narrow (55°)', fov: 55 },
  { id: 'normal', label: '70°', shortName: 'Natural', title: 'Natural (70°)', fov: 70 },
  { id: 'wide', label: '82°', shortName: 'Human eye', title: 'Human eye / Wide (82°)', fov: 82 },
  { id: 'ultra', label: '95°', shortName: 'Ultra wide', title: 'Ultra wide (95°)', fov: 95 },
] as const;

export interface JoystickInput {
  x: number; // -1..1 (strafe left/right)
  y: number; // -1..1 (back/forward)
}

export interface NearbyDoorPrompt {
  id: string;
  isOpen: boolean;
  /** Room on the far side of the door (e.g. "Chambre 2", "Outside"). */
  label?: string;
  /** What the key does next, when it is not plain Open / Close (windows: "Tilt"). */
  action?: string;
  kind?: 'door' | 'window';
}

interface Props {
  isLoggedIn?: boolean;
  family: FamilyMember[];
  eyeHeightM: number;
  walkSpeedMps: number;
  walkFovDeg: number;
  isRunning: boolean;
  ghostMode: boolean;
  lightMode: InteriorLightMode;
  locationLabel: string;
  showJoystick: boolean;
  joystickRef: MutableRefObject<JoystickInput>;
  nearbyDoor: NearbyDoorPrompt | null;
  onEyeHeightChange: (v: number) => void;
  onWalkSpeedChange: (v: number) => void;
  onWalkFovChange: (v: number) => void;
  onCommitWalkPrefs: (eye: number, speed: number) => void;
  onToggleRunning: () => void;
  onToggleGhost: () => void;
  onCycleLightMode: () => void;
  onToggleJoystick: () => void;
  onInteractDoor: () => void;
}

/**
 * Videogame-style responsive Walkthrough HUD for iPhone, iPad, and Desktop:
 * - Compact live location badge + labeled Walking Speed presets (Slow / Medium / Fast; hold Shift on desktop to run)
 * - FOV dropdown submenu (presets 55° / 70° / 82° / 95° + slider), Lights, Joystick & Settings pills
 * - Interactive door prompt pill ([Space / 0] Open / Close door) when near a hinged doorway
 * - Optional pointerId-isolated analog virtual thumbstick for smooth two-thumb mobile walking
 */
export function WalkthroughHud({
  isLoggedIn = false,
  family,
  eyeHeightM,
  walkSpeedMps,
  walkFovDeg,
  isRunning,
  ghostMode,
  lightMode,
  locationLabel,
  showJoystick,
  joystickRef,
  nearbyDoor,
  onEyeHeightChange,
  onWalkSpeedChange,
  onWalkFovChange,
  onCommitWalkPrefs,
  onToggleRunning,
  onToggleGhost,
  onCycleLightMode,
  onToggleJoystick,
  onInteractDoor,
}: Props) {
  const keyHints = useNavKeyHints();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fovMenuOpen, setFovMenuOpen] = useState(false);
  const fovMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!settingsOpen && !fovMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSettingsOpen(false);
        setFovMenuOpen(false);
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (fovMenuOpen && fovMenuRef.current && !fovMenuRef.current.contains(e.target as Node)) {
        setFovMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, [settingsOpen, fovMenuOpen]);

  const focusRing =
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1';

  const activePresetId =
    WALK_SPEED_PRESETS.reduce((best, p) =>
      Math.abs(p.speed - walkSpeedMps) < Math.abs(best.speed - walkSpeedMps) ? p : best
    ).id;

  return (
    <>
      {/* Desktop Walkthrough HUD row (hidden on mobile <lg so it NEVER collides with top-right Compass & Hamburger menu; mobile walk controls live cleanly in the Hamburger menu) */}
      <div className="hidden lg:flex flex-col items-end gap-1.5 pointer-events-none w-full">
        {/* Live Room / Location + Quick Action Bar */}
        <div
          role="toolbar"
          aria-label="Walkthrough controls"
          className="pointer-events-auto flex flex-wrap items-center justify-end gap-1 bg-white/95 sm:backdrop-blur-md border border-stone-300/90 shadow-lg ring-1 ring-stone-950/10 rounded-xl p-1"
        >
          <div className="px-2 py-1 flex items-center gap-1 text-[11px] font-semibold text-stone-900 max-w-[175px] truncate">
            <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span className="truncate">{locationLabel}</span>
          </div>

          {/* Labeled Walking Speed Presets (Slow / Medium / Fast; hold Shift to run) */}
          <div
            role="group"
            aria-label="Walking speed"
            title="Walking speed — hold Left or Right Shift to run (2×)"
            className="flex items-center bg-stone-100 rounded-lg p-0.5 border border-stone-200/80"
          >
            <span className="flex items-center gap-1 pl-1.5 pr-1.5 text-[11px] font-medium text-stone-500 select-none">
              <Footprints className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <span>Walk speed</span>
            </span>
            {WALK_SPEED_PRESETS.map((preset) => {
              const selected = activePresetId === preset.id && Math.abs(walkSpeedMps - preset.speed) < 0.8;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    onWalkSpeedChange(preset.speed);
                    onCommitWalkPrefs(eyeHeightM, preset.speed);
                  }}
                  aria-pressed={selected}
                  title={`${preset.label} walking speed (${preset.speed} m/s · hold Shift to run)`}
                  className={`min-h-7 px-2 py-0.5 rounded-md text-[11px] font-semibold transition cursor-pointer ${focusRing} ${
                    selected
                      ? 'bg-emerald-700 text-white shadow-2xs'
                      : 'text-stone-700 hover:text-stone-950 hover:bg-stone-200/70'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {isLoggedIn && (
            <button
              type="button"
              onClick={onToggleGhost}
              aria-pressed={ghostMode}
              aria-label={
                ghostMode
                  ? 'Turn on solid walls'
                  : 'Walk through walls and closed doors'
              }
              className={`min-h-8 px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 transition cursor-pointer ${focusRing} ${
                ghostMode
                  ? 'bg-violet-600 text-white shadow-2xs'
                  : 'bg-stone-100 text-stone-800 hover:bg-stone-200 border border-stone-200/80'
              }`}
              title="Walk through walls & closed doors (shortcut: G)"
            >
              {ghostMode ? (
                <Ghost className="w-3.5 h-3.5" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
              )}
              <span>{ghostMode ? 'Pass walls' : 'Solid walls'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onCycleLightMode}
            aria-label={`Cycle indoor and outdoor lights mode (currently ${lightMode})`}
            className={`min-h-8 px-2 py-1 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 transition cursor-pointer ${focusRing} ${
              lightMode === 'on'
                ? 'bg-amber-600 text-white shadow-2xs'
                : lightMode === 'auto'
                  ? 'bg-amber-50 text-amber-900 border border-amber-300/90 hover:bg-amber-100'
                  : 'bg-stone-100 text-stone-700 hover:bg-stone-200 border border-stone-200/80'
            }`}
            title={`Indoor & outdoor lights: ${lightMode} (click to switch Auto / On / Off)`}
          >
            <Lamp className="w-3.5 h-3.5" />
            <span className="capitalize">Lights: {lightMode}</span>
          </button>

          {/* FOV Angle Submenu (presets + fine slider, matching mobile controls) */}
          <div ref={fovMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setFovMenuOpen((v) => !v);
                setSettingsOpen(false);
              }}
              aria-expanded={fovMenuOpen}
              aria-haspopup="true"
              aria-controls="walkthrough-fov-popover"
              aria-label={`Field of view ${Math.round(walkFovDeg)} degrees — open FOV menu`}
              title="Field of View angle (click to choose preset or fine-tune)"
              className={`min-h-8 px-2 py-1 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 transition cursor-pointer ${focusRing} ${
                fovMenuOpen
                  ? 'bg-emerald-700 text-white shadow-2xs'
                  : 'bg-stone-100 text-stone-800 hover:bg-stone-200 border border-stone-200/80'
              }`}
            >
              <Eye className={`w-3.5 h-3.5 ${fovMenuOpen ? 'text-white' : 'text-emerald-700'}`} />
              <span className="tabular-nums">FOV {Math.round(walkFovDeg)}°</span>
              <ChevronDown className={`w-3 h-3 transition-transform ${fovMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {fovMenuOpen && (
              <div
                id="walkthrough-fov-popover"
                role="region"
                aria-label="Field of view settings"
                className="absolute right-0 top-full mt-1.5 z-40 w-64 bg-white/96 sm:backdrop-blur-md border border-stone-300/90 shadow-xl ring-1 ring-stone-950/10 rounded-xl p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-stone-800">Field of View (FOV)</span>
                  <span className="font-semibold text-emerald-700 tabular-nums">{Math.round(walkFovDeg)}°</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Field of view presets">
                  {WALK_FOV_PRESETS.map((preset) => {
                    const selected = Math.abs(walkFovDeg - preset.fov) <= 4;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => onWalkFovChange(preset.fov)}
                        aria-pressed={selected}
                        title={preset.title}
                        className={`px-2.5 py-1.5 rounded-lg text-left transition cursor-pointer ${focusRing} ${
                          selected
                            ? 'bg-emerald-700 text-white shadow-2xs'
                            : 'bg-stone-100 text-stone-800 hover:bg-stone-200 border border-stone-200/80'
                        }`}
                      >
                        <div className="text-[11px] font-semibold tabular-nums">{preset.label}</div>
                        <div className={`text-[10px] ${selected ? 'text-emerald-100' : 'text-stone-500'}`}>
                          {preset.shortName}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="space-y-1">
                  <input
                    type="range"
                    min={48}
                    max={105}
                    step={1}
                    value={walkFovDeg}
                    onChange={(e) => onWalkFovChange(Number(e.target.value))}
                    aria-label="Field of view in degrees"
                    className={`w-full h-5 accent-emerald-700 cursor-pointer rounded ${focusRing}`}
                  />
                  <div className="flex justify-between text-[10px] text-stone-400 tabular-nums">
                    <span>48°</span>
                    <span>82° default</span>
                    <span>105°</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleJoystick}
            aria-pressed={showJoystick}
            aria-label={showJoystick ? 'Hide on-screen walking thumbstick' : 'Show on-screen walking thumbstick'}
            className={`min-h-8 px-2 py-1 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 transition cursor-pointer ${focusRing} ${
              showJoystick
                ? 'bg-emerald-700 text-white shadow-2xs'
                : 'bg-stone-100 text-stone-800 hover:bg-stone-200 border border-stone-200/80'
            }`}
            title="Toggle on-screen thumbstick"
          >
            <Gamepad2 className="w-3.5 h-3.5" />
          </button>

          {isLoggedIn && (
            <button
              type="button"
              onClick={() => {
                setSettingsOpen((v) => !v);
                setFovMenuOpen(false);
              }}
              aria-expanded={settingsOpen}
              aria-controls="walkthrough-settings-panel"
              aria-label={settingsOpen ? 'Close walk settings' : 'Open eye height and walk speed settings'}
              className={`min-h-8 px-2 py-1 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 transition cursor-pointer ${focusRing} ${
                settingsOpen
                  ? 'bg-stone-900 text-white'
                  : 'bg-stone-100 text-stone-800 hover:bg-stone-200 border border-stone-200/80'
              }`}
              title="Eye height, walk speed & FOV settings"
            >
              {settingsOpen ? <X className="w-3.5 h-3.5" /> : <SlidersHorizontal className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        {/* Collapsible Eye Height & Walk Speed Card (signed-in family members only) */}
        {isLoggedIn && settingsOpen && (
          <div
            id="walkthrough-settings-panel"
            role="region"
            aria-label="Eye height and walk speed settings"
            className="pointer-events-auto w-72 bg-white/95 sm:backdrop-blur-md border border-stone-300/90 shadow-xl ring-1 ring-stone-950/10 rounded-xl p-3 space-y-2.5"
          >
            <div className="text-[11px] font-semibold uppercase tracking-wide text-stone-600 flex items-center justify-between gap-2">
              <span>Walk Settings</span>
              <span className="font-normal normal-case text-stone-500">{keyHints.move} · Shift · Space/0</span>
            </div>

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Family eye-height presets">
              {family.map((f) => {
                const isSelected = Math.abs(eyeHeightM - f.eyeHeightM) < 0.015;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      onEyeHeightChange(f.eyeHeightM);
                      onCommitWalkPrefs(f.eyeHeightM, walkSpeedMps);
                    }}
                    aria-pressed={isSelected}
                    aria-label={`Set eye height to ${f.displayName} (${f.eyeHeightM.toFixed(2)} meters)`}
                    className={`min-h-7 px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer transition ${focusRing} ${
                      isSelected
                        ? 'bg-emerald-700 text-white shadow-2xs'
                        : 'bg-stone-100 text-stone-800 hover:bg-stone-200 border border-stone-200/80'
                    }`}
                  >
                    {f.displayName} ({f.eyeHeightM.toFixed(2)}m)
                  </button>
                );
              })}
            </div>

            <label className="block space-y-0.5">
              <div className="flex justify-between text-[11px] text-stone-700">
                <span>Eye height</span>
                <span className="font-semibold text-stone-900 tabular-nums">{eyeHeightM.toFixed(2)} m</span>
              </div>
              <input
                type="range"
                min={1.2}
                max={2.1}
                step={0.02}
                value={eyeHeightM}
                onChange={(e) => onEyeHeightChange(Number(e.target.value))}
                onMouseUp={() => onCommitWalkPrefs(eyeHeightM, walkSpeedMps)}
                onTouchEnd={() => onCommitWalkPrefs(eyeHeightM, walkSpeedMps)}
                aria-label="Eye height in meters"
                className={`w-full h-5 accent-emerald-700 cursor-pointer rounded ${focusRing}`}
              />
            </label>

            <label className="block space-y-0.5">
              <div className="flex justify-between text-[11px] text-stone-700">
                <span>Walk speed</span>
                <span className="font-semibold text-stone-900 tabular-nums">
                  {walkSpeedMps.toFixed(1)} m/s
                </span>
              </div>
              <input
                type="range"
                min={1.0}
                max={10.0}
                step={0.5}
                value={walkSpeedMps}
                onChange={(e) => onWalkSpeedChange(Number(e.target.value))}
                onMouseUp={() => onCommitWalkPrefs(eyeHeightM, walkSpeedMps)}
                onTouchEnd={() => onCommitWalkPrefs(eyeHeightM, walkSpeedMps)}
                aria-label="Walk speed in meters per second"
                className={`w-full h-5 accent-emerald-700 cursor-pointer rounded ${focusRing}`}
              />
            </label>

            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] text-stone-700">
                <span>Field of View (FOV)</span>
                <span className="font-semibold text-stone-900 tabular-nums">{Math.round(walkFovDeg)}°</span>
              </div>
              <div className="grid grid-cols-4 gap-1" role="group" aria-label="Field of view presets">
                {WALK_FOV_PRESETS.map((preset) => {
                  const selected = Math.abs(walkFovDeg - preset.fov) <= 4;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onWalkFovChange(preset.fov)}
                      aria-pressed={selected}
                      title={preset.title}
                      className={`py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition ${focusRing} ${
                        selected
                          ? 'bg-emerald-700 text-white shadow-2xs'
                          : 'bg-stone-100 text-stone-800 hover:bg-stone-200 border border-stone-200/80'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <input
                type="range"
                min={48}
                max={105}
                step={1}
                value={walkFovDeg}
                onChange={(e) => onWalkFovChange(Number(e.target.value))}
                aria-label="Field of view in degrees"
                className={`w-full h-5 accent-emerald-700 cursor-pointer rounded ${focusRing}`}
              />
            </div>

            <div className="text-[10px] text-stone-600 pt-1.5 border-t border-stone-200/70">
              Drag to look · <strong>Space</strong> or <strong>Numpad 0</strong> opens the door or window in the centre of the screen · Hold <strong>Left</strong> or <strong>Right Shift</strong> to run.
            </div>
          </div>
        )}
      </div>

      {/* Door prompt, Skyrim-style: the door itself is never tinted. A small diamond reticle sits at the
          screen centre and a quiet label below it names where the door leads and the key to press.
          Still a button so phones can tap it. */}
      {nearbyDoor && (
        <>
          <div
            aria-hidden
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-30 pointer-events-none w-2 h-2 rotate-45 border border-white/90 shadow-[0_0_3px_rgba(0,0,0,0.9)]"
          />
          <button
            type="button"
            onClick={onInteractDoor}
            aria-label={
              nearbyDoor.kind === 'window'
                ? `${nearbyDoor.action ?? (nearbyDoor.isOpen ? 'Close' : 'Open')} window`
                : `${nearbyDoor.isOpen ? 'Close' : 'Open'} door${nearbyDoor.label ? ` to ${nearbyDoor.label}` : ''}`
            }
            className="fixed left-1/2 top-1/2 -translate-x-1/2 mt-10 z-30 pointer-events-auto flex flex-col items-center gap-1 px-3 py-1 text-white cursor-pointer select-none bg-transparent [text-shadow:0_1px_3px_rgba(0,0,0,0.95),0_0_10px_rgba(0,0,0,0.6)]"
          >
            {nearbyDoor.label && (
              <span className="font-serif text-[15px] uppercase tracking-[0.22em] leading-none">{nearbyDoor.label}</span>
            )}
            <span className="flex items-center gap-2 text-[12px] tracking-[0.12em] text-stone-100/95 leading-none">
              <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded-sm border border-white/70 text-[10px] font-mono text-white bg-black/30">
                Space
              </kbd>
              <span>{nearbyDoor.action ?? (nearbyDoor.isOpen ? 'Close' : 'Open')}</span>
            </span>
          </button>
        </>
      )}

      {/* Zero-rerender 60fps Virtual Analog Thumbstick (+ Mobile-only Run toggle where there is no Shift key) */}
      {showJoystick && (
        <>
          <VirtualThumbstick joystickRef={joystickRef} />
          <button
            type="button"
            onClick={onToggleRunning}
            aria-pressed={isRunning}
            aria-label={isRunning ? 'Stop running' : 'Toggle running'}
            className={`lg:hidden fixed bottom-24 right-4 z-30 pointer-events-auto h-11 px-3.5 rounded-full font-semibold text-xs flex items-center gap-1.5 shadow-xl border-2 transition cursor-pointer select-none ${
              isRunning
                ? 'bg-amber-400 text-stone-950 border-amber-200'
                : 'bg-stone-950/65 text-white border-white/40 hover:bg-stone-900/80'
            }`}
            style={{ marginBottom: 'env(safe-area-inset-bottom, 0px)' }}
          >
            <Zap className="w-4 h-4" />
            <span>{isRunning ? 'Running' : 'Run'}</span>
          </button>
        </>
      )}
    </>
  );
}

/**
 * 60fps mobile-game virtual analog stick:
 * - Zero React state updates during drag (direct GPU-accelerated translate3d on DOM ref)
 * - PointerId-isolated so the right thumb can simultaneously pan/look around smoothly
 * - Subtle deadzone (6%) + smooth nonlinear response curve for precise indoor walking
 */
export function VirtualThumbstick({ joystickRef }: { joystickRef: MutableRefObject<JoystickInput> }) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const activePointerId = useRef<number | null>(null);
  const centerRef = useRef<{ cx: number; cy: number }>({ cx: 0, cy: 0 });
  const maxR = 38;

  const setVisualKnob = (dx: number, dy: number, active: boolean) => {
    const knobEl = knobRef.current;
    if (knobEl) {
      knobEl.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${active ? 1.06 : 1})`;
      knobEl.style.boxShadow = active
        ? '0 0 0 3px rgba(16, 185, 129, 0.45), 0 6px 16px rgba(0, 0, 0, 0.35)'
        : '0 4px 12px rgba(0, 0, 0, 0.28)';
    }
    const baseEl = baseRef.current;
    if (baseEl) {
      baseEl.style.borderColor = active ? 'rgba(52, 211, 153, 0.85)' : 'rgba(255, 255, 255, 0.45)';
    }
  };

  useEffect(() => {
    return () => {
      activePointerId.current = null;
      joystickRef.current.x = 0;
      joystickRef.current.y = 0;
    };
  }, [joystickRef]);

  const updateFromClient = (clientX: number, clientY: number) => {
    let dx = clientX - centerRef.current.cx;
    let dy = clientY - centerRef.current.cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    setVisualKnob(dx, dy, true);

    const norm = Math.min(1, dist / maxR);
    if (norm < 0.06) {
      joystickRef.current.x = 0;
      joystickRef.current.y = 0;
      return;
    }
    // Smooth nonlinear game-pad ramp so slow indoor steps feel accurate and full tilt hits full speed
    const curved = Math.pow((norm - 0.06) / 0.94, 1.3);
    const inv = dist > 0.001 ? curved / dist : 0;
    joystickRef.current.x = dx * inv;
    joystickRef.current.y = -dy * inv; // up on screen = forward (+1)
  };

  const resetStick = () => {
    activePointerId.current = null;
    joystickRef.current.x = 0;
    joystickRef.current.y = 0;
    setVisualKnob(0, 0, false);
  };

  return (
    <div
      ref={baseRef}
      data-walk-joystick="true"
      role="application"
      aria-label="Virtual walking thumbstick — drag to move"
      onPointerDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
        if (activePointerId.current !== null) return;
        const el = baseRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        centerRef.current = { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
        activePointerId.current = e.pointerId;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // ignore if browser/synthetic pointer does not support capture
        }
        updateFromClient(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (activePointerId.current !== e.pointerId) return;
        e.stopPropagation();
        e.preventDefault();
        updateFromClient(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (activePointerId.current !== e.pointerId) return;
        e.stopPropagation();
        resetStick();
      }}
      onPointerCancel={(e) => {
        if (activePointerId.current !== e.pointerId) return;
        resetStick();
      }}
      onLostPointerCapture={() => {
        if (activePointerId.current !== null) resetStick();
      }}
      className="pointer-events-auto fixed bottom-20 left-4 lg:bottom-6 lg:left-[84px] z-30 w-28 h-28 rounded-full bg-stone-950/35 sm:backdrop-blur-md border-2 border-white/45 shadow-2xl flex items-center justify-center touch-none select-none transition-colors duration-150"
      style={{ marginBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      {/* Subtle inner guide ring & directional pips */}
      <div className="pointer-events-none absolute inset-3 rounded-full border border-white/25" />
      <span className="pointer-events-none absolute top-1.5 text-[9px] font-bold text-white/55">▲</span>
      <span className="pointer-events-none absolute bottom-1.5 text-[9px] font-bold text-white/55">▼</span>
      <span className="pointer-events-none absolute left-2 text-[9px] font-bold text-white/55">◀</span>
      <span className="pointer-events-none absolute right-2 text-[9px] font-bold text-white/55">▶</span>
      {/* GPU-accelerated thumb nub (zero React re-renders during drag) */}
      <div
        ref={knobRef}
        className="pointer-events-none w-11 h-11 rounded-full bg-white/95 border-2 border-emerald-600/60 will-change-transform"
        style={{
          transform: 'translate3d(0px, 0px, 0) scale(1)',
          boxShadow: '0 4px 12px rgba(0, 0, 0, 0.28)',
        }}
      />
    </div>
  );
}
