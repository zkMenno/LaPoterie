import { useSyncExternalStore } from 'react';
import type { PlacedItem } from '../types';

/**
 * Extendable tables: catalog id -> length of the extension leaf (cm). The leaf adds to `widthCm` (the long side,
 * local X). The local −X end stays in place (e.g. the short side against a wall) and the table grows towards +X.
 */
export const TABLE_EXTENSION_CM: Readonly<Record<string, number>> = Object.freeze({
  'dining-table-extendable': 50,
});

export function extensionCmFor(item: Pick<PlacedItem, 'catalogItemId'>): number {
  return (item.catalogItemId && TABLE_EXTENSION_CM[item.catalogItemId]) || 0;
}

/**
 * Which tables are pulled out. View-only state on this device: anyone (guests too) can extend a table to look at
 * it; nothing is saved and the stored item keeps its folded size and position.
 */
const extended = new Set<number>();
const listeners = new Set<() => void>();
let snapshot: ReadonlySet<number> = new Set();

function emit() {
  snapshot = new Set(extended);
  for (const l of listeners) l();
}

export function setTableExtended(itemId: number, on: boolean): void {
  if (on === extended.has(itemId)) return;
  if (on) extended.add(itemId);
  else extended.delete(itemId);
  emit();
}

/** Non-hook read, for keyboard handlers. */
export function isTableExtended(itemId: number): boolean {
  return extended.has(itemId);
}

export function useExtendedTables(): ReadonlySet<number> {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => snapshot,
    () => snapshot
  );
}

/** The item as drawn when extended: longer, centre moved half a leaf along local +X. Same item otherwise. */
export function withExtension(item: PlacedItem, isExtended: boolean): PlacedItem {
  const leafCm = extensionCmFor(item);
  if (!isExtended || leafCm <= 0) return item;
  const shift = leafCm / 200; // half the leaf, in metres
  // three.js rotation.y: local +X -> world (cos r, 0, −sin r)
  return {
    ...item,
    widthCm: item.widthCm + leafCm,
    x: item.x + Math.cos(item.rotationY) * shift,
    z: item.z - Math.sin(item.rotationY) * shift,
  };
}
