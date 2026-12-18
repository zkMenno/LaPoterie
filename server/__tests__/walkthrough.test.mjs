import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildHouseCollisionMap,
  doorwaysNear,
  getHouseFrontDoorPoints,
  noteManualDoorToggle,
  stepAutoDoors,
  houseLocalXZToWorld,
  locateWalkerRoom,
  resolveWorldWalkCollision,
  doorDestinationLabel,
  findNearestDoorway,
} from '../../src/lib/wallCollision.ts';
import { clearNavKeys, getNavAxes, navInput } from '../../src/lib/navInput.ts';
import { computeBioclimaticSummary } from '../../src/lib/bioclimatic.ts';
import { needsPrivateData } from './_private-data.mjs';

const rootDir = process.cwd();
const house9 = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/site/house9.json'), 'utf8'));
const house11 = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/site/house11.json'), 'utf8'));
const houses = [house9, house11];

test('Wall collision blocks solid walls, allows doorway passage, and respects Ghost mode', () => {
  const maps = new Map([
    [9, buildHouseCollisionMap(house9)],
    [11, buildHouseCollisionMap(house11)],
  ]);

  assert.ok(maps.get(9).rects.length >= 10, 'House 9 should have exterior and interior wall rects');
  assert.ok(maps.get(9).doorways.length >= 8, 'House 9 should have exterior and interior doorways');
  assert.ok(maps.get(11).doorways.length >= 9, 'House 11 should have exterior and interior doorways');

  // 1) Solid exterior west wall (away from entry door at z=-1.4): x = -4.735, z = 2.0 (window sill 1.05m -> blocked!)
  const [solidWx, solidWz] = houseLocalXZToWorld(house9, -4.735, 2.0);
  const blocked = resolveWorldWalkCollision(solidWx, solidWz, houses, maps, { ghostMode: false });
  assert.equal(blocked.collided, true, 'Solid exterior wall / window should collide');

  // 2) Exterior slider doorway on east wall of House 9 (x = 4.735, z = -3.8, width 4.2m -> passable!)
  const [sliderWx, sliderWz] = houseLocalXZToWorld(house9, 4.735, -3.8);
  const sliderRes = resolveWorldWalkCollision(sliderWx, sliderWz, houses, maps, { ghostMode: false });
  assert.equal(sliderRes.collided, false, '4.2m living-room slider doorway should allow passage');

  // 3) Interior pocket doorway (Galandage) between Pièce de vie and Dégagement (x = -0.8, z = -0.5, width 0.96m -> passable!)
  const [intDoorWx, intDoorWz] = houseLocalXZToWorld(house9, -0.8, -0.5);
  const intDoorRes = resolveWorldWalkCollision(intDoorWx, intDoorWz, houses, maps, { ghostMode: false });
  assert.equal(intDoorRes.collided, false, 'Interior doorway into corridor should allow passage');

  // 4) Solid part of interior partition wall (x = 2.5, z = -0.5 -> blocked!)
  const [intWallWx, intWallWz] = houseLocalXZToWorld(house9, 2.5, -0.5);
  const intWallRes = resolveWorldWalkCollision(intWallWx, intWallWz, houses, maps, { ghostMode: false });
  assert.equal(intWallRes.collided, true, 'Solid interior partition should block passage');

  // 5) Ghost mode bypasses solid walls completely
  const ghostRes = resolveWorldWalkCollision(solidWx, solidWz, houses, maps, { ghostMode: true });
  assert.equal(ghostRes.collided, false, 'Ghost mode should disable wall collision');
  assert.equal(ghostRes.x, solidWx);
  assert.equal(ghostRes.z, solidWz);

  // 6) Room locator identifies Pièce de vie in House 9 and Salon in House 11
  const [h9LivingX, h9LivingZ] = houseLocalXZToWorld(house9, 1.2, -3.5);
  const loc9 = locateWalkerRoom(h9LivingX, h9LivingZ, houses);
  assert.equal(loc9?.houseId, 9);
  assert.equal(loc9?.roomName, 'Pièce de vie');

  const [h11SalonX, h11SalonZ] = houseLocalXZToWorld(house11, 1.0, 2.0);
  const loc11 = locateWalkerRoom(h11SalonX, h11SalonZ, houses);
  assert.equal(loc11?.houseId, 11);
  assert.equal(loc11?.roomName, 'Salon');

  // 7) House 11 Plan RDC A3_12 doorway precision: zero floating doors, ensuite Sde 2/3, Dressing & stepped Local Tech door
  const h11Doors = maps.get(11).doorways;
  const hasDoorNear = (x, z, kind, doorType) =>
    h11Doors.some(
      (d) =>
        d.isSwinging &&
        d.kind === kind &&
        (!doorType || d.doorType === doorType) &&
        Math.abs(d.x - x) < 0.02 &&
        Math.abs(d.z - z) < 0.02
    );
  assert.ok(hasDoorNear(6.15, -6.32, 'exterior'), 'Local Technique service door must sit on stepped northTechZ (-6.32), not inside Buanderie');
  assert.ok(hasDoorNear(-6.95, -1.8, 'interior', 'hinged'), 'Master walk-in closet (Dressing) door must connect from SDE 1');
  assert.ok(hasDoorNear(-0.66, -4.1, 'interior', 'sliding'), 'Sde 2 ensuite pocket door must open from Chambre 2');
  assert.ok(hasDoorNear(2.36, -3.09, 'interior', 'sliding'), 'Sde 3 ensuite pocket door must open from Chambre 3');
  assert.ok(hasDoorNear(-5.755, 4.1, 'interior', 'hinged'), 'WC door must sit cleanly at (-5.755, 4.1)');
  assert.ok(hasDoorNear(-3.7, 4.1, 'interior', 'sliding'), 'Bureau pocket door must sit cleanly at (-3.7, 4.1)');
  assert.ok(!hasDoorNear(0.1, -0.9, 'interior'), 'Sde 2 must NOT have a door onto Salon');
  assert.ok(!hasDoorNear(1.6, -0.9, 'interior'), 'Sde 3 must NOT have a door onto Salon');
  assert.ok(!hasDoorNear(-5.7, -0.9, 'interior'), 'Dressing must NOT have a door onto Coin télé');

  // 8) House 11 CONTRAT.pdf § 9.1 white joinery; kitchen window 2.60x1.05, sill 1.10. CONTRAT.pdf § 9.1.2 says a
  //    2-leaf slider, but Menno (16/12) says it is one big fixed pane: the owner's word wins, flagged in DECISIONS.md.
  assert.equal(house11.materials.joinery, '#f2f0eb', 'House 11 exterior menuiseries must be white per CONTRAT.pdf § 9.1');
  const h11KitchenWin = house11.openings.find((o) => o.wall === 'east' && o.offset === 1.85);
  assert.ok(h11KitchenWin, 'House 11 must have east 2.60m kitchen window');
  assert.equal(h11KitchenWin.kind, 'window', 'Kitchen east 2.60x1.05 window is one big pane (Menno 16/12)');
  assert.equal(h11KitchenWin.panes, 1);
  assert.equal(h11KitchenWin.width, 2.6);
  assert.equal(h11KitchenWin.sill, 1.1);
  assert.equal(h11KitchenWin.height, 1.05);
  const [kwx, kwz] = houseLocalXZToWorld(house11, 10.17, 1.85);
  assert.equal(
    resolveWorldWalkCollision(kwx, kwz, houses, maps, { ghostMode: false }).collided,
    true,
    'Kitchen 2.60m sliding window (sill 1.10m) must remain solid for walking collision'
  );

  // 9) House 11 ZILTEN front-tierce entrance (0.40m sidelight + 1.00m hinged door + 0.40m sidelight)
  const h11Front = h11Doors.find((d) => d.kind === 'exterior' && d.doorType === 'front-tierce');
  assert.ok(h11Front, 'House 11 must expose an interactive front-tierce exterior door');
  assert.ok(Math.abs(h11Front.x - -10.17) < 0.02, `Front tierce x (${h11Front.x}) should sit on west wall centerline (-10.17)`);
  assert.ok(Math.abs(h11Front.z - 5.0) < 0.02, `Front tierce z (${h11Front.z}) should sit at z = 5.00`);
  assert.ok(Math.abs(h11Front.width - 1.0) < 0.02, `Front tierce hinged leaf bay (${h11Front.width}) should be 1.00 m`);
  assert.equal(h11Front.isSwinging, true);
  assert.equal(h11Front.hingeEnd, -1, 'Front tierce must hinge on north (-Z) jamb');
  assert.equal(h11Front.swingSide, 1, 'Front tierce must swing inward (+X) into Hall');

  // Fixed glazed sidelights (z = 4.30 and z = 5.70) must collide; center 1.00 m doorway (z = 5.00) must pass when open & block when closed
  for (const sideZ of [4.3, 5.7]) {
    const [sx, sz] = houseLocalXZToWorld(house11, -10.17, sideZ);
    const sideRes = resolveWorldWalkCollision(sx, sz, houses, maps, { ghostMode: false });
    assert.equal(sideRes.collided, true, `Fixed sidelight at z=${sideZ} must block walking`);
  }
  const [midX, midZ] = houseLocalXZToWorld(house11, -10.17, 5.0);
  assert.equal(
    resolveWorldWalkCollision(midX, midZ, houses, maps, { ghostMode: false }).collided,
    false,
    'Center 1.00m front-tierce doorway should allow passage when open'
  );
  assert.equal(
    resolveWorldWalkCollision(midX, midZ, houses, maps, { ghostMode: false, closedDoorIds: new Set([h11Front.id]) }).collided,
    true,
    'Center 1.00m front-tierce doorway should block passage when closed'
  );
});

