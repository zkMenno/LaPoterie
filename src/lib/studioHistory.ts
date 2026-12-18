import type { PlacedItem } from '../types';

export type StudioActionKind =
  | 'add'
  | 'duplicate'
  | 'move'
  | 'rotate'
  | 'resize'
  | 'delete'
  | 'edit'
  | 'scenario';

export type StudioHistoryEntry =
  | {
      kind: 'update';
      action: 'move' | 'rotate' | 'resize' | 'edit';
      itemId: number;
      itemName: string;
      before: Partial<PlacedItem>;
      after: Partial<PlacedItem>;
      timestamp: number;
    }
  | {
      kind: 'create';
      action: 'add' | 'duplicate';
      itemId: number;
      itemName: string;
      snapshot: PlacedItem;
      timestamp: number;
    }
  | {
      kind: 'delete';
      action: 'delete';
      itemId: number;
      itemName: string;
      snapshot: PlacedItem;
      timestamp: number;
    }
  | {
      kind: 'scenario';
      action: 'scenario';
      homeId: number;
      scenarioName: string;
      beforeItems: PlacedItem[];
      afterItems: PlacedItem[];
      timestamp: number;
    };

export interface HouseHistoryStack {
  undo: StudioHistoryEntry[];
  redo: StudioHistoryEntry[];
}

export interface StudioHistoryState {
  maxDepth: number;
  byHouse: Record<number, HouseHistoryStack>;
}

const EMPTY_STACK: HouseHistoryStack = { undo: [], redo: [] };

export function createStudioHistory(maxDepth = 50): StudioHistoryState {
  return {
    maxDepth: Math.max(1, maxDepth),
    byHouse: {},
  };
}

export function getHouseHistory(state: StudioHistoryState, homeId: number | null): HouseHistoryStack {
  if (!homeId) return EMPTY_STACK;
  return state.byHouse[homeId] ?? EMPTY_STACK;
}

/** Classify a PlacedItem patch into a human-friendly action type for Undo/Redo labels. */
export function classifyPatchAction(patch: Partial<PlacedItem>): 'move' | 'rotate' | 'resize' | 'edit' {
  const keys = Object.keys(patch);
  if (
    keys.includes('widthCm') ||
    keys.includes('depthCm') ||
    keys.includes('heightCm') ||
    keys.includes('dropCm')
  ) {
    return 'resize';
  }
  const hasPos = keys.includes('x') || keys.includes('y') || keys.includes('z');
  const hasRot = keys.includes('rotationY');
  if (hasRot && !hasPos) {
    return 'rotate';
  }
  if (hasPos || keys.includes('roomId') || keys.includes('roomName')) {
    return 'move';
  }
  return 'edit';
}

/** Format a concise human-readable action description (e.g. "Move Sofa", "Rotate Dining Table"). */
export function formatHistoryActionLabel(entry: StudioHistoryEntry): string {
  if (entry.kind === 'scenario') {
    return `Apply "${entry.scenarioName}"`;
  }
  const name = entry.itemName.trim() || 'Item';
  switch (entry.action) {
    case 'add':
      return `Add ${name}`;
    case 'duplicate':
      return `Duplicate ${name}`;
    case 'move':
      return `Move ${name}`;
    case 'rotate':
      return `Rotate ${name}`;
    case 'resize':
      return `Resize ${name}`;
    case 'delete':
      return `Delete ${name}`;
    case 'edit':
    default:
      return `Edit ${name}`;
  }
}

export function peekUndo(state: StudioHistoryState, homeId: number | null): StudioHistoryEntry | null {
  const stack = getHouseHistory(state, homeId);
  return stack.undo.length > 0 ? stack.undo[stack.undo.length - 1] : null;
}

export function peekRedo(state: StudioHistoryState, homeId: number | null): StudioHistoryEntry | null {
  const stack = getHouseHistory(state, homeId);
  return stack.redo.length > 0 ? stack.redo[stack.redo.length - 1] : null;
}

export function getUndoLabel(state: StudioHistoryState, homeId: number | null): string | null {
  const top = peekUndo(state, homeId);
  return top ? `Undo ${formatHistoryActionLabel(top)}` : null;
}

