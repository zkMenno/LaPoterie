/**
 * Set synchronously the moment a furniture drag starts, cleared on release.
 * Camera rigs read it so the view stays still while an item moves. React state
 * (isDraggingItem) arrives a few frames late, after the camera already turned.
 */
export const itemDragLock = { active: false };