test('Front-door walkthrough start points sit 10 m outside each front door with no wall collision', () => {
  const maps = new Map([
    [9, buildHouseCollisionMap(house9)],
    [11, buildHouseCollisionMap(house11)],
  ]);

  for (const house of [house9, house11]) {
    const pts = getHouseFrontDoorPoints(house);
    assert.ok(
      Math.abs(pts.distanceM - 10) < 0.1,
      `House ${house.id} front-door distance (${pts.distanceM.toFixed(2)}m) should be ~10m`
    );
    const col = resolveWorldWalkCollision(pts.camWorld[0], pts.camWorld[1], houses, maps, { ghostMode: false });
    assert.equal(col.collided, false, `House ${house.id} front-door spot should not collide with any wall`);
    const loc = locateWalkerRoom(pts.camWorld[0], pts.camWorld[1], houses);
    assert.equal(loc, null, `House ${house.id} front-door spot should be outside in front of the house`);
  }

  const h11Entry = house11.openings.find((o) => o.wall === 'west' && o.kind === 'entry');
  assert.ok(h11Entry, 'House 11 must have a west entry opening');
  assert.equal(getHouseFrontDoorPoints(house11).doorLocal[1], h11Entry.offset);
});

test('Left and Right Shift keys enable running in navInput and clear cleanly', () => {
  clearNavKeys();
  assert.equal(getNavAxes().fast, false);

  navInput.keys['ShiftLeft'] = true;
  assert.equal(getNavAxes().fast, true, 'Left Shift should enable running');
  navInput.keys['ShiftLeft'] = false;
  assert.equal(getNavAxes().fast, false);

  navInput.keys['ShiftRight'] = true;
  assert.equal(getNavAxes().fast, true, 'Right Shift should enable running');
  navInput.keys['ShiftRight'] = false;
  assert.equal(getNavAxes().fast, false);

  navInput.shiftHeld = true;
  assert.equal(getNavAxes().fast, true, 'shiftHeld fallback should enable running');
  clearNavKeys();
  assert.equal(getNavAxes().fast, false, 'clearNavKeys should reset Shift state');
});

