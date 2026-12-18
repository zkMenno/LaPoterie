export type NavPadAction =
  | 'forward'
  | 'backward'
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'rotateLeft'
  | 'rotateRight';

export interface NavAxes {
  /** +1 forward (W / ArrowUp / D-pad Up), -1 backward (S / ArrowDown / D-pad Down) */
  forward: number;
  /** +1 right (D / ArrowRight / D-pad Right), -1 left (A / ArrowLeft / D-pad Left) */
  right: number;
  /** +1 raise/elevate (E / PageUp / Pad Up), -1 lower (Q / PageDown / Pad Down) */
  up: number;
  /** +1 rotate left / CCW, -1 rotate right / CW */
  yaw: number;
  /** True when Shift is held for faster movement */
  fast: boolean;
}

export interface NavKeyboardOptions {
  /** Return true when keyboard navigation should be ignored (e.g., modal open). */
  isBlocked?: () => boolean;
  /** Return true when Arrow keys are reserved by another feature (e.g., Design Mode item nudge). */
  isArrowReserved?: () => boolean;
}

const TRACKED_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'ShiftLeft',
  'ShiftRight',
]);

const ARROW_CODES = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
/** Keys that move a selected design item instead of the camera (arrows + WASD; ZQSD maps onto WASD). */
const ITEM_MOVE_CODES = new Set([...ARROW_CODES, 'KeyW', 'KeyA', 'KeyS', 'KeyD']);

/**
 * Keyboard layout (AZERTY support, 16/12). Movement uses physical key positions (`e.code`), so on a French AZERTY
 * keyboard the keys labelled Z Q S D already send KeyW KeyA KeyS KeyD. Two gaps are covered here:
 *  1. Some setups report `e.code` by label, not position. Then Z would send "KeyZ" and Q "KeyQ" (= down).
 *     Once we know the layout is AZERTY, letters are mapped by their label instead.
 *  2. The on-screen hints should name the keys printed on the user's keyboard (ZQSD / A-E on AZERTY).
 * `azerty` is null until known: from navigator.keyboard.getLayoutMap() (Chromium) or the first key press that
 * shows a label/position mismatch (Z on KeyW, Q on KeyA, A on KeyQ).
 */
const AZERTY_LABEL_TO_CODE: Record<string, string> = { z: 'KeyW', q: 'KeyA', s: 'KeyS', d: 'KeyD', a: 'KeyQ', e: 'KeyE' };
const layoutListeners = new Set<() => void>();
export const keyboardLayout = { azerty: null as boolean | null };

function setAzerty(value: boolean): void {
  if (keyboardLayout.azerty === value) return;
  keyboardLayout.azerty = value;
  for (const l of layoutListeners) l();
}

export function subscribeKeyboardLayout(cb: () => void): () => void {
  layoutListeners.add(cb);
  return () => layoutListeners.delete(cb);
}

