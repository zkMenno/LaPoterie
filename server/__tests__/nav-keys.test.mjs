import test from 'node:test';
import assert from 'node:assert/strict';
import { navCodeForEvent, keyboardLayout, navKeyHints } from '../../src/lib/navInput.ts';

test('WASD on QWERTY keeps physical codes; Z falls back to forward', () => {
  keyboardLayout.azerty = null;
  assert.equal(navCodeForEvent({ code: 'KeyW', key: 'w' }), 'KeyW');
  assert.equal(navCodeForEvent({ code: 'KeyQ', key: 'q' }), 'KeyQ'); // down on QWERTY
  assert.equal(navCodeForEvent({ code: 'KeyZ', key: 'z' }), 'KeyW');
  assert.equal(navCodeForEvent({ code: 'ArrowUp', key: 'ArrowUp' }), 'ArrowUp');
  assert.equal(keyboardLayout.azerty, null);
});

test('ZQSD on AZERTY (physical codes): Z/Q/S/D move, A/E up-down, layout learned for the hints', () => {
  keyboardLayout.azerty = null;
  assert.equal(navCodeForEvent({ code: 'KeyW', key: 'z' }), 'KeyW'); // Z = forward
  assert.equal(keyboardLayout.azerty, true);
  assert.equal(navCodeForEvent({ code: 'KeyA', key: 'q' }), 'KeyA'); // Q = left
  assert.equal(navCodeForEvent({ code: 'KeyS', key: 's' }), 'KeyS');
  assert.equal(navCodeForEvent({ code: 'KeyD', key: 'D' }), 'KeyD'); // with Shift
  assert.equal(navCodeForEvent({ code: 'KeyQ', key: 'a' }), 'KeyQ'); // A = down
  assert.deepEqual(navKeyHints(), { move: 'ZQSD', updown: 'A-E' });
});

test('ZQSD on AZERTY when the browser reports codes by label', () => {
  keyboardLayout.azerty = true; // known from navigator.keyboard.getLayoutMap()
  assert.equal(navCodeForEvent({ code: 'KeyZ', key: 'z' }), 'KeyW');
  assert.equal(navCodeForEvent({ code: 'KeyQ', key: 'q' }), 'KeyA'); // left, not down
  assert.equal(navCodeForEvent({ code: 'KeyA', key: 'a' }), 'KeyQ'); // down
  assert.equal(navCodeForEvent({ code: 'KeyE', key: 'e' }), 'KeyE');
  keyboardLayout.azerty = null;
});