test('Bioclimatic sun-hours computes realistic Summer vs Winter solstice metrics for site', () => {
  const lat = 46.0;
  const lon = 2.0;

  const summer = computeBioclimaticSummary(172, lat, lon, house9);
  const winter = computeBioclimaticSummary(355, lat, lon, house9);

  assert.ok(summer.daylightHours > 15, `Summer daylight (${summer.daylightHours}h) should exceed 15h`);
  assert.ok(winter.daylightHours < 9.5, `Winter daylight (${winter.daylightHours}h) should be under 9.5h`);
  assert.ok(summer.maxAltitudeDeg >= 65, `Summer peak altitude (${summer.maxAltitudeDeg}°) should be >= 65°`);
  assert.ok(winter.maxAltitudeDeg <= 24, `Winter peak altitude (${winter.maxAltitudeDeg}°) should be <= 24°`);
  assert.equal(summer.facades.length, 3, 'Should report 3 key facades for House 9');
  assert.ok(
    summer.facades.some((f) => f.directHours + f.shadedHours > 2),
    'At least one House 9 facade should receive >2h sun in summer'
  );
  assert.ok(
    summer.facades.some((f) => f.shadedHours > 0),
    'Covered terrace facade should record summer overhang shading hours'
  );
});

test('House 11 east wing matches Plan RDC A3_12: compact Buanderie, no Chambre 3 door, Pantry in Cuisine', () => {
  const map = buildHouseCollisionMap(house11);
  const maps = new Map([
    [9, buildHouseCollisionMap(house9)],
    [11, map],
  ]);
  const doors = map.doorways;
  const near = (x, z) => doors.find((d) => Math.abs(d.x - x) < 0.02 && Math.abs(d.z - z) < 0.02);

  // Old pre-#58 model had a Buanderie↔Chambre 3 door on x≈5.5; the plan has none.
  assert.ok(
    !doors.some((d) => Math.abs(d.x - 5.55) < 0.1 && d.z < -0.5),
    'There must be no door on the Chambre 3 / Buanderie wall (x≈5.55, z<-0.5)'
  );
  const [wx, wz] = houseLocalXZToWorld(house11, 5.55, -3.45);
  assert.equal(
    resolveWorldWalkCollision(wx, wz, houses, maps, { ghostMode: false }).collided,
    true,
    'Buanderie west wall must be solid'
  );

  assert.ok(near(6.05, -2.3), 'Buanderie door must sit at (6.05, -2.30) onto the passage');
  assert.ok(near(6.05, -4.6), 'Local Technique door must sit at (6.05, -4.60)');

  const buanderie = house11.rooms.find((r) => r.id === 'buanderie');
  const [x0, z0, x1, z1] = buanderie.bounds;
  assert.ok(Math.abs(x1 - x0 - 4.4) < 0.005, `Buanderie width ${x1 - x0} should be 4.40 m`);
  assert.ok(Math.abs(z1 - z0 - 2.2) < 0.005, `Buanderie depth ${z1 - z0} should be 2.20 m`);

  const [px, pz] = houseLocalXZToWorld(house11, 8.4, -1.35);
  assert.equal(locateWalkerRoom(px, pz, houses)?.roomName, 'Cuisine', 'Pantry counts as Cuisine (Surfaces plan 27.37 m²)');
});