/** Ask the browser for the layout where it can tell (Chromium; needs a secure context). Silent elsewhere. */
export function detectKeyboardLayout(): void {
  const kb = (typeof navigator !== 'undefined' ? (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard : undefined);
  kb?.getLayoutMap?.()
    .then((map) => {
      const q = map.get('KeyQ');
      if (q) setAzerty(q === 'a');
    })
    .catch(() => {});
}

/** Logical movement code for a key event: physical position, or the label when the layout is AZERTY and the
 * browser reports codes by label. Unknown layout + "z" falls back to forward (KeyZ is unused otherwise). */
export function navCodeForEvent(e: Pick<KeyboardEvent, 'code' | 'key'>): string {
  const label = typeof e.key === 'string' && e.key.length === 1 ? e.key.toLowerCase() : '';
  if (label) {
    // Learn the layout from a position/label mismatch (only possible when codes are physical).
    if ((e.code === 'KeyW' && label === 'z') || (e.code === 'KeyA' && label === 'q') || (e.code === 'KeyQ' && label === 'a')) {
      setAzerty(true);
    }
    const codeAgreesWithLabel = e.code === `Key${label.toUpperCase()}`;
    if (codeAgreesWithLabel && keyboardLayout.azerty && AZERTY_LABEL_TO_CODE[label]) {
      return AZERTY_LABEL_TO_CODE[label];
    }
    if (!TRACKED_CODES.has(e.code) && label === 'z') return 'KeyW';
  }
  return e.code;
}

/** Short key hints for the UI, e.g. { move: 'ZQSD', updown: 'A-E' } on AZERTY. */
export function navKeyHints(): { move: string; updown: string } {
  if (keyboardLayout.azerty === true) return { move: 'ZQSD', updown: 'A-E' };
  if (keyboardLayout.azerty === false) return { move: 'WASD', updown: 'Q-E' };
  const fr = typeof navigator !== 'undefined' && /^fr\b/i.test(navigator.language ?? '');
  return fr ? { move: 'ZQSD / WASD', updown: 'A-E / Q-E' } : { move: 'WASD / ZQSD', updown: 'Q-E / A-E' };
}

/**
 * Check whether a keyboard event target or active document state should prevent
 * 3D viewport navigation keys from being hijacked.
 */
export function isTypingOrModalActive(target: EventTarget | null): boolean {
  if (target instanceof HTMLElement) {
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      target.isContentEditable ||
      Boolean(target.closest('[contenteditable="true"]'))
    ) {
      return true;
    }
  }
  if (typeof document !== 'undefined') {
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement ||
      (active instanceof HTMLElement && active.isContentEditable)
    ) {
      return true;
    }
    if (document.querySelector('[role="dialog"], [aria-modal="true"]')) {
      return true;
    }
  }
  return false;
}

/**
 * Shared zero-re-render navigation input & camera telemetry state.
 * Mutated by keyboard listeners, NavControlPad pointer events, and Scene3D useFrame;
 * read at 60fps by Scene3D controllers and CompassRose RAF loop.
 */
export const navInput = {
  keys: {} as Record<string, boolean>,
  padActions: new Set<NavPadAction>(),
  /** Tracks live e.shiftKey so Left/Right Shift always runs even if pressed before focus. */
  shiftHeld: false,
  /** Toggleable Run/Sprint state from mobile HUD button (combines with Shift key). */
  sprintToggle: false,
  /**
   * Current camera compass heading in degrees [0, 360):
   * 0 = North (-Z), 90 = East (+X), 180 = South (+Z), 270 = West (-X).
   */
  cameraAzimuthDeg: 0,
  /** Incremented whenever the user clicks the compass to align due North. */
  alignNorthSeq: 0,
  /** Incremented whenever the user presses Enter / Numpad 0 or clicks the door prompt. */
  doorInteractSeq: 0,
  /** Optional external guard set by App while modals are open. */
  _isBlocked: null as (() => boolean) | null,
  /** Optional external guard set by App when Arrow keys nudge a selected furniture item. */
  _isArrowReserved: null as (() => boolean) | null,
};

export function setPadAction(action: NavPadAction, active: boolean): void {
  if (active) {
    navInput.padActions.add(action);
  } else {
    navInput.padActions.delete(action);
  }
}

export function clearPadActions(): void {
  navInput.padActions.clear();
}

export function setSprintToggle(active: boolean): void {
  navInput.sprintToggle = active;
}

export function clearNavKeys(): void {
  for (const code of Object.keys(navInput.keys)) {
    navInput.keys[code] = false;
  }
  navInput.shiftHeld = false;
}

export function requestAlignNorth(): void {
  navInput.alignNorthSeq += 1;
}

export function requestDoorInteract(): void {
  navInput.doorInteractSeq += 1;
}

export function setCameraAzimuthDeg(deg: number): void {
  const normalized = ((deg % 360) + 360) % 360;
  if (Number.isFinite(normalized)) {
    navInput.cameraAzimuthDeg = normalized;
  }
}

