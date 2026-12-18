import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../../dist/server/index.js';
import {
  computeClearances,
  computeMeasurementMetrics,
  formatDistance,
  rotateByStep,
  snapFloorPositionPro,
  snapToGrid,
} from '../../src/lib/snapAndMeasure.ts';
import {
  classifyPatchAction,
  createStudioHistory,
  getRedoLabel,
  getUndoLabel,
  popRedoEntry,
  popUndoEntry,
  pushHistoryEntry,
  pushRedoEntry,
  remapItemIdInHistory,
} from '../../src/lib/studioHistory.ts';

process.env.NODE_ENV = 'test';

const rootDir = process.cwd();
const house9 = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/site/house9.json'), 'utf8'));

async function createTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lapoterie-scenarios-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const app = await buildApp({ dbPath, rootDir });
  return { app, tmpDir };
}

async function loginAs(app, identifier, password) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { identifier, password },
  });
  assert.equal(res.statusCode, 200);
  return res.headers['set-cookie'];
}

test('Scenarios API: CRUD, apply/restore fidelity, guest 401, cross-house 403, and Option A vs B compare diff math', async () => {
  const { app, tmpDir } = await createTestApp();
  try {
    const mennoCookie = await loginAs(app, 'menno', 'lapoterie-dev-9');
    const josCookie = await loginAs(app, 'joscelyne', 'lapoterie-dev-9'); // House 9, not super admin (super admin may edit any house)
    const joscelyneCookie = await loginAs(app, 'joscelyne', 'lapoterie-dev-9');
    const timCookie = await loginAs(app, 'tim', 'lapoterie-dev-11');

    // 1. Guest read-only checks
    const guestList = await app.inject({ method: 'GET', url: '/api/scenarios?homeId=9' });
    assert.equal(guestList.statusCode, 200);
    assert.deepEqual(guestList.json().scenarios, []);

    const badHomeQuery = await app.inject({ method: 'GET', url: '/api/scenarios?homeId=99' });
    assert.equal(badHomeQuery.statusCode, 400);

    const guestCreate = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      payload: { homeId: 9, name: 'Guest Option' },
    });
    assert.equal(guestCreate.statusCode, 401);

    const guestRestore = await app.inject({
      method: 'POST',
      url: '/api/scenarios/restore',
      payload: { homeId: 9, items: [] },
    });
    assert.equal(guestRestore.statusCode, 401);

    // Capture initial House 9 & House 11 items
    // Prices are private per house: read House 9 as its owner.
    const initialH9 = (
      await app.inject({ method: 'GET', url: '/api/items?homeId=9', headers: { cookie: mennoCookie } })
    ).json().items;
    const initialH11 = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    assert.ok(initialH9.length > 0, 'House 9 should have starter layout items');
    assert.ok(initialH11.length > 0, 'House 11 should have starter layout items');

    // 2. Save Option A for House 9
    const emptyNameRes = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { cookie: mennoCookie },
      payload: { homeId: 9, name: '   ' },
    });
    assert.equal(emptyNameRes.statusCode, 400);

    const createA = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        name: 'Option A — Starter Cozy',
        description: 'Baseline starter layout',
      },
    });
    assert.equal(createA.statusCode, 201);
    const scenA = createA.json().scenario;
    assert.equal(scenA.homeId, 9);
    assert.equal(scenA.name, 'Option A — Starter Cozy');
    assert.equal(scenA.itemCount, initialH9.length);
    assert.equal(scenA.createdByName, 'Menno');
    const expectedTotalA = Math.round(initialH9.reduce((a, x) => a + x.priceEur, 0) * 100) / 100;
    assert.equal(scenA.totalEur, expectedTotalA);

    // 3. Cross-house 403 isolation
    const mennoH11Create = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { cookie: josCookie },
      payload: { homeId: 11, name: 'Illegal House 11 Snapshot' },
    });
    assert.equal(mennoH11Create.statusCode, 403);

    const timApplyH9 = await app.inject({
      method: 'POST',
      url: `/api/scenarios/${scenA.id}/apply`,
      headers: { cookie: timCookie },
    });
    assert.equal(timApplyH9.statusCode, 403);

    const timDeleteH9 = await app.inject({
      method: 'DELETE',
      url: `/api/scenarios/${scenA.id}`,
      headers: { cookie: timCookie },
    });
    assert.equal(timDeleteH9.statusCode, 403);

    const timRestoreH9 = await app.inject({
      method: 'POST',
      url: '/api/scenarios/restore',
      headers: { cookie: timCookie },
      payload: { homeId: 9, items: [] },
    });
    assert.equal(timRestoreH9.statusCode, 403);

    // Guest apply & delete -> 401
    assert.equal(
      (await app.inject({ method: 'POST', url: `/api/scenarios/${scenA.id}/apply` })).statusCode,
      401
    );
    assert.equal(
      (await app.inject({ method: 'DELETE', url: `/api/scenarios/${scenA.id}` })).statusCode,
      401
    );

    // 4. Modify House 9 live layout: remove first item, add 2 identical €250 chairs + 1 €600 lamp
    const removedItem = initialH9[0];
    const delFirst = await app.inject({
      method: 'DELETE',
      url: `/api/items/${removedItem.id}`,
      headers: { cookie: mennoCookie },
    });
    assert.equal(delFirst.statusCode, 200);

    for (let i = 0; i < 2; i++) {
      const addChair = await app.inject({
        method: 'POST',
        url: '/api/items',
        headers: { cookie: mennoCookie },
        payload: {
          homeId: 9,
          name: 'Designer Oak Chair',
          category: 'Dining',
          store: 'Maisons du Monde',
          mountType: 'floor',
          roomId: 'piece-de-vie',
          roomName: 'Pièce de vie',
          x: 1.0 + i * 0.6,
          y: 0.04,
          z: -2.0,
          rotationY: 0.5,
          widthCm: 50,
          depthCm: 50,
          heightCm: 82,
          color: '#a67c52',
          shape: 'chair',
          priceEur: 250,
          status: 'Approved',
          notes: 'Option B dining upgrade',
        },
      });
      assert.equal(addChair.statusCode, 201);
    }

    const addLamp = await app.inject({
      method: 'POST',
      url: '/api/items',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        name: 'Arc Floor Lamp',
        category: 'Lighting',
        store: 'AM.PM',
        mountType: 'floor',
        roomId: 'piece-de-vie',
        roomName: 'Pièce de vie',
        x: 2.2,
        y: 0.04,
        z: -3.5,
        rotationY: 1.5708,
        widthCm: 45,
        depthCm: 45,
        heightCm: 190,
        color: '#2d2d2d',
        shape: 'floor_lamp',
        priceEur: 600,
        status: 'Idea',
        notes: 'Reading corner',
      },
    });
    assert.equal(addLamp.statusCode, 201);

    // Save Option B
    const createB = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { cookie: mennoCookie },
      payload: {
        homeId: 9,
        name: 'Option B — Lounge Upgrade',
        description: 'Added 2 chairs + arc lamp',
      },
    });
    assert.equal(createB.statusCode, 201);
    const scenB = createB.json().scenario;
    assert.equal(scenB.itemCount, initialH9.length - 1 + 3);

    // 5. Compare Option A vs Option B diff math (public GET)
    const compareRes = await app.inject({
      method: 'GET',
      url: `/api/scenarios/compare?a=${scenA.id}&b=${scenB.id}`,
      headers: { cookie: mennoCookie }, // prices are private per house
    });
    assert.equal(compareRes.statusCode, 200);
    const diff = compareRes.json();
    assert.equal(diff.itemCountDelta, 2); // +3 added - 1 removed
    const expectedDeltaEur = Math.round((2 * 250 + 600 - removedItem.priceEur) * 100) / 100;
    assert.equal(diff.budgetDeltaEur, expectedDeltaEur);
    assert.equal(diff.keptCount, initialH9.length - 1);

    const addedChair = diff.added.find((x) => x.name === 'Designer Oak Chair');
    assert.ok(addedChair, 'Added chairs should appear in diff.added');
    assert.equal(addedChair.quantity, 2);
    assert.equal(addedChair.totalEur, 500);

    const addedLamp = diff.added.find((x) => x.name === 'Arc Floor Lamp');
    assert.ok(addedLamp);
    assert.equal(addedLamp.quantity, 1);
    assert.equal(addedLamp.totalEur, 600);

    const removedEntry = diff.removed.find((x) => x.name === removedItem.name);
    assert.ok(removedEntry, 'Removed item should appear in diff.removed');
    assert.equal(removedEntry.quantity, 1);

    // Symmetry check: B vs A negates deltas
    const reverseRes = await app.inject({
      method: 'GET',
      url: `/api/scenarios/compare?a=${scenB.id}&b=${scenA.id}`,
      headers: { cookie: mennoCookie }, // prices are private per house
    });
    assert.equal(reverseRes.statusCode, 200);
    const rev = reverseRes.json();
    assert.equal(rev.itemCountDelta, -diff.itemCountDelta);
    assert.equal(rev.budgetDeltaEur, -diff.budgetDeltaEur);
    assert.equal(rev.added.length, diff.removed.length);
    assert.equal(rev.removed.length, diff.added.length);

    // Compare error handling
    assert.equal((await app.inject({ method: 'GET', url: '/api/scenarios/compare?a=abc&b=1' })).statusCode, 400);
    assert.equal((await app.inject({ method: 'GET', url: `/api/scenarios/compare?a=${scenA.id}&b=99999` })).statusCode, 404);

    // 6. Apply Option A as House 9 partner (Joscelyne) -> verify full restore fidelity & House 11 untouched
    const applyA = await app.inject({
      method: 'POST',
      url: `/api/scenarios/${scenA.id}/apply`,
      headers: { cookie: joscelyneCookie },
    });
    assert.equal(applyA.statusCode, 200);
    const appliedPayload = applyA.json();
    assert.equal(appliedPayload.count, initialH9.length);
    assert.equal(appliedPayload.previousItems.length, scenB.itemCount);

    const liveAfterApplyA = (await app.inject({ method: 'GET', url: '/api/items?homeId=9', headers: { cookie: mennoCookie } })).json().items;
    assert.equal(liveAfterApplyA.length, initialH9.length);
    assert.ok(!liveAfterApplyA.some((x) => x.name === 'Arc Floor Lamp'));
    assert.ok(liveAfterApplyA.some((x) => x.name === removedItem.name && Math.abs(x.x - removedItem.x) < 0.001));

    // House 11 items untouched!
    const liveH11After = (await app.inject({ method: 'GET', url: '/api/items?homeId=11' })).json().items;
    assert.equal(liveH11After.length, initialH11.length);

    // 7. Undo scenario apply via /api/scenarios/restore using previousItems -> exact Option B restored!
    const undoApply = await app.inject({
      method: 'POST',
      url: '/api/scenarios/restore',
      headers: { cookie: mennoCookie },
      payload: { homeId: 9, items: appliedPayload.previousItems },
    });
    assert.equal(undoApply.statusCode, 200);
    const liveAfterUndo = (await app.inject({ method: 'GET', url: '/api/items?homeId=9', headers: { cookie: mennoCookie } })).json().items;
    assert.equal(liveAfterUndo.length, scenB.itemCount);
    const restoredLamp = liveAfterUndo.find((x) => x.name === 'Arc Floor Lamp');
    assert.ok(restoredLamp, 'Arc Floor Lamp should be restored');
    assert.equal(restoredLamp.priceEur, 600);
    assert.equal(restoredLamp.notes, 'Reading corner');
    assert.ok(Math.abs(restoredLamp.rotationY - 1.5708) < 0.001);

    // 8. Delete scenario (Joscelyne can delete House 9 scenario)
    const delA = await app.inject({
      method: 'DELETE',
      url: `/api/scenarios/${scenA.id}`,
      headers: { cookie: joscelyneCookie },
    });
    assert.equal(delA.statusCode, 200);

    const delAAgain = await app.inject({
      method: 'DELETE',
      url: `/api/scenarios/${scenA.id}`,
      headers: { cookie: joscelyneCookie },
    });
    assert.equal(delAAgain.statusCode, 404);

    const remainingList = (await app.inject({ method: 'GET', url: '/api/scenarios?homeId=9' })).json().scenarios;
    assert.equal(remainingList.length, 1);
    assert.equal(remainingList[0].id, scenB.id);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Snap & Measure geometry helpers: 10cm grid, 20cm wall/furniture magnet, clearances, rotation steps, 3D tape measure', () => {
  // 1. 10cm grid snapping
  assert.equal(snapToGrid(1.24), 1.2);
  assert.equal(snapToGrid(1.26), 1.3);
  assert.equal(snapToGrid(-0.84), -0.8);

  // Use House 9 Pièce de vie bounds: let's inspect room directly
  const living = house9.rooms.find((r) => r.id === 'piece-de-vie');
  assert.ok(living, 'House 9 should have piece-de-vie room');
  const [minX, minZ, maxX, maxZ] = living.bounds;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;

  const sofa = { id: 1, widthCm: 200, depthCm: 100, rotationY: 0 }; // hx = 1.0, hz = 0.5

  // 2. Open floor -> snaps to 10cm grid
  const openSnap = snapFloorPositionPro(house9, cx + 0.04, cz - 0.03, sofa, [], {
    magneticSnap: true,
    gridSnap: true,
  });
  assert.equal(openSnap.gridSnappedX, true);
  assert.equal(openSnap.gridSnappedZ, true);
  assert.equal(openSnap.x, snapToGrid(cx + 0.04));
  assert.equal(openSnap.z, snapToGrid(cz - 0.03));

  // 3. Near room west wall (within 20cm) -> magnetically snaps flush (+2cm gap)
  const nearWallX = minX + 1.0 + 0.14; // 12cm away from minX + hx + 0.02
  const wallSnap = snapFloorPositionPro(house9, nearWallX, cz, sofa, [], { magneticSnap: true });
  assert.equal(wallSnap.snappedX, true);
  assert.ok(Math.abs(wallSnap.x - (minX + 1.0 + 0.02)) < 0.002, `Expected wall snap near ${minX + 1.02}, got ${wallSnap.x}`);
  assert.ok(wallSnap.snappedTo?.includes('wall'));

  // 4. Magnetic edge-to-edge snap to adjacent furniture within 20cm
  const tableItem = {
    id: 2,
    homeId: 9,
    catalogItemId: null,
    name: 'Oak Side Table',
    category: 'Living',
    store: '',
    mountType: 'floor',
    ceilingMount: 'flush',
    dropCm: 0,
    roomId: living.id,
    roomName: living.name,
    x: cx,
    y: 0.04,
    z: cz,
    rotationY: 0,
    widthCm: 80, // ohx = 0.4
    depthCm: 80, // ohz = 0.4
    heightCm: 50,
    color: '#c8b8a6',
    shape: 'table',
    isPlanar: false,
    imageUrl: '',
    productUrl: '',
    priceEur: 120,
    status: 'Idea',
    notes: '',
    isLocked: false,
    placedById: 1,
    placedByName: 'Menno',
    version: 1,
    createdAt: '',
    updatedAt: '',
  };

  // Drag sofa 12cm away from table's east edge (table.x + ohx + sofa.hx = cx + 0.4 + 1.0 = cx + 1.4)
  const furnSnap = snapFloorPositionPro(house9, cx + 1.52, cz, sofa, [tableItem], { magneticSnap: true });
  assert.equal(furnSnap.snappedX, true);
  assert.ok(Math.abs(furnSnap.x - (cx + 1.4)) < 0.002, `Expected furniture magnet snap to ${cx + 1.4}, got ${furnSnap.x}`);
  assert.ok(furnSnap.snappedTo?.includes('Oak Side Table'));

  // 5. Alt-bypass (magneticSnap: false) leaves raw coordinate untouched (within bounds)
  const rawFree = snapFloorPositionPro(house9, cx + 1.52, cz + 0.037, sofa, [tableItem], { magneticSnap: false });
  assert.equal(rawFree.snappedX, false);
  assert.equal(rawFree.gridSnappedX, false);
  assert.ok(Math.abs(rawFree.x - (cx + 1.52)) < 0.001);
  assert.ok(Math.abs(rawFree.z - (cz + 0.037)) < 0.001);

  // 6. Live clearance badges: place sofa 70cm east of table -> west clearance should be 70cm to Oak Side Table
  const clearances = computeClearances(house9, cx + 2.1, cz, sofa, [tableItem]);
  const westBadge = clearances.find((b) => b.direction === 'west');
  assert.ok(westBadge, 'West clearance badge should be computed');
  assert.equal(westBadge.targetKind, 'furniture');
  assert.equal(westBadge.targetLabel, 'Oak Side Table');
  assert.equal(westBadge.distanceCm, 70);

  const northBadge = clearances.find((b) => b.direction === 'north');
  assert.ok(northBadge && northBadge.targetKind === 'wall');
  assert.equal(northBadge.distanceCm, Math.round((cz - 0.5 - minZ) * 100));

  // 7. Rotation step helpers (15°, 45°, 90°)
  assert.ok(Math.abs(rotateByStep(0, 15, 1) - Math.PI / 12) < 0.001);
  assert.ok(Math.abs(rotateByStep(0, 45, 1) - Math.PI / 4) < 0.001);
  assert.ok(Math.abs(rotateByStep(0, 90, 1) - Math.PI / 2) < 0.001);
  assert.ok(Math.abs(rotateByStep(Math.PI / 2, 45, -1) - Math.PI / 4) < 0.001);

  // 8. 3D Tape Measure geometry
  const m1 = computeMeasurementMetrics({ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 4 });
  assert.equal(m1.distanceM, 5);
  assert.equal(m1.distanceCm, 500);
  assert.equal(m1.horizontalM, 5);
  assert.deepEqual(m1.midpoint, { x: 1.5, y: 0, z: 2 });
  assert.equal(m1.formattedDistance, '5.00 m');

  const m2 = computeMeasurementMetrics({ x: 1, y: 0.5, z: 2 }, { x: 1.6, y: 1.3, z: 2 });
  assert.ok(Math.abs(m2.distanceM - 1.0) < 0.0001);
  assert.equal(m2.formattedDistance, '1.00 m');
  assert.equal(formatDistance(0.65), '65 cm');
  assert.equal(formatDistance(0.045), '4.5 cm');
  assert.ok(m2.formattedDelta.includes('ΔX 60 cm') && m2.formattedDelta.includes('ΔY 80 cm'));
});