test('House 11 siting matches PCMI2 Plan de masse: driveway meets the public road, island at plan position', needsPrivateData, () => {
  const ctx = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/site/site_context.json'), 'utf8'));
  const drive = ctx.driveways.find((d) => d.id === 'driveway-h11');
  const segDist = ([px, pz], [ax, az], [bx, bz]) => {
    const vx = bx - ax, vz = bz - az;
    const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz || 1)));
    return Math.hypot(px - ax - t * vx, pz - az - t * vz);
  };
  const nearestRoad = Math.min(
    ...ctx.roads
      .filter((r) => !r.id.startsWith('r-h'))
      .flatMap((r) => r.points.slice(1).flatMap((b, i) => drive.area.slice(0, 3).map((p) => segDist(p, r.points[i], b))))
  );
  assert.ok(nearestRoad < 2.5, `Driveway must start at the public road edge (got ${nearestRoad.toFixed(2)} m from a road centreline)`);

  // Island traced from the PCMI2 vector fill (16/12): centre (-20.85, 0.79) house-local, 5.8 m across.
  const [ix, iz] = houseLocalXZToWorld(house11, -20.85, 0.79);
  assert.ok(Math.hypot(ix - drive.turnaround.x, iz - drive.turnaround.z) < 0.05, 'Turnaround island must sit where PCMI2 draws it');
  assert.ok(Math.abs(drive.turnaround.innerRadiusM - 2.9) < 0.01, 'Island is 5.8 m across on PCMI2');
  // The gravel fan reaches the west facade.
  assert.ok(drive.area.length >= 10, 'drive is the PCMI2 fan outline');
});

