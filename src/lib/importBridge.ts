import type { HouseMeta } from '../types';
import { getImportPlacementPoint } from '../components/DesignStudio/snapping';

/**
 * Shop button hand-off between the bridge popup (public/import-bridge.html) and open app tabs.
 * Same origin, so a BroadcastChannel reaches every La Poterie tab in this browser.
 *   popup → tabs: { type: 'where', id }        "is anyone open, and where is the user?"
 *   tab → popup:  { type: 'here', id, ...ImportSpot }
 *   popup → tabs: { type: 'sent' }              "an import is waiting on the server: claim it now"
 */
export const IMPORT_CHANNEL = 'lapoterie-import';

export type ImportSpot = {
  signedIn: boolean;
  homeId: number | null;
  /** 'walk' | 'orbit' | other camera modes: only Walk counts as standing in a room. */
  cameraMode: string;
  /** Room the walker stands in, inside the user's own house. Null = not in one of their rooms. */
  roomName: string | null;
};

export function describeImportSpot(args: {
  signedInHomeId: number | null;
  houses: HouseMeta[] | undefined;
  cameraMode: string;
  walker: { x: number; z: number; yaw: number; houseId: number | null };
}): ImportSpot {
  const { signedInHomeId, houses, cameraMode, walker } = args;
  const base: ImportSpot = { signedIn: signedInHomeId != null, homeId: signedInHomeId, cameraMode, roomName: null };
  // Inside the other family's house: no. Outside any house (houseId null): allowed near their own house (garden, decks).
  if (signedInHomeId == null || cameraMode !== 'walk' || (walker.houseId !== null && walker.houseId !== signedInHomeId)) return base;
  const house = houses?.find((h) => h.id === signedInHomeId);
  if (!house) return base;
  const spot = getImportPlacementPoint(house, { walker, orbitTarget: null, fallbackRoomId: null });
  return { ...base, roomName: spot?.room.name ?? null };
}
