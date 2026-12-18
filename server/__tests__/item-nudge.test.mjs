import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

// The client sources use extensionless imports, so bundle the pure helpers once for Node.
const root = fileURLToPath(new URL('../../', import.meta.url));
const entry = `
export { navInput } from './src/lib/navInput';
export { itemFrontBearing, screenNudgeToHouseLocal } from './src/lib/itemNudge';
export { describeImportSpot } from './src/lib/importBridge';
export { getImportPlacementPoint, outdoorRoom } from './src/components/DesignStudio/snapping';
`;
const out = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  packages: 'external',
  logLevel: 'silent',
});
const file = join(mkdtempSync(join(tmpdir(), 'nudge-')), 'bundle.mjs');
writeFileSync(file, out.outputFiles[0].text);
const { navInput, itemFrontBearing, screenNudgeToHouseLocal, describeImportSpot, getImportPlacementPoint, outdoorRoom } =
  await import(pathToFileURL(file).href);

const house0 = { placement: { x: 0, z: 0, rotationDeg: 0 } };
const room = (id, b) => ({ id, name: id, areaM2: 0, bounds: b });

test('screen-relative nudge: up = away from the camera, snapped to a house axis', () => {
  navInput.cameraAzimuthDeg = 0; // looking north (-Z)
  assert.deepEqual(screenNudgeToHouseLocal(house0, 'up', 0.05), [0, -0.05]);
  assert.deepEqual(screenNudgeToHouseLocal(house0, 'right', 0.05), [0.05, 0]);
  navInput.cameraAzimuthDeg = 90; // looking east (+X)
  assert.deepEqual(screenNudgeToHouseLocal(house0, 'up', 0.05), [0.05, 0]);
  assert.deepEqual(screenNudgeToHouseLocal(house0, 'right', 0.05).map((v) => Math.round(v * 100)), [0, 5]); // south
  // Rotated house: looking north at a house turned 90° moves along its own axis
  const [dx, dz] = screenNudgeToHouseLocal({ placement: { x: 0, z: 0, rotationDeg: 90 } }, 'up', 0.05);
  assert.equal(Math.abs(dx) + Math.abs(dz), 0.05);
  assert.ok(dx === 0 || dz === 0);
  navInput.cameraAzimuthDeg = 0;
});

test('front bearing: rotationY 0 faces +Z = south', () => {
  assert.equal(itemFrontBearing(house0, 0).name, 'south');
  assert.equal(itemFrontBearing(house0, Math.PI).name, 'north');
  assert.equal(itemFrontBearing(house0, Math.PI / 2).name, 'east');
});

test('outdoorRoom: within 8 m of the rooms only', () => {
  const h = { ...house0, rooms: [room('a', [0, 0, 4, 4])] };
  assert.equal(outdoorRoom(h, 10, 2)?.id, 'garden');
  assert.equal(outdoorRoom(h, 13, 2), null);
});

test('import spot outside: "Garden", or the room when 1.2 m ahead is inside', () => {
  const h = { id: 9, placement: { x: 0, z: 0, rotationDeg: 0, yOffsetAboveTerrain: 0 }, rooms: [room('salon', [0, 0, 4, 4])] };
  // 3 m north of the room, looking north (away): garden
  const away = getImportPlacementPoint(h, { walker: { x: 2, z: -3, yaw: 0 } });
  assert.equal(away?.room.id, 'garden');
  // 0.5 m outside, facing the room (yaw = PI looks +Z): lands in the room
  const facing = getImportPlacementPoint(h, { walker: { x: 2, z: -0.5, yaw: Math.PI } });
  assert.equal(facing?.room.id, 'salon');
});

test('bridge: outside any house is fine near your own; inside the other house is not', () => {
  const h = { id: 9, placement: { x: 0, z: 0, rotationDeg: 0, yOffsetAboveTerrain: 0 }, rooms: [room('salon', [0, 0, 4, 4])] };
  const base = { signedInHomeId: 9, houses: [h], cameraMode: 'walk' };
  assert.equal(describeImportSpot({ ...base, walker: { x: 2, z: -3, yaw: 0, houseId: null } }).roomName, 'Garden');
  assert.equal(describeImportSpot({ ...base, walker: { x: 2, z: -3, yaw: 0, houseId: 11 } }).roomName, null);
});