test('Doors auto-open when the walker heads into them, close behind, and respect manual choices', () => {
  const maps = new Map([
    [9, buildHouseCollisionMap(house9)],
    [11, buildHouseCollisionMap(house11)],
  ]);
  // House 9 Chambre 1 door: corridor-west wall (x = -1.417), opening centred at z = 2.513
  const door = maps.get(9).doorways.find((d) => d.isSwinging && Math.abs(d.x + 1.417) < 0.05 && Math.abs(d.z - 2.513) < 0.05);
  assert.ok(door, 'Chambre 1 door must be an interactive doorway');
  const at = (lx, lz) => houseLocalXZToWorld(house9, lx, lz);
  const local = (dx, dz) => {
    const [ax, az] = at(0, 0);
    const [bx, bz] = at(dx, dz);
    return [bx - ax, bz - az];
  };

  // Walking west from the corridor towards the door: in the open zone
  const [wx, wz] = at(-0.7, 2.513);
  assert.ok(doorwaysNear(wx, wz, houses, maps, 1.1, 0.2, local(-1, 0)).has(door.id));
  // Walking along the corridor past the door: not opened
  const [cx, cz] = at(-0.85, 2.4);
  assert.ok(!doorwaysNear(cx, cz, houses, maps, 1.1, 0.2, local(0, 1)).has(door.id));
  // Walking away from the door: not opened
  assert.ok(!doorwaysNear(wx, wz, houses, maps, 1.1, 0.2, local(1, 0)).has(door.id));
  // Standing in the doorway itself always counts
  const [dx, dz] = at(-1.417, 2.513);
  assert.ok(doorwaysNear(dx, dz, houses, maps, 1.1, 0.2, local(0, 1)).has(door.id));

  const state = { auto: new Set(), suppressed: new Set() };
  const open = new Set();
  const near = new Set([door.id]);
  const none = new Set();
  let r = stepAutoDoors(state, near, near, open, true);
  assert.deepEqual(r.open, [door.id]);
  open.add(door.id);
  r = stepAutoDoors(state, near, near, open, true);
  assert.deepEqual(r, { open: [], close: [] }, 'no repeated open');
  r = stepAutoDoors(state, none, none, open, true);
  assert.deepEqual(r.close, [door.id], 'auto-opened door closes behind the walker');
  open.delete(door.id);

  // Manual close while standing in the zone: stays closed until the walker leaves
  r = stepAutoDoors(state, near, near, open, true);
  open.add(door.id);
  noteManualDoorToggle(state, door.id, true);
  open.delete(door.id);
  assert.deepEqual(stepAutoDoors(state, near, near, open, true).open, [], 'manual close is respected');
  stepAutoDoors(state, none, none, open, true);
  assert.deepEqual(stepAutoDoors(state, near, near, open, true).open, [door.id], 'auto-open again after leaving');

  // Manual open: never auto-closed
  const s2 = { auto: new Set(), suppressed: new Set() };
  const open2 = new Set();
  noteManualDoorToggle(s2, door.id, false);
  open2.add(door.id);
  assert.deepEqual(stepAutoDoors(s2, none, none, open2, true).close, [], 'manually opened door stays open');
});

test('House 11 full-height windows (V.R.Elec 60/2.15) are windows, not doors', () => {
  const map = buildHouseCollisionMap(house11);
  const maps = new Map([
    [9, buildHouseCollisionMap(house9)],
    [11, map],
  ]);
  // West wall z = 3.45 (left of the front door outside) and south bay wall x = -8.45 (entrance hall).
  for (const [x, z, label] of [
    [-10.17, 3.45, 'west window at z 3.45'],
    [-8.45, 6.32, 'south hall window at x -8.45'],
  ]) {
    assert.ok(
      !map.doorways.some((d) => Math.hypot(d.x - x, d.z - z) < 0.4),
      `No interactive door may sit in the ${label}`
    );
    const [wx, wz] = houseLocalXZToWorld(house11, x, z);
    assert.equal(
      resolveWorldWalkCollision(wx, wz, houses, maps, { ghostMode: false }).collided,
      true,
      `The ${label} must not be walkable`
    );
  }
  // Real floor-level doors stay doors.
  for (const [x, z] of [[-10.17, 5.0], [-10.17, 0.75], [6.45, 4.22], [1.7, 4.22]]) {
    assert.ok(map.doorways.some((d) => Math.hypot(d.x - x, d.z - z) < 0.4), `Door/slider at (${x}, ${z}) must stay a doorway`);
  }
});

test('House 11 guest shower rooms have tiled walls by default, with valid finish ids', async () => {
  const { WALL_FINISH_IDS } = await import('../../dist/server/routes/finishes.js');
  const room = (id) => house11.rooms.find((r) => r.id === id);
  assert.equal(room('sde2').defaultFinishes?.walls, 'wall-tile-zellige-white');
  assert.equal(room('sde3').defaultFinishes?.walls, 'wall-tile-subway-white');
  for (const r of house11.rooms) {
    if (r.defaultFinishes?.walls) assert.ok(WALL_FINISH_IDS.has(r.defaultFinishes.walls), `${r.id} default wall finish must be a known wall finish`);
  }
});

