import { useSyncExternalStore } from 'react';
import { keyboardLayout, navKeyHints, subscribeKeyboardLayout } from './navInput';

/** Key hints that follow the user's keyboard layout (ZQSD / A-E on AZERTY, WASD / Q-E otherwise). */
export function useNavKeyHints(): { move: string; updown: string } {
  const azerty = useSyncExternalStore(subscribeKeyboardLayout, () => keyboardLayout.azerty, () => keyboardLayout.azerty);
  void azerty; // re-render when the layout becomes known
  return navKeyHints();
}