export function getNavAxes(): NavAxes {
  const k = navInput.keys;
  const p = navInput.padActions;
  const arrowsBlocked = navInput._isArrowReserved?.() ?? false;

  const on = (code: string) => !arrowsBlocked && Boolean(k[code]);
  const keyForward = (on('KeyW') || on('ArrowUp') ? 1 : 0) - (on('KeyS') || on('ArrowDown') ? 1 : 0);
  const keyRight = (on('KeyD') || on('ArrowRight') ? 1 : 0) - (on('KeyA') || on('ArrowLeft') ? 1 : 0);
  const keyUp =
    (k['KeyE'] || k['PageUp'] ? 1 : 0) -
    (k['KeyQ'] || k['PageDown'] ? 1 : 0);

  const padForward = (p.has('forward') ? 1 : 0) - (p.has('backward') ? 1 : 0);
  const padRight = (p.has('right') ? 1 : 0) - (p.has('left') ? 1 : 0);
  const padUp = (p.has('up') ? 1 : 0) - (p.has('down') ? 1 : 0);
  const padYaw = (p.has('rotateLeft') ? 1 : 0) - (p.has('rotateRight') ? 1 : 0);

  return {
    forward: Math.max(-1, Math.min(1, keyForward + padForward)),
    right: Math.max(-1, Math.min(1, keyRight + padRight)),
    up: Math.max(-1, Math.min(1, keyUp + padUp)),
    yaw: Math.max(-1, Math.min(1, padYaw)),
    fast: Boolean(k['ShiftLeft'] || k['ShiftRight'] || navInput.shiftHeld || navInput.sprintToggle),
  };
}

export function hasActiveNavInput(axes: NavAxes): boolean {
  return axes.forward !== 0 || axes.right !== 0 || axes.up !== 0 || axes.yaw !== 0;
}

/**
 * Attach global keyboard listeners for smooth 3D navigation across Orbit, 2D Plan, and Walk modes.
 * Uses capture phase + preventDefault() on WASD/QE so Firefox "Find As You Type" never steals movement keys.
 * Returns a cleanup function.
 */
export function attachNavKeyboardListeners(options: NavKeyboardOptions = {}): () => void {
  navInput._isBlocked = options.isBlocked ?? null;
  navInput._isArrowReserved = options.isArrowReserved ?? null;
  detectKeyboardLayout();

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (navInput._isBlocked?.() || isTypingOrModalActive(e.target)) return;

    // Interactive door toggle: Space or Numpad 0 (skip Space if a button/link has keyboard focus)
    if (e.code === 'Numpad0' || e.code === 'Space') {
      const target = e.target instanceof HTMLElement ? e.target : null;
      const isFocusedControl =
        e.code === 'Space' &&
        Boolean(target && target.closest('button, a, [role="button"], [role="menuitem"]'));
      if (!isFocusedControl && !e.repeat) {
        e.preventDefault();
        requestDoorInteract();
      }
      return;
    }

    const code = navCodeForEvent(e);
    if (!TRACKED_CODES.has(code)) return;

    // A selected, editable item owns the move keys (Arrows / WASD / ZQSD): they move the item, not the camera.
    if (ITEM_MOVE_CODES.has(code) && navInput._isArrowReserved?.()) {
      navInput.keys[code] = false;
      return;
    }

    // Prevent Firefox "Search for text when you start typing" (WASD/ZQSD/Q/E) and page scroll (Arrows/PageUp/Down)
    if (code !== 'ShiftLeft' && code !== 'ShiftRight') {
      e.preventDefault();
    }

    navInput.keys[code] = true;
    navInput.shiftHeld = e.shiftKey || code === 'ShiftLeft' || code === 'ShiftRight';
  };

  const onKeyUp = (e: KeyboardEvent) => {
    const code = navCodeForEvent(e);
    if (!TRACKED_CODES.has(code)) return;
    navInput.keys[code] = false;
    navInput.shiftHeld = e.shiftKey;
  };

  const onBlur = () => {
    clearNavKeys();
    clearPadActions();
  };

  window.addEventListener('keydown', onKeyDown, { capture: true });
  window.addEventListener('keyup', onKeyUp, { capture: true });
  window.addEventListener('blur', onBlur);

  return () => {
    window.removeEventListener('keydown', onKeyDown, { capture: true });
    window.removeEventListener('keyup', onKeyUp, { capture: true });
    window.removeEventListener('blur', onBlur);
    clearNavKeys();
    navInput._isBlocked = null;
    navInput._isArrowReserved = null;
  };
}