test('Door prompt names the room on the far side of the door', () => {
  const map = buildHouseCollisionMap(house11);
  const ch2Door = map.doorways.find((d) => Math.abs(d.x + 1.16) < 0.02 && Math.abs(d.z + 0.9) < 0.02);
  assert.ok(ch2Door, 'Chambre 2 door exists');
  const [sx, sz] = houseLocalXZToWorld(house11, -1.16, -0.2); // in the Salon, facing the door
  assert.equal(doorDestinationLabel(ch2Door, 11, sx, sz, houses), 'Chambre 2');
  const [bx, bz] = houseLocalXZToWorld(house11, -1.16, -1.8); // inside Chambre 2
  assert.equal(doorDestinationLabel(ch2Door, 11, bx, bz, houses), 'Salon');
  const front = map.doorways.find((d) => d.doorType === 'front-tierce');
  const [hx, hz] = houseLocalXZToWorld(house11, -9.2, 5.0); // in the Hall
  assert.equal(doorDestinationLabel(front, 11, hx, hz, houses), 'Outside');
  // Interior doors never read 'Outside', from either side (reviewer found WC/Bureau and House 9 cases).
  for (const [house, hm] of [[house9, buildHouseCollisionMap(house9)], [house11, map]]) {
    for (const d of hm.doorways.filter((dd) => dd.kind === 'interior' && dd.isSwinging)) {
      for (const side of [-0.5, 0.5]) {
        const [px, pz] = d.axis === 'x' ? [d.x, d.z + side] : [d.x + side, d.z];
        const [wx, wz] = houseLocalXZToWorld(house, px, pz);
        assert.notEqual(doorDestinationLabel(d, house.id, wx, wz, houses), 'Outside', `${d.id} side ${side}`);
      }
    }
  }
});

test('House 11 Salon 3.00 m slider is a double pocket door (both leaves into the wall)', () => {
  const map = buildHouseCollisionMap(house11);
  const d = map.doorways.find((dd) => Math.abs(dd.x - 1.7) < 0.05 && Math.abs(dd.z - 4.22) < 0.05);
  assert.ok(d, 'Salon slider doorway exists');
  assert.equal(d.doorType, 'glass-slider');
  assert.equal(d.slideMode, 'pocket-both');
  // Each 1.45 m leaf slides fully into the wall plus a 6 cm tuck (so its stile never shows in the reveal):
  // pockets x 0.2-1.51 .. 0.2 and 3.2 .. 3.2+1.51 must be solid wall.
  const south = house11.openings.filter((o) => o.wall === 'south' && o !== house11.openings.find((oo) => oo.slideMode));
  for (const o of south) {
    const o0 = o.offset - o.width / 2, o1 = o.offset + o.width / 2;
    assert.ok(o1 <= -1.31 || o0 >= 4.71, `Opening at ${o.offset} must not cut into a pocket`);
  }
});

test('Existing raised beds from the drone photo are in site_context (6 beds, sane sizes)', () => {
  const ctx = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/site/site_context.json'), 'utf8'));
  const beds = ctx.raisedBeds?.beds ?? [];
  assert.equal(beds.length, 6);
  for (const b of beds) {
    assert.ok(b.lengthM >= 2 && b.lengthM <= 4 && b.widthM >= 1 && b.widthM <= 1.6, `${b.id} size`);
    for (const h of [house9, house11]) {
      const d = Math.hypot(b.x - h.placement.x, b.z - h.placement.z);
      assert.ok(d > 14, `${b.id} must be away from house ${h.id} (${d.toFixed(1)} m)`);
    }
  }
});

test('House 11 shed is 5 x 4 m with ~1.25 m slab behind and ~1.75 m in front; removed vegetation stays gone', () => {
  const ctx = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/site/site_context.json'), 'utf8'));
  const s = ctx.shedH11;
  assert.equal(s.shedWidthM, 5);
  assert.equal(s.shedDepthM, 4);
  const behind = s.slabDepthM / 2 - (s.backOffsetM + s.shedDepthM / 2);
  const front = s.slabDepthM / 2 + (s.backOffsetM - s.shedDepthM / 2);
  assert.ok(behind >= 1.0 && behind <= 1.5, `slab behind ${behind}`);
  assert.ok(front >= 1.5 && front <= 2.0, `slab in front ${front}`);
  // Menno 16/12: the NE tree, the roadside evergreen and the roadside hedge by the House 11 entrance do not exist.
  assert.ok(!ctx.trees.some((t) => t.id === 't-h11-ne1' || t.id === 't-hedge-2'));
  assert.ok(!ctx.hedges.some((h) => h.label === 'House 11 North Roadside Hedge'));
});