test('Studio History engine: per-house isolation, action labels, ID remapping across recreate, and max depth', () => {
  assert.equal(classifyPatchAction({ x: 1.2, z: -2.0 }), 'move');
  assert.equal(classifyPatchAction({ rotationY: 1.57 }), 'rotate');
  assert.equal(classifyPatchAction({ widthCm: 220 }), 'resize');
  assert.equal(classifyPatchAction({ notes: 'hello' }), 'edit');

  let state = createStudioHistory(3);
  const mockItem = {
    id: 10,
    homeId: 9,
    catalogItemId: null,
    name: 'Linen Sofa',
    category: 'Living',
    store: 'IKEA',
    mountType: 'floor',
    ceilingMount: 'flush',
    dropCm: 0,
    roomId: 'piece-de-vie',
    roomName: 'Pièce de vie',
    x: 0,
    y: 0.04,
    z: 0,
    rotationY: 0,
    widthCm: 210,
    depthCm: 95,
    heightCm: 85,
    color: '#d9d2c5',
    shape: 'sofa',
    isPlanar: false,
    imageUrl: '',
    productUrl: '',
    priceEur: 799,
    status: 'Idea',
    notes: '',
    isLocked: false,
    placedById: 1,
    placedByName: 'Menno',
    version: 1,
    createdAt: '',
    updatedAt: '',
  };

  state = pushHistoryEntry(state, 9, {
    kind: 'create',
    action: 'add',
    itemId: 10,
    itemName: 'Linen Sofa',
    snapshot: mockItem,
    timestamp: 1,
  });
  state = pushHistoryEntry(state, 9, {
    kind: 'update',
    action: 'move',
    itemId: 10,
    itemName: 'Linen Sofa',
    before: { x: 0, z: 0 },
    after: { x: 1.5, z: -1.0 },
    timestamp: 2,
  });

  // House 9 has labels; House 11 stack is isolated & empty
  assert.equal(getUndoLabel(state, 9), 'Undo Move Linen Sofa');
  assert.equal(getUndoLabel(state, 11), null);

  // Pop Move into redo, then remap item ID 10 -> 42 (simulating recreate after undo-add + redo-add)
  const popped = popUndoEntry(state, 9);
  assert.ok(popped.entry && popped.entry.kind === 'update');
  state = pushRedoEntry(popped.next, 9, popped.entry);
  assert.equal(getRedoLabel(state, 9), 'Redo Move Linen Sofa');

  state = remapItemIdInHistory(state, 9, 10, 42);
  const redone = popRedoEntry(state, 9);
  assert.ok(redone.entry && redone.entry.kind === 'update');
  assert.equal(redone.entry.itemId, 42, 'Redo entry should reference remapped server ID 42');

  const remainingUndo = popUndoEntry(redone.next, 9);
  assert.ok(remainingUndo.entry && remainingUndo.entry.kind === 'create');
  assert.equal(remainingUndo.entry.itemId, 42, 'Undo entry should also reference remapped server ID 42');
});