export function getRedoLabel(state: StudioHistoryState, homeId: number | null): string | null {
  const top = peekRedo(state, homeId);
  return top ? `Redo ${formatHistoryActionLabel(top)}` : null;
}

/** Push a new user action onto a house's undo stack and clear that house's redo stack. */
export function pushHistoryEntry(
  state: StudioHistoryState,
  homeId: number,
  entry: StudioHistoryEntry
): StudioHistoryState {
  const current = getHouseHistory(state, homeId);
  const nextUndo = [...current.undo.slice(-(state.maxDepth - 1)), entry];
  return {
    ...state,
    byHouse: {
      ...state.byHouse,
      [homeId]: {
        undo: nextUndo,
        redo: [],
      },
    },
  };
}

/** Pop the top undo entry for a house (without pushing to redo yet — caller commits API first). */
export function popUndoEntry(
  state: StudioHistoryState,
  homeId: number
): { entry: StudioHistoryEntry | null; next: StudioHistoryState } {
  const current = getHouseHistory(state, homeId);
  if (current.undo.length === 0) return { entry: null, next: state };
  const entry = current.undo[current.undo.length - 1];
  return {
    entry,
    next: {
      ...state,
      byHouse: {
        ...state.byHouse,
        [homeId]: {
          undo: current.undo.slice(0, -1),
          redo: current.redo,
        },
      },
    },
  };
}

/** Pop the top redo entry for a house (without pushing to undo yet — caller commits API first). */
export function popRedoEntry(
  state: StudioHistoryState,
  homeId: number
): { entry: StudioHistoryEntry | null; next: StudioHistoryState } {
  const current = getHouseHistory(state, homeId);
  if (current.redo.length === 0) return { entry: null, next: state };
  const entry = current.redo[current.redo.length - 1];
  return {
    entry,
    next: {
      ...state,
      byHouse: {
        ...state.byHouse,
        [homeId]: {
          undo: current.undo,
          redo: current.redo.slice(0, -1),
        },
      },
    },
  };
}

export function pushRedoEntry(
  state: StudioHistoryState,
  homeId: number,
  entry: StudioHistoryEntry
): StudioHistoryState {
  const current = getHouseHistory(state, homeId);
  return {
    ...state,
    byHouse: {
      ...state.byHouse,
      [homeId]: {
        undo: current.undo,
        redo: [...current.redo.slice(-(state.maxDepth - 1)), entry],
      },
    },
  };
}

export function pushUndoKeepingRedo(
  state: StudioHistoryState,
  homeId: number,
  entry: StudioHistoryEntry
): StudioHistoryState {
  const current = getHouseHistory(state, homeId);
  return {
    ...state,
    byHouse: {
      ...state.byHouse,
      [homeId]: {
        undo: [...current.undo.slice(-(state.maxDepth - 1)), entry],
        redo: current.redo,
      },
    },
  };
}

/**
 * Remap an item ID across a house's undo/redo stacks when an item is recreated by the server
 * with a new autoincrement ID during undo-delete or redo-create.
 */
export function remapItemIdInHistory(
  state: StudioHistoryState,
  homeId: number,
  oldId: number,
  newId: number
): StudioHistoryState {
  if (oldId === newId) return state;
  const current = state.byHouse[homeId];
  if (!current) return state;

  const remapEntry = (entry: StudioHistoryEntry): StudioHistoryEntry => {
    if (entry.kind === 'scenario') return entry;
    if (entry.itemId !== oldId) return entry;
    if (entry.kind === 'update') {
      return { ...entry, itemId: newId };
    }
    return {
      ...entry,
      itemId: newId,
      snapshot: { ...entry.snapshot, id: newId },
    };
  };

  return {
    ...state,
    byHouse: {
      ...state.byHouse,
      [homeId]: {
        undo: current.undo.map(remapEntry),
        redo: current.redo.map(remapEntry),
      },
    },
  };
}

export function clearHouseHistory(state: StudioHistoryState, homeId: number): StudioHistoryState {
  if (!state.byHouse[homeId]) return state;
  const nextByHouse = { ...state.byHouse };
  delete nextByHouse[homeId];
  return { ...state, byHouse: nextByHouse };
}