test('Door prompt never targets a door behind a wall (Sde 2 must not offer the Chambre 3 door)', () => {
  const maps = new Map([[11, buildHouseCollisionMap(house11)]]);
  const at = (lx, lz) => houseLocalXZToWorld(house11, lx, lz);
  const [wx, wz] = at(0.0, -3.3);
  // Facing the Sde 2 mirror (east): the Chambre 3 door is just behind the partition, so nothing is offered.
  const [mx, mz] = at(0.8, -4.05);
  assert.equal(findNearestDoorway(wx, wz, [house11], maps, 2.6, [mx - wx, mz - wz]), null);
  // Aiming at the en-suite's own door to Chambre 2 (x -0.66, z -4.10): it is offered.
  const [ox, oz] = at(-0.66, -4.1);
  const own = findNearestDoorway(wx, wz, [house11], maps, 2.6, [ox - wx, oz - wz]);
  assert.ok(own);
  assert.equal(doorDestinationLabel(own.door, 11, wx, wz, [house11]), 'Chambre 2');
});

test('Door prompt is Skyrim-style: only the door under the screen centre, never one beside or below the aim', () => {
  const maps = new Map([[11, buildHouseCollisionMap(house11)]]);
  const at = (lx, lz) => houseLocalXZToWorld(house11, lx, lz);
  const [wx, wz] = at(0.0, -3.3);
  const dir = (lx, lz) => {
    const [tx, tz] = at(lx, lz);
    return [tx - wx, tz - wz];
  };
  // Door to Chambre 2 at x -0.66, z -4.10 (0.84 wide along z). Dead on: offered.
  assert.equal(findNearestDoorway(wx, wz, [house11], maps, 2.6, dir(-0.66, -4.1))?.door.id, 'h11-interior-z--0.66--4.10');
  // Facing due west, 38 cm past its jamb: not offered (the old rule offered it).
  assert.equal(findNearestDoorway(wx, wz, [house11], maps, 2.6, dir(-1.0, -3.3)), null);
  // Turned 90 degrees away (facing north): not offered.
  assert.equal(findNearestDoorway(wx, wz, [house11], maps, 2.6, dir(0.0, -5.3)), null);
  // Facing the door but looking steeply at the floor in front of you: the aim lands on the floor, not the door.
  assert.equal(findNearestDoorway(wx, wz, [house11], maps, 2.6, dir(-0.66, -4.1), { pitch: -1.2, eyeHeight: 1.6 }), null);
  // Looking a bit down at the door: still offered.
  assert.ok(findNearestDoorway(wx, wz, [house11], maps, 2.6, dir(-0.66, -4.1), { pitch: -0.4, eyeHeight: 1.6 }));
});

test('House 11 carport: every post pier reaches below its own ground and up to the post (no floating legs)', async () => {
  const { NodeIO } = await import('@gltf-transform/core');
  const { buildHousePads, sampleGradedTerrainY } = await import('../../src/lib/groundGrading.ts');
  const read = (f) => JSON.parse(fs.readFileSync(path.join(rootDir, 'data/site', f), 'utf8'));
  const ctx = read('site_context.json');
  const terrain = {
    ...read('terrain.json'),
    embankments: Array.isArray(ctx.embankments) ? ctx.embankments : [],
    earthworks: Array.isArray(ctx.gardenPlan?.earthworks) ? ctx.gardenPlan.earthworks : [],
  };
  const pads = buildHousePads([house9, house11], terrain);
  const floorY = pads.find((p) => p.id === 11).baseY;
  const doc = await new NodeIO().read(path.join(rootDir, 'protected-assets/models/house11.glb'));
  const meshPoints = (name) => {
    const node = doc.getRoot().listNodes().find((n) => n.getMesh()?.getName() === name || n.getName() === name);
    assert.ok(node, `mesh ${name} exists`);
    const pts = [];
    for (const prim of node.getMesh().listPrimitives()) {
      const acc = prim.getAttribute('POSITION');
      for (let i = 0; i < acc.getCount(); i++) pts.push(acc.getElement(i, []));
    }
    return pts;
  };
  const piers = meshPoints('carport_footing');
  const timber = meshPoints('carport_timber');
  const posts = [[-17.998, 2.0], [-13.362, 2.0], [-17.998, 7.64], [-13.362, 7.64]];
  for (const [px, pz] of posts) {
    const [wx, wz] = houseLocalXZToWorld(house11, px, pz);
    const ground = sampleGradedTerrainY(terrain, wx, wz, pads) - floorY;
    const near = (p) => Math.abs(p[0] - px) < 0.2 && Math.abs(p[2] - pz) < 0.2;
    const pier = piers.filter(near).map((p) => p[1]);
    const post = timber.filter(near).map((p) => p[1]);
    assert.ok(pier.length > 0 && post.length > 0, `post at (${px}, ${pz}) has a pier and a timber post`);
    assert.ok(Math.min(...pier) < ground - 0.2, `pier at (${px}, ${pz}) goes below ground ${ground.toFixed(2)}`);
    assert.ok(Math.max(...pier) > ground && Math.max(...pier) >= Math.min(...post) - 0.12, `pier at (${px}, ${pz}) reaches the post`);
  }
});

test('House 11 Salon → corridor archway has a round top over the 1.20 m clear opening (apex 2.45 m) and stays walkable', async () => {
  const { NodeIO } = await import('@gltf-transform/core');
  const wall = house11.interiorWalls.find((w) => w.axis === 'z' && w.fixedCoord === -2.15 && w.minC === 2.8);
  assert.ok(wall, 'arch wall exists');
  assert.equal(wall.doors[0].archTop, 'round');
  const doc = await new NodeIO().read(path.join(rootDir, 'protected-assets/models/house11.glb'));
  const node = doc.getRoot().listNodes().find((n) => n.getMesh()?.getName() === 'walls_int' || n.getName() === 'walls_int');
  const pts = [];
  for (const prim of node.getMesh().listPrimitives()) {
    const acc = prim.getAttribute('POSITION');
    for (let i = 0; i < acc.getCount(); i++) pts.push(acc.getElement(i, []));
  }
  const inArch = (zc) => pts.filter((p) => Math.abs(p[0] + 2.15) < 0.06 && Math.abs(p[2] - zc) < 0.03).map((p) => p[1]);
  const lowAt = (zc) => Math.min(...inArch(zc));
  // Apex 2.45 m at the centre; the curve drops toward the jambs (r = 0.60 m, spring 1.85 m at the wall faces).
  assert.ok(Math.abs(lowAt(3.45) - 2.45) < 0.02, `apex ${lowAt(3.45)}`);
  assert.ok(lowAt(3.0) < 2.3 && lowAt(3.0) > 1.8, `curve near the north jamb ${lowAt(3.0)}`);
  // Just inside the north wall face (z 2.85) the curve is close to the 1.85 m spring: no step at the wall.
  const nearFace = Math.min(...pts.filter((p) => Math.abs(p[0] + 2.15) < 0.06 && p[2] > 2.851 && p[2] < 2.9).map((p) => p[1]));
  assert.ok(nearFace > 1.84 && nearFace < 2.1, `curve near the north wall face ${nearFace}`);
  const maps = new Map([[11, buildHouseCollisionMap(house11)]]);
  const [cx, cz] = houseLocalXZToWorld(house11, -2.15, 3.45);
  assert.equal(resolveWorldWalkCollision(cx, cz, houses, maps, { ghostMode: false }).collided, false, 'arch centre is walkable');
});

test('Tree stumps (1.1 m) stand along the House 11 / House 9 boundary east of House 11', () => {
  const ctx = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/site/site_context.json'), 'utf8'));
  const cfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/site/site_config.json'), 'utf8'));
  assert.equal(ctx.stumps.heightM, 1.1);
  const items = ctx.stumps.items;
  assert.equal(items.length, 17); // 17 marks on the rectified drone photo (16/12)
  assert.equal(new Set(items.map((s) => s.id)).size, items.length, 'unique ids');
  const line = cfg.parcels.find((p) => p.id === 'plot-11a').points;
  const segDist = ([px, pz], [ax, az], [bx, bz]) => {
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
  };
  for (const s of items) {
    const d = Math.min(...line.slice(1).map((b, i) => segDist([s.x, s.z], line[i], b)));
    // Photo marks sit 0.8-2.4 m from the cadastre line (cadastre precision is about +/-1-2 m).
    assert.ok(d < 3.0, `${s.id} is ${d.toFixed(2)} m from the boundary`);
  }
});
