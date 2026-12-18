#!/usr/bin/env node
/**
 * Build-time architectural .glb generator for House 9 and House 11.
 * Reads data/site/house9.json and data/site/house11.json and writes detailed,
 * UV-mapped, named-mesh .glb models to protected-assets/models/house9.glb & house11.glb.
 *
 * Named meshes generated:
 * - walls_ext, walls_atelier (H9), walls_int, wood_accent (H9), colonnade (H11)
 * - floors, floors_tile, terrace, ceilings, trusses (H9), roof
 * - joinery, doors, front_door (H11), glass, pool_basin (H11), pool_water (H11)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { buildHousePads, sampleGradedTerrainY } from '../src/lib/groundGrading.ts';
import { house9MainRoof } from '../src/lib/house9Roof.ts';

/**
 * Ground height under a point in a house's local frame, relative to its finished floor (y = 0 in the GLB).
 * Same terrain + embankments + earthworks + house-plateau grading as the app's ground mesh, so outdoor
 * props baked into the GLB (water tanks) stand on the ground instead of a guessed height.
 */
async function makeLocalGroundY(house) {
  const read = async (f) => JSON.parse(await fs.readFile(path.join('data/site', f), 'utf8'));
  const ctx = await read('site_context.json');
  const terrain = {
    ...(await read('terrain.json')),
    embankments: Array.isArray(ctx.embankments) ? ctx.embankments : [],
    earthworks: Array.isArray(ctx.gardenPlan?.earthworks) ? ctx.gardenPlan.earthworks : [],
  };
  const houses = [JSON.parse(await fs.readFile('data/site/house9.json', 'utf8')), JSON.parse(await fs.readFile('data/site/house11.json', 'utf8'))];
  const pads = buildHousePads(houses, terrain);
  const floorY = pads.find((p) => p.id === house.id).baseY;
  const rad = (house.placement.rotationDeg * Math.PI) / 180;
  return (lx, lz) => {
    const wx = house.placement.x + lx * Math.cos(rad) + lz * Math.sin(rad);
    const wz = house.placement.z - lx * Math.sin(rad) + lz * Math.cos(rad);
    return sampleGradedTerrainY(terrain, wx, wz, pads) - floorY;
  };
}

/** Level pad under a 1 × 1 m IBC: mean ground height of its four corners (local frame, floor = 0). */
function ibcPadY(groundY, cx, cz) {
  const c = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]].map(([dx, dz]) => groundY(cx + dx, cz + dz));
  return c.reduce((a, b) => a + b, 0) / c.length;
}

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [
    Math.pow(((n >> 16) & 255) / 255, 2.2),
    Math.pow(((n >> 8) & 255) / 255, 2.2),
    Math.pow((n & 255) / 255, 2.2),
  ];
}

function normalize(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

class MeshBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.uvs = [];
    this.indices = [];
  }

  /**
   * Adds a quad (a, b, c, d) with world-scale planar UVs (1 UV unit = 1 meter)
   * unless explicit uvCoords [[u0,v0], ...] are supplied.
   */
  addQuad(a, b, c, d, uvCoords = null) {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = normalize(cross(ab, ac));

    let uvs = uvCoords;
    if (!uvs) {
      if (Math.abs(n[1]) > 0.72) {
        // Horizontal surface (floors, ceilings, terrace slabs): world X, Z
        uvs = [a, b, c, d].map((p) => [p[0], p[2]]);
      } else {
        // Vertical or sloped wall: U along horizontal tangent, V along vertical/up bitangent
        const t = normalize(ab);
        const bitan = normalize(cross(n, t));
        uvs = [a, b, c, d].map((p) => [dot(p, t), dot(p, bitan)]);
      }
    }

    const base = this.positions.length / 3;
    const pts = [a, b, c, d];
    for (let i = 0; i < 4; i++) {
      this.positions.push(pts[i][0], pts[i][1], pts[i][2]);
      this.normals.push(n[0], n[1], n[2]);
      this.uvs.push(uvs[i][0], uvs[i][1]);
    }
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  addTri(a, b, c, uvCoords = null) {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = normalize(cross(ab, ac));

    let uvs = uvCoords;
    if (!uvs) {
      if (Math.abs(n[1]) > 0.72) {
        uvs = [a, b, c].map((p) => [p[0], p[2]]);
      } else {
        const t = normalize(ab);
        const bitan = normalize(cross(n, t));
        uvs = [a, b, c].map((p) => [dot(p, t), dot(p, bitan)]);
      }
    }

    const base = this.positions.length / 3;
    const pts = [a, b, c];
    for (let i = 0; i < 3; i++) {
      this.positions.push(pts[i][0], pts[i][1], pts[i][2]);
      this.normals.push(n[0], n[1], n[2]);
      this.uvs.push(uvs[i][0], uvs[i][1]);
    }
    this.indices.push(base, base + 1, base + 2);
  }

  addBox(cx, cy, cz, w, h, d) {
    if (w <= 0.001 || h <= 0.001 || d <= 0.001) return;
    const x0 = cx - w / 2, x1 = cx + w / 2;
    const y0 = cy - h / 2, y1 = cy + h / 2;
    const z0 = cz - d / 2, z1 = cz + d / 2;
    // +Z front (a->b is +X, a->d is +Y)
    this.addQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    // -Z back (a->b is -X, a->d is +Y)
    this.addQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    // +X right (a->b is -Z, a->d is +Y)
    this.addQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    // -X left (a->b is +Z, a->d is +Y)
    this.addQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    // +Y top
    this.addQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    // -Y bottom
    this.addQuad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
  }

  /** Vertical cylinder (flue pipes, chimney): axis on (cx, cz), from y0 to y1, faceted, capped both ends. */
  addCylinder(cx, cz, r, y0, y1, segs = 20) {
    if (r <= 0.001 || y1 - y0 <= 0.001) return;
    const p = (i) => {
      const t = (i / segs) * Math.PI * 2;
      return [cx + Math.cos(t) * r, cz + Math.sin(t) * r];
    };
    for (let i = 0; i < segs; i++) {
      const [ax, az] = p(i + 1);
      const [bx, bz] = p(i);
      this.addQuad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]);
      this.addTri([cx, y1, cz], [ax, y1, az], [bx, y1, bz]);
      this.addTri([cx, y0, cz], [bx, y0, bz], [ax, y0, az]);
    }
  }

  /** Box rotated around Y by rotY radians about its center (cx, cy, cz). */
  addRotatedBox(cx, cy, cz, w, h, d, rotY) {
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    const hw = w / 2, hh = h / 2, hd = d / 2;
    const xf = (lx, ly, lz) => [
      cx + lx * cos + lz * sin,
      cy + ly,
      cz - lx * sin + lz * cos,
    ];
    const p000 = xf(-hw, -hh, -hd);
    const p100 = xf(hw, -hh, -hd);
    const p110 = xf(hw, hh, -hd);
    const p010 = xf(-hw, hh, -hd);
    const p001 = xf(-hw, -hh, hd);
    const p101 = xf(hw, -hh, hd);
    const p111 = xf(hw, hh, hd);
    const p011 = xf(-hw, hh, hd);

    this.addQuad(p001, p101, p111, p011); // +Z
    this.addQuad(p100, p000, p010, p110); // -Z
    this.addQuad(p101, p100, p110, p111); // +X
    this.addQuad(p000, p001, p011, p010); // -X
    this.addQuad(p011, p111, p110, p010); // +Y
    this.addQuad(p000, p100, p101, p001); // -Y
  }

  /**
   * Sloped rectangular timber beam from 3D point p0 to p1,
   * with cross-section `width` (horizontal perp) × `height` (vertical perp).
   */
  addSlopedBeam(p0, p1, width, height) {
    const dir = normalize([p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]]);
    const upGuess = Math.abs(dir[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    const side = normalize(cross(dir, upGuess));
    const up = normalize(cross(side, dir));

    const hw = width / 2;
    const hh = height / 2;
    const pt = (base, s, u) => [
      base[0] + side[0] * s + up[0] * u,
      base[1] + side[1] * s + up[1] * u,
      base[2] + side[2] * s + up[2] * u,
    ];

    const a0 = pt(p0, -hw, -hh), a1 = pt(p0, hw, -hh), a2 = pt(p0, hw, hh), a3 = pt(p0, -hw, hh);
    const b0 = pt(p1, -hw, -hh), b1 = pt(p1, hw, -hh), b2 = pt(p1, hw, hh), b3 = pt(p1, -hw, hh);

    this.addQuad(a0, b0, b3, a3); // -side
    this.addQuad(b1, a1, a2, b2); // +side
    this.addQuad(a3, b3, b2, a2); // +up
    this.addQuad(b0, a0, a1, b1); // -up
    this.addQuad(a1, a0, a3, a2); // cap p0
    this.addQuad(b0, b1, b2, b3); // cap p1
  }

  /**
   * Exterior wall along X or Z with detailed architectural openings:
   * - 4-panel sliding glass doors (width >= 3.2m) on dual staggered tracks with handles
   * - 2-panel sliding glass doors (width < 3.2m)
   * - 2-leaf French patio doors
   * - Casement windows with central mullions & projecting exterior sills
   * - Walkable entry openings with crisp perimeter frames & thresholds
   */
  addWallWithOpenings({
    axis,
    fixedCoord,
    minC,
    maxC,
    height,
    thickness,
    openings,
    glassBuilder,
    frameBuilder: frameBuilderAll,
    entryFrameBuilder = null, // optional other builder for 'entry' door frames (House 9: white unless op.paintedFrame)
    exteriorSign = 1,
    interiorLinerBuilder = null,
    linerInsetMin = thickness,
    linerInsetMax = thickness,
  }) {
    const sorted = [...openings].sort((a, b) => a.offset - b.offset);
    let cursor = minC;

    const placeSeg = (c0, c1, y0, y1, target = this, thick = thickness, depthOffset = 0) => {
      if (c1 - c0 < 0.008 || y1 - y0 < 0.008) return;
      const midC = (c0 + c1) / 2;
      const len = c1 - c0;
      const midY = (y0 + y1) / 2;
      const h = y1 - y0;
      const fc = fixedCoord + depthOffset;
      if (axis === 'x') target.addBox(midC, midY, fc, len, h, thick);
      else target.addBox(fc, midY, midC, thick, h, len);
    };

    const linerThick = 0.016;
    const linerOffset = -exteriorSign * (thickness / 2 - linerThick / 2 + 0.004);
    const placeWallSeg = (c0, c1, y0, y1) => {
      placeSeg(c0, c1, y0, y1);
      if (interiorLinerBuilder) {
        // Inset at outer ends so liners meet cleanly at room corners
        const lc0 = Math.max(c0, minC + linerInsetMin);
        const lc1 = Math.min(c1, maxC - linerInsetMax);
        if (lc1 - lc0 >= 0.008) {
          placeSeg(lc0, lc1, y0, y1, interiorLinerBuilder, linerThick, linerOffset);
        }
      }
    };

    for (const op of sorted) {
      const o0 = Math.max(minC, op.offset - op.width / 2);
      const o1 = Math.min(maxC, op.offset + op.width / 2);
      const topY = op.sill + op.height;

      // Wall masonry/cladding around the opening (+ optional interior plasterboard liner)
      if (o0 > cursor) placeWallSeg(cursor, o0, 0, height);
      if (op.sill > 0.02) placeWallSeg(o0, o1, 0, op.sill);
      if (topY < height - 0.02) placeWallSeg(o0, o1, topY, height);

      if (op.doorType === 'front-tierce') {
        // Custom bicolore tierce frame & glazed sidelights are built explicitly per house spec
        cursor = Math.max(cursor, o1);
        continue;
      }

      // Outer perimeter frame
      // op.paintedFrame: entry door whose frame takes the wall's joinery paint (House 9 front + garage side door, RAL 5015)
      const frameBuilder = op.kind === 'entry' && entryFrameBuilder && !op.paintedFrame ? entryFrameBuilder : frameBuilderAll;
      const frameDepth = Math.min(thickness * 0.62, 0.18);
      const frameThick = 0.055;
      placeSeg(o0, o0 + frameThick, op.sill, topY, frameBuilder, frameDepth);
      placeSeg(o1 - frameThick, o1, op.sill, topY, frameBuilder, frameDepth);
      placeSeg(o0, o1, topY - frameThick, topY, frameBuilder, frameDepth);

      if (op.sill > 0.02) {
        // Window bottom frame + projecting exterior sill
        placeSeg(o0, o1, op.sill, op.sill + frameThick, frameBuilder, frameDepth);
        placeSeg(
          o0 - 0.03,
          o1 + 0.03,
          op.sill - 0.04,
          op.sill + 0.01,
          frameBuilder,
          thickness + 0.07,
          exteriorSign * 0.025
        );
      } else {
        // Low floor threshold rail for sliders / doors / entries
        placeSeg(o0, o1, 0.0, 0.03, frameBuilder, frameDepth);
      }

      const inner0 = o0 + frameThick;
      const inner1 = o1 - frameThick;
      const innerW = inner1 - inner0;
      const innerY0 = op.sill > 0.02 ? op.sill + frameThick : 0.03;
      const innerY1 = topY - frameThick;

      // Floor-level sliders and French doors are walk-through doorways: Scene3D's InteractiveDoorsLayer
      // draws and animates their leaves (same rule as passableByWall in wallCollision.ts). Drawing them
      // here too left a static copy standing in the opening when the doors were opened.
      const isInteractiveDoorway = op.sill <= 0.05 && op.width >= 0.55 && (op.kind === 'slider' || op.kind === 'door');
      if (isInteractiveDoorway) {
        // outer frame + threshold only
      } else if (op.kind === 'slider') {
        // 3-panel baie vitrée for wide openings (>= 3.6m, e.g. 4.20m), 2-panel for narrower sliders
        const panels = op.width >= 3.6 ? 3 : 2;
        const overlap = 0.025;
        const panelW = innerW / panels + overlap;
        const stileW = 0.045;
        const railH = 0.05;

        for (let i = 0; i < panels; i++) {
          const p0 = Math.max(inner0, inner0 + i * (innerW / panels) - (i > 0 ? overlap / 2 : 0));
          const p1 = Math.min(inner1, p0 + panelW);
          // Stagger panels on sliding tracks for realistic depth parallax
          const isInnerTrack = i % 2 === 1;
          const trackOffset = (isInnerTrack ? -0.026 : 0.026) * exteriorSign;

          // Panel aluminum sash stiles & rails
          placeSeg(p0, p0 + stileW, innerY0, innerY1, frameBuilder, 0.045, trackOffset);
          placeSeg(p1 - stileW, p1, innerY0, innerY1, frameBuilder, 0.045, trackOffset);
          placeSeg(p0, p1, innerY0, innerY0 + railH, frameBuilder, 0.045, trackOffset);
          placeSeg(p0, p1, innerY1 - railH, innerY1, frameBuilder, 0.045, trackOffset);

          // Glazing inside the sash
          placeSeg(p0 + stileW, p1 - stileW, innerY0 + railH, innerY1 - railH, glassBuilder, 0.018, trackOffset);

          // Vertical pull handle on sliding panel (centered vertically on elevated sliding windows)
          if (i === 1) {
            const hx = p0 + stileW * 0.5;
            const handleY0 = op.sill > 0.02 ? (innerY0 + innerY1) / 2 - 0.13 : 0.92;
            const handleY1 = op.sill > 0.02 ? (innerY0 + innerY1) / 2 + 0.13 : 1.24;
            placeSeg(hx - 0.015, hx + 0.015, handleY0, handleY1, frameBuilder, 0.08, trackOffset);
          }
        }
      } else if (op.kind === 'door') {
        const kickH = 0.16;
        placeSeg(inner0, inner1, innerY0, innerY0 + kickH, frameBuilder, 0.05);
        // Leaf stiles & top rail (fill the 3 cm between outer frame and glass, otherwise a see-through slit)
        placeSeg(inner0, inner0 + 0.03, innerY0 + kickH, innerY1, frameBuilder, 0.05);
        placeSeg(inner1 - 0.03, inner1, innerY0 + kickH, innerY1, frameBuilder, 0.05);
        placeSeg(inner0, inner1, innerY1 - 0.03, innerY1, frameBuilder, 0.05);
        if (op.width >= 1.0) {
          // 2-leaf glazed French patio door with central mullion & bottom kickplate
          const mid = (inner0 + inner1) / 2;
          placeSeg(mid - 0.032, mid + 0.032, innerY0, innerY1, frameBuilder, 0.065);
          placeSeg(inner0 + 0.03, mid - 0.032, innerY0 + kickH, innerY1 - 0.03, glassBuilder, 0.02);
          placeSeg(mid + 0.032, inner1 - 0.03, innerY0 + kickH, innerY1 - 0.03, glassBuilder, 0.02);
          placeSeg(mid - 0.06, mid - 0.03, 0.98, 1.12, frameBuilder, 0.09);
        } else {
          // Single-leaf narrow glazed door (e.g. 0.60x2.15 Hall door)
          placeSeg(inner0 + 0.03, inner1 - 0.03, innerY0 + kickH, innerY1 - 0.03, glassBuilder, 0.02);
          placeSeg(inner1 - 0.07, inner1 - 0.04, 0.98, 1.12, frameBuilder, 0.09);
        }
      } else if (op.kind === 'window' && Array.isArray(op.leaves) && op.leaves.length > 0) {
        // Openable window (op.leaves, from the plan): every leaf is its own node, opened in Scene3D.
        // Leaf fields: hinge -1|1 (casement, jamb on the lower / higher coordinate side), slide -1|1 (slides that
        // way along the wall), tilt (oscillo: top tilts inward), fixed. Leaves are equal widths, in coordinate order.
        const inward = -exteriorSign;
        const n = op.leaves.length;
        const sliding = op.leaves.some((l) => l.slide);
        const sashW = 0.05;
        const overlap = sliding ? 0.03 : 0;
        const leafH = innerY1 - innerY0;
        const wallId = `${op.wall ?? (axis === 'x' ? 'x' : 'z')}_${op.offset.toFixed(3)}`;
        const toXYZ = (along, y, normal) => (axis === 'x' ? [along, y, normal] : [normal, y, along]);
        op.leaves.forEach((leaf, i) => {
          const a = Math.max(inner0, inner0 + (i * innerW) / n - (i > 0 ? overlap / 2 : 0));
          const b = Math.min(inner1, inner0 + ((i + 1) * innerW) / n + (i < n - 1 ? overlap / 2 : 0));
          // Sliding windows: moving leaves run on the inner track, fixed ones on the outer track.
          // When every leaf slides (House 11 east 2.60 m), they alternate tracks so they can pass each other.
          const allSlide = op.leaves.every((l) => l.slide);
          const onInner = allSlide ? i % 2 === 0 : Boolean(leaf.slide);
          const track = sliding ? (onInner ? inward : -inward) * 0.026 : 0;
          const fb = leaf.fixed ? frameBuilder : new MeshBuilder();
          const gb = leaf.fixed ? glassBuilder : new MeshBuilder();
          placeSeg(a, a + sashW, innerY0, innerY1, fb, 0.05, track);
          placeSeg(b - sashW, b, innerY0, innerY1, fb, 0.05, track);
          placeSeg(a + sashW, b - sashW, innerY0, innerY0 + sashW, fb, 0.05, track);
          placeSeg(a + sashW, b - sashW, innerY1 - sashW, innerY1, fb, 0.05, track);
          placeSeg(a + sashW, b - sashW, innerY0 + sashW, innerY1 - sashW, gb, 0.018, track);
          if (leaf.fixed) return;
          // Handle on the latch side, inner face (turn leaves: away from the hinge; sliders: the leading stile)
          const latchAtHigh = leaf.hinge ? leaf.hinge < 0 : (leaf.slide ?? 1) < 0;
          const hx = latchAtHigh ? b - sashW / 2 : a + sashW / 2;
          const hy = (innerY0 + innerY1) / 2;
          placeSeg(hx - 0.012, hx + 0.012, hy - 0.07, hy + 0.07, fb, 0.03, track + inward * 0.04);
          const normalAt = fixedCoord + track + inward * 0.025;
          const hingeAlong = leaf.hinge ? (leaf.hinge < 0 ? a : b) : (a + b) / 2;
          const tiltPivot = toXYZ((a + b) / 2, innerY0, normalAt);
          const turnPivot = toXYZ(hingeAlong, innerY0, normalAt);
          // Turn about +Y: leaf body points away from the hinge (-hinge); sign makes it swing inward.
          const turnSign = leaf.hinge ? (axis === 'x' ? inward * leaf.hinge : -inward * leaf.hinge) : 0;
          // Tilt about the wall axis at the bottom rail: top moves inward ~12 cm.
          const tiltSign = axis === 'x' ? inward : -inward;
          windowLeafSink.push({
            id: `${wallId}_${i}`,
            tiltPivot,
            turnPivot,
            frame: fb,
            glass: gb,
            motion: {
              id: `${wallId}_${i}`,
              label: op.label ?? 'Window',
              tilt: Boolean(leaf.tilt),
              turn: Boolean(leaf.hinge),
              slide: leaf.slide ? leaf.slide * (b - a - overlap - sashW) : 0,
              wallAxis: axis,
              tiltSign,
              tiltAngle: Math.atan2(0.12, leafH),
              turnSign,
              turnAngle: (88 * Math.PI) / 180,
              estimated: Boolean(op.leavesEstimated),
            },
          });
        });
      } else if (op.kind === 'window') {
        // Casement / panoramic window (respect explicit op.panes, else 3-pane if >= 2.0m, 2-leaf if >= 1.0m, 1-leaf otherwise)
        const sashW = 0.035;
        const paneCount = op.panes ?? (op.width >= 2.0 ? 3 : op.width >= 1.0 ? 2 : 1);
        // Sash frame around each pane: fills the sashW band between outer frame / mullion and the glass
        // (without it every window had a 3.5 cm see-through slit on all four sides).
        const addSash = (a, b) => {
          placeSeg(a, a + sashW, innerY0, innerY1, frameBuilder, 0.05);
          placeSeg(b - sashW, b, innerY0, innerY1, frameBuilder, 0.05);
          placeSeg(a + sashW, b - sashW, innerY0, innerY0 + sashW, frameBuilder, 0.05);
          placeSeg(a + sashW, b - sashW, innerY1 - sashW, innerY1, frameBuilder, 0.05);
        };
        if (paneCount >= 3) {
          const t1 = inner0 + innerW / 3;
          const t2 = inner0 + (2 * innerW) / 3;
          placeSeg(t1 - 0.028, t1 + 0.028, innerY0, innerY1, frameBuilder, 0.06);
          placeSeg(t2 - 0.028, t2 + 0.028, innerY0, innerY1, frameBuilder, 0.06);
          placeSeg(inner0 + sashW, t1 - 0.028, innerY0 + sashW, innerY1 - sashW, glassBuilder, 0.018);
          placeSeg(t1 + 0.028, t2 - 0.028, innerY0 + sashW, innerY1 - sashW, glassBuilder, 0.018);
          placeSeg(t2 + 0.028, inner1 - sashW, innerY0 + sashW, innerY1 - sashW, glassBuilder, 0.018);
          addSash(inner0, t1 - 0.028);
          addSash(t1 + 0.028, t2 - 0.028);
          addSash(t2 + 0.028, inner1);
        } else if (paneCount === 2) {
          const mid = (inner0 + inner1) / 2;
          placeSeg(mid - 0.03, mid + 0.03, innerY0, innerY1, frameBuilder, 0.06);
          placeSeg(inner0 + sashW, mid - 0.03, innerY0 + sashW, innerY1 - sashW, glassBuilder, 0.018);
          placeSeg(mid + 0.03, inner1 - sashW, innerY0 + sashW, innerY1 - sashW, glassBuilder, 0.018);
          addSash(inner0, mid - 0.03);
          addSash(mid + 0.03, inner1);
        } else {
          placeSeg(inner0 + sashW, inner1 - sashW, innerY0 + sashW, innerY1 - sashW, glassBuilder, 0.018);
          addSash(inner0, inner1);
        }
      }
      // Note: 'entry' openings and floor-level 'slider' / 'door' openings leave the inner opening clear (outer
      // frame + floor threshold rail only) so InteractiveDoorsLayer in Scene3D.tsx renders the animated doors.

      cursor = Math.max(cursor, o1);
    }
    if (cursor < maxC) placeWallSeg(cursor, maxC, 0, height);
  }

  /**
   * Walkable interior partition wall with real framed doorways, baseboards,
   * and optional open/ajar interior door leaves.
   */
  addPartitionWithDoors({
    axis,
    fixedCoord,
    minC,
    maxC,
    height,
    thickness = 0.1,
    doors = [],
    frameBuilder,
    doorLeafBuilder,
    baseboardBuilder,
  }) {
    const sorted = [...doors].sort((a, b) => a.offset - b.offset);
    let cursor = minC;

    const placeSeg = (c0, c1, y0, y1, target = this, thick = thickness, depthOffset = 0) => {
      if (c1 - c0 < 0.01 || y1 - y0 < 0.01) return;
      const midC = (c0 + c1) / 2;
      const len = c1 - c0;
      const midY = (y0 + y1) / 2;
      const h = y1 - y0;
      const fc = fixedCoord + depthOffset;
      if (axis === 'x') target.addBox(midC, midY, fc, len, h, thick);
      else target.addBox(fc, midY, midC, thick, h, len);
    };

    const placeBaseboards = (c0, c1) => {
      if (!baseboardBuilder || c1 - c0 < 0.04) return;
      const bbH = 0.09;
      const bbT = 0.016;
      const off = thickness / 2 + bbT / 2;
      placeSeg(c0, c1, 0.04, 0.04 + bbH, baseboardBuilder, bbT, off);
      placeSeg(c0, c1, 0.04, 0.04 + bbH, baseboardBuilder, bbT, -off);
    };

    for (const d of sorted) {
      const w = d.width ?? 0.86;
      const h = d.height ?? 2.06;
      const d0 = Math.max(minC, d.offset - w / 2);
      const d1 = Math.min(maxC, d.offset + w / 2);

      // Solid wall segment before doorway
      if (d0 > cursor) {
        placeSeg(cursor, d0, 0, height);
        placeBaseboards(cursor, d0);
      }

      // Header wall above doorway. A round-top arch (archTop 'round') is a semicircle over the full opening width
      // with its apex at h; a segmental arch (archTop 'segment', Menno 16/12) is a flatter circular arc that rises
      // archRise (m) from its springing line to the apex at h. The header follows the curve in thin slices.
      const roundTop = d.archTop === 'round' || d.archTop === 'segment';
      if (roundTop) {
        // Smooth arched header: both wall faces, the curved soffit and the two end caps, as quads
        // that follow the exact curve (each face added in both windings so culling never hides it).
        const halfW = (d1 - d0) / 2;
        const mid = (d0 + d1) / 2;
        const rise = d.archTop === 'segment' ? Math.min(halfW, Math.max(0.05, d.archRise ?? 0.3)) : halfW;
        const r = (halfW * halfW + rise * rise) / (2 * rise);
        const centerY = h - r;
        const spring = h - rise;
        const n = 48;
        const half = thickness / 2;
        const P = (c, y, side) => (axis === 'x' ? [c, y, fixedCoord + side * half] : [fixedCoord + side * half, y, c]);
        // Explicit UVs (1 unit = 1 m along the wall / up) so the plaster texture runs the same way on every slice
        const quad2 = (a, b, c, e, uv) => {
          this.addQuad(a, b, c, e, uv);
          this.addQuad(e, c, b, a, [...uv].reverse());
        };
        // Angles of the arc ends measured on the circle (π - a0 .. a0); a semicircle gives a0 = 0.
        const aEnd = Math.atan2(spring - centerY, halfW);
        const arcY = (c) => centerY + Math.sqrt(Math.max(0, r * r - (c - mid) * (c - mid)));
        for (let i = 0; i < n; i++) {
          const a0 = Math.PI - aEnd - ((Math.PI - 2 * aEnd) * i) / n;
          const a1 = Math.PI - aEnd - ((Math.PI - 2 * aEnd) * (i + 1)) / n;
          const c0 = mid + r * Math.cos(a0);
          const c1 = mid + r * Math.cos(a1);
          const y0 = i === 0 ? spring : arcY(c0);
          const y1 = i === n - 1 ? spring : arcY(c1);
          for (const side of [-1, 1]) {
            quad2(P(c0, y0, side), P(c1, y1, side), P(c1, height, side), P(c0, height, side), [[c0, y0], [c1, y1], [c1, height], [c0, height]]);
          }
          const s0 = r * (Math.PI - aEnd - a0);
          const s1 = r * (Math.PI - aEnd - a1);
          quad2(P(c0, y0, -1), P(c0, y0, 1), P(c1, y1, 1), P(c1, y1, -1), [[s0, -half], [s0, half], [s1, half], [s1, -half]]);
        }
        for (const c of [d0, d1]) {
          quad2(P(c, spring, -1), P(c, spring, 1), P(c, height, 1), P(c, height, -1), [[-half, spring], [half, spring], [half, height], [-half, height]]);
        }
      } else if (h < height - 0.02) {
        placeSeg(d0, d1, h, height);
      }

      // Door frame casing (jambs + head); a plastered round arch has none
      const frameT = 0.045;
      const frameD = thickness + 0.032;
      if (frameBuilder && !d.noCasing && !roundTop) {
        placeSeg(d0, d0 + frameT, 0.04, h, frameBuilder, frameD);
        placeSeg(d1 - frameT, d1, 0.04, h, frameBuilder, frameD);
        placeSeg(d0 - 0.02, d1 + 0.02, h - frameT, h + 0.02, frameBuilder, frameD);
      }

      // Subtle open/ajar door leaf (swung clear of walking path!)
      if (doorLeafBuilder && !d.isOpenArch) {
        const leafW = Math.max(0.5, d1 - d0 - frameT * 2 - 0.01);
        const leafH = h - frameT - 0.05;
        const leafThick = 0.038;
        const swingSide = d.swingSide ?? 1; // +1 or -1 normal direction
        const hingeEnd = d.hingeEnd ?? 0;   // 0 = d0 jamb, 1 = d1 jamb
        const openAngleRad = ((d.leafAngleDeg ?? 75) * Math.PI) / 180;

        // Hinge pivot point in local XZ
        const hingeC = hingeEnd === 0 ? d0 + frameT + 0.01 : d1 - frameT - 0.01;
        const dirAlong = hingeEnd === 0 ? 1 : -1;
        // Leaf vector from hinge
        const cosA = Math.cos(openAngleRad);
        const sinA = Math.sin(openAngleRad);
        const midAlong = hingeC + dirAlong * (leafW / 2) * cosA;
        const midPerp = fixedCoord + swingSide * (thickness / 2 + (leafW / 2) * sinA);

        if (axis === 'x') {
          const rotY = -dirAlong * swingSide * openAngleRad;
          doorLeafBuilder.addRotatedBox(midAlong, 0.045 + leafH / 2, midPerp, leafW, leafH, leafThick, rotY);
        } else {
          const rotY = Math.PI / 2 + dirAlong * swingSide * openAngleRad;
          doorLeafBuilder.addRotatedBox(midPerp, 0.045 + leafH / 2, midAlong, leafW, leafH, leafThick, rotY);
        }
      }

      cursor = Math.max(cursor, d1);
    }

    if (cursor < maxC) {
      placeSeg(cursor, maxC, 0, height);
      placeBaseboards(cursor, maxC);
    }
  }

  /**
   * Gable roof with ridge along Z (spans X from -w/2..+w/2, Z from -d/2..+d/2).
   * Top slopes have explicit slope-aligned UVs (U along Z eave, V down the slope)
   * so terracotta tile courses align cleanly. Underside goes to optional soffitBuilder.
   */
  addGableRoof(cx, cz, w, d, eaveY, ridgeY, overhang = 0.45, thick = 0.16, undersideBuilder = null, ridgeCapBuilder = null) {
    const hw = w / 2 + overhang;
    const hd = d / 2 + overhang;
    const x0 = cx - hw, x1 = cx + hw;
    const z0 = cz - hd, z1 = cz + hd;
    const lenZ = z1 - z0;
    // Project the true wall-plate-to-ridge slope past the wall so the roof underside lands
    // flush at eaveY on x = cx ± w/2 (zero triangular gap along gable walls!)
    const slope = (ridgeY - eaveY) / (w / 2);
    const eaveTipY = eaveY - slope * overhang;
    const slopeLen = Math.hypot(hw, ridgeY - eaveTipY);

    // Top slopes with slope-aligned UVs (U along eave Z, V along slope)
    this.addQuad(
      [x0, eaveTipY + thick, z1],
      [cx, ridgeY + thick, z1],
      [cx, ridgeY + thick, z0],
      [x0, eaveTipY + thick, z0],
      [[0, 0], [0, slopeLen], [lenZ, slopeLen], [lenZ, 0]]
    );
    this.addQuad(
      [cx, ridgeY + thick, z1],
      [x1, eaveTipY + thick, z1],
      [x1, eaveTipY + thick, z0],
      [cx, ridgeY + thick, z0],
      [[0, slopeLen], [0, 0], [lenZ, 0], [lenZ, slopeLen]]
    );

    // Underside slopes (vaulted ceiling inside Pièce de vie -> plaster/wood soffit)
    const under = undersideBuilder ?? this;
    under.addQuad([x0, eaveTipY, z0], [cx, ridgeY, z0], [cx, ridgeY, z1], [x0, eaveTipY, z1]);
    under.addQuad([cx, ridgeY, z0], [x1, eaveTipY, z0], [x1, eaveTipY, z1], [cx, ridgeY, z1]);

    // Eave fascia + gable verge fascia
    this.addQuad([x0, eaveTipY, z1], [x0, eaveTipY + thick, z1], [x0, eaveTipY + thick, z0], [x0, eaveTipY, z0]);
    this.addQuad([x1, eaveTipY, z0], [x1, eaveTipY + thick, z0], [x1, eaveTipY + thick, z1], [x1, eaveTipY, z1]);
    // Front & back gable bargeboards
    this.addQuad([x0, eaveTipY, z1], [cx, ridgeY, z1], [cx, ridgeY + thick, z1], [x0, eaveTipY + thick, z1]);
    this.addQuad([cx, ridgeY, z1], [x1, eaveTipY, z1], [x1, eaveTipY + thick, z1], [cx, ridgeY + thick, z1]);
    this.addQuad([cx, ridgeY, z0], [x0, eaveTipY, z0], [x0, eaveTipY + thick, z0], [cx, ridgeY + thick, z0]);
    this.addQuad([x1, eaveTipY, z0], [cx, ridgeY, z0], [cx, ridgeY + thick, z0], [x1, eaveTipY + thick, z0]);

    // Terracotta ridge cap tile beam along Z
    const cap = ridgeCapBuilder ?? this;
    cap.addBox(cx, ridgeY + thick + 0.05, cz, 0.24, 0.12, lenZ + 0.04);
  }

  // Gable end triangles (wall infill from eaveY to ridgeY at z = zPos, tucked 2cm into roof slab for airtight seal)
  addGableTriangle(cx, zPos, w, eaveY, ridgeY, thickness) {
    const hw = w / 2;
    const zA = zPos - thickness / 2;
    const zB = zPos + thickness / 2;
    const yBase = eaveY - 0.01;
    const yTop = ridgeY + 0.03;
    this.addTri([cx - hw, yBase, zB], [cx + hw, yBase, zB], [cx, yTop, zB]);
    this.addTri([cx + hw, yBase, zA], [cx - hw, yBase, zA], [cx, yTop, zA]);
  }

  // Gable end triangles along Z (wall infill from eaveY to ridgeY at x = xPos, tucked 2cm into roof slab)
  addGableTriangleX(xPos, cz, d, eaveY, ridgeY, thickness) {
    const hd = d / 2;
    const xA = xPos - thickness / 2;
    const xB = xPos + thickness / 2;
    const yBase = eaveY - 0.01;
    const yTop = ridgeY + 0.03;
    // +X face
    this.addTri([xB, yBase, cz + hd], [xB, yBase, cz - hd], [xB, yTop, cz]);
    // -X face
    this.addTri([xA, yBase, cz - hd], [xA, yBase, cz + hd], [xA, yTop, cz]);
  }

  /**
   * Perpendicular gable wing roof with ridge along X, meeting a main house roof cleanly at a valley.
   * xOuter: outer gable edge (including overhang); xWall: main wall face; xValleyRidge: ridge intersection on main roof.
   */
  addPerpGableRoofAlongX({
    xOuter,
    xWall,
    xValleyRidge,
    cz,
    d,
    eaveY,
    ridgeY,
    overhangZ = 0.35,
    thick = 0.14,
    undersideBuilder = null,
    ridgeCapBuilder = null,
    mainRoof = null, // { ridgeTopY, pitch, edgeX }: main gable roof (ridge on x = 0) this roof runs into
  }) {
    const hd = d / 2 + overhangZ;
    const z0 = cz - hd;
    const z1 = cz + hd;
    const slopeZ = (ridgeY - eaveY) / (d / 2);
    const eaveTipY = eaveY - slopeZ * overhangZ;
    const slopeLen = Math.hypot(hd, ridgeY - eaveTipY);
    const under = undersideBuilder ?? this;
    const cap = ridgeCapBuilder ?? this;
    const isPlusX = xOuter > xWall;

    const xMinEave = Math.min(xOuter, xWall);
    const xMaxEave = Math.max(xOuter, xWall);
    const xMinRidge = Math.min(xOuter, xValleyRidge);
    const xMaxRidge = Math.max(xOuter, xValleyRidge);

    if (mainRoof) {
      // True valley: this roof's top surface starts where it rises above the main roof's top plane
      // (y = ridgeTopY - pitch * |x|); under the main roof's overhang (beyond its edge) it runs back to the wall face.
      const sgn = isPlusX ? 1 : -1;
      const topRidge = ridgeY + thick;
      const topEave = eaveTipY + thick;
      const valleyX = (y) => sgn * Math.max(0, (mainRoof.ridgeTopY - y) / mainRoof.pitch);
      const xVR = isPlusX ? Math.min(valleyX(topRidge), xOuter) : Math.max(valleyX(topRidge), xOuter);
      const edgeTop = mainRoof.ridgeTopY - mainRoof.pitch * mainRoof.edgeX; // main roof top at its eave edge
      for (const zs of [1, -1]) {
        const zE = cz + zs * hd;
        const pts = [
          [xOuter, topEave, zE],
          [xOuter, topRidge, cz],
          [xVR, topRidge, cz],
        ];
        if (topEave >= edgeTop) {
          pts.push([valleyX(topEave), topEave, zE]);
        } else {
          const zD = cz + zs * ((topRidge - edgeTop) / slopeZ);
          pts.push([sgn * mainRoof.edgeX, edgeTop, zD], [xWall, edgeTop, zD], [xWall, topEave, zE]);
        }
        // Fan-triangulate, oriented so the normal points up
        for (let i = 1; i < pts.length - 1; i++) {
          const a0 = pts[0], b0 = pts[i], c0 = pts[i + 1];
          const ny = (b0[2] - a0[2]) * (c0[0] - a0[0]) - (b0[0] - a0[0]) * (c0[2] - a0[2]);
          if (ny >= 0) this.addTri(a0, b0, c0);
          else this.addTri(a0, c0, b0);
        }
      }
      // Underside (soffit over the outer span only: it never enters the main house) + fascias, bargeboards, ridge cap
      under.addQuad([xMaxEave, eaveTipY, z1], [xMinEave, eaveTipY, z1], [xMinEave, ridgeY, cz], [xMaxEave, ridgeY, cz]);
      under.addQuad([xMinEave, eaveTipY, z0], [xMaxEave, eaveTipY, z0], [xMaxEave, ridgeY, cz], [xMinEave, ridgeY, cz]);
      // Valley infill (16/12, "covered terrace is open"): where this roof's underside is higher than the main roof's
      // top at the wall face, the soffit continues inwards over the main tiles until it meets them, so you no longer
      // see sky between the two roofs from below. It stays above the main roof top, so it never enters the house.
      const yWallTop = mainRoof.ridgeTopY - mainRoof.pitch * Math.abs(xWall);
      if (ridgeY > yWallTop + 0.01) {
        const zOff = (ridgeY - yWallTop) / slopeZ;
        const xMeet = sgn * Math.max(0, (mainRoof.ridgeTopY - ridgeY) / mainRoof.pitch);
        if (isPlusX) {
          under.addTri([xWall, yWallTop, cz + zOff], [xMeet, ridgeY, cz], [xWall, ridgeY, cz]);
          under.addTri([xWall, yWallTop, cz - zOff], [xWall, ridgeY, cz], [xMeet, ridgeY, cz]);
        } else {
          under.addTri([xWall, yWallTop, cz + zOff], [xWall, ridgeY, cz], [xMeet, ridgeY, cz]);
          under.addTri([xWall, yWallTop, cz - zOff], [xMeet, ridgeY, cz], [xWall, ridgeY, cz]);
        }
      }
      this.addQuad([xMinEave, eaveTipY, z1], [xMaxEave, eaveTipY, z1], [xMaxEave, eaveTipY + thick, z1], [xMinEave, eaveTipY + thick, z1]);
      this.addQuad([xMaxEave, eaveTipY, z0], [xMinEave, eaveTipY, z0], [xMinEave, eaveTipY + thick, z0], [xMaxEave, eaveTipY + thick, z0]);
      if (isPlusX) {
        this.addQuad([xOuter, eaveTipY, z1], [xOuter, ridgeY, cz], [xOuter, ridgeY + thick, cz], [xOuter, eaveTipY + thick, z1]);
        this.addQuad([xOuter, ridgeY, cz], [xOuter, eaveTipY, z0], [xOuter, eaveTipY + thick, z0], [xOuter, ridgeY + thick, cz]);
      } else {
        this.addQuad([xOuter, eaveTipY, z0], [xOuter, ridgeY, cz], [xOuter, ridgeY + thick, cz], [xOuter, eaveTipY + thick, z0]);
        this.addQuad([xOuter, ridgeY, cz], [xOuter, eaveTipY, z1], [xOuter, eaveTipY + thick, z1], [xOuter, ridgeY + thick, cz]);
      }
      // Ridge cap runs on until its top meets the main roof plane, so its end tucks under the main tiles.
      const xCap = sgn * Math.max(0, (mainRoof.ridgeTopY - (topRidge + 0.11)) / mainRoof.pitch);
      const rMin = Math.min(xOuter, xCap), rMax = Math.max(xOuter, xCap);
      cap.addBox((rMin + rMax) / 2, ridgeY + thick + 0.05, cz, rMax - rMin + 0.04, 0.12, 0.24);
      return;
    }

    // +Z top slope (normal +Y, +Z) with slope-aligned terracotta UVs
    const pZ_leftEave = isPlusX ? xWall : xOuter;
    const pZ_rightEave = isPlusX ? xOuter : xWall;
    const pZ_rightRidge = isPlusX ? xOuter : xValleyRidge;
    const pZ_leftRidge = isPlusX ? xValleyRidge : xOuter;
    this.addQuad(
      [pZ_leftEave, eaveTipY + thick, z1],
      [pZ_rightEave, eaveTipY + thick, z1],
      [pZ_rightRidge, ridgeY + thick, cz],
      [pZ_leftRidge, ridgeY + thick, cz],
      [
        [pZ_leftEave - xMinRidge, 0],
        [pZ_rightEave - xMinRidge, 0],
        [pZ_rightRidge - xMinRidge, slopeLen],
        [pZ_leftRidge - xMinRidge, slopeLen],
      ]
    );

    // -Z top slope (normal +Y, -Z) with slope-aligned terracotta UVs
    this.addQuad(
      [pZ_rightEave, eaveTipY + thick, z0],
      [pZ_leftEave, eaveTipY + thick, z0],
      [pZ_leftRidge, ridgeY + thick, cz],
      [pZ_rightRidge, ridgeY + thick, cz],
      [
        [xMaxRidge - pZ_rightEave, 0],
        [xMaxRidge - pZ_leftEave, 0],
        [xMaxRidge - pZ_leftRidge, slopeLen],
        [xMaxRidge - pZ_rightRidge, slopeLen],
      ]
    );

    // Underside soffit: rectangular outer span (xMinEave..xMaxEave) + triangular valley extension back into
    // the mid-plane of the main roof slab so looking up from below (e.g. House 9's covered terrace) is 100%
    // closed against the main roof tiles without poking through the interior cathedral ceiling underneath.
    under.addQuad([xMaxEave, eaveTipY, z1], [xMinEave, eaveTipY, z1], [xMinEave, ridgeY, cz], [xMaxEave, ridgeY, cz]);
    under.addQuad([xMinEave, eaveTipY, z0], [xMaxEave, eaveTipY, z0], [xMaxEave, ridgeY, cz], [xMinEave, ridgeY, cz]);

    const valleySpan = Math.abs(xValleyRidge - xWall);
    if (valleySpan > 0.05) {
      // Shift ridge tip slightly toward xWall so the valley line rides inside the main roof's ~16 cm thickness
      // (~8 cm above the interior ceiling underside and ~8 cm below the exterior terracotta tiles).
      const valleyInset = Math.min(valleySpan * 0.25, 0.18);
      const xValleyUnder = isPlusX ? xValleyRidge + valleyInset : xValleyRidge - valleyInset;
      const yJoin = Math.min(ridgeY - 0.05, eaveY + 0.06);
      const zJoinOff = (ridgeY - yJoin) / slopeZ;
      if (isPlusX) {
        under.addTri([xWall, yJoin, cz + zJoinOff], [xValleyUnder, ridgeY, cz], [xWall, ridgeY, cz]);
        under.addTri([xWall, yJoin, cz - zJoinOff], [xWall, ridgeY, cz], [xValleyUnder, ridgeY, cz]);
      } else {
        under.addTri([xWall, yJoin, cz + zJoinOff], [xWall, ridgeY, cz], [xValleyUnder, ridgeY, cz]);
        under.addTri([xWall, yJoin, cz - zJoinOff], [xValleyUnder, ridgeY, cz], [xWall, ridgeY, cz]);
      }
    }

    // Eave fascias along +Z and -Z
    this.addQuad([xMinEave, eaveTipY, z1], [xMaxEave, eaveTipY, z1], [xMaxEave, eaveTipY + thick, z1], [xMinEave, eaveTipY + thick, z1]);
    this.addQuad([xMaxEave, eaveTipY, z0], [xMinEave, eaveTipY, z0], [xMinEave, eaveTipY + thick, z0], [xMaxEave, eaveTipY + thick, z0]);

    // Outer gable bargeboards at xOuter
    if (isPlusX) {
      this.addQuad([xOuter, eaveTipY, z1], [xOuter, ridgeY, cz], [xOuter, ridgeY + thick, cz], [xOuter, eaveTipY + thick, z1]);
      this.addQuad([xOuter, ridgeY, cz], [xOuter, eaveTipY, z0], [xOuter, eaveTipY + thick, z0], [xOuter, ridgeY + thick, cz]);
    } else {
      this.addQuad([xOuter, eaveTipY, z0], [xOuter, ridgeY, cz], [xOuter, ridgeY + thick, cz], [xOuter, eaveTipY + thick, z0]);
      this.addQuad([xOuter, ridgeY, cz], [xOuter, eaveTipY, z1], [xOuter, eaveTipY + thick, z1], [xOuter, ridgeY + thick, cz]);
    }

    // Terracotta ridge cap tile beam along X
    const ridgeLen = xMaxRidge - xMinRidge;
    cap.addBox((xMinRidge + xMaxRidge) / 2, ridgeY + thick + 0.05, cz, ridgeLen + 0.04, 0.12, 0.24);
  }

  /**
   * 33% pitched hip roof (ridge along X, spans W along X and D along Z)
   * with slope-aligned UVs for terracotta tile courses & hip ridge caps.
   */
  addHipRoof(cx, cz, w, d, eaveY, pitch, overhang = 0.5, thick = 0.18, soffitBuilder = null) {
    const hw = w / 2 + overhang;
    const hd = d / 2 + overhang;
    const rise = hd * pitch;
    const ridgeY = eaveY + rise;
    const ridgeHalf = Math.max(0.2, hw - hd);
    const x0 = cx - hw, x1 = cx + hw;
    const z0 = cz - hd, z1 = cz + hd;
    const rx0 = cx - ridgeHalf, rx1 = cx + ridgeHalf;
    const slopeLen = Math.hypot(hd, rise);

    // Top 4 planes with slope-aligned UVs (U horizontal along eave, V up the slope)
    this.addQuad(
      [x0, eaveY + thick, z1],
      [x1, eaveY + thick, z1],
      [rx1, ridgeY + thick, cz],
      [rx0, ridgeY + thick, cz],
      [[0, 0], [x1 - x0, 0], [rx1 - x0, slopeLen], [rx0 - x0, slopeLen]]
    );
    this.addQuad(
      [x1, eaveY + thick, z0],
      [x0, eaveY + thick, z0],
      [rx0, ridgeY + thick, cz],
      [rx1, ridgeY + thick, cz],
      [[0, 0], [x1 - x0, 0], [x1 - rx0, slopeLen], [x1 - rx1, slopeLen]]
    );
    this.addTri(
      [x0, eaveY + thick, z0],
      [x0, eaveY + thick, z1],
      [rx0, ridgeY + thick, cz],
      [[0, 0], [z1 - z0, 0], [hd, slopeLen]]
    );
    this.addTri(
      [x1, eaveY + thick, z1],
      [x1, eaveY + thick, z0],
      [rx1, ridgeY + thick, cz],
      [[0, 0], [z1 - z0, 0], [hd, slopeLen]]
    );

    // Ridge & 4 hip cap tiles
    this.addBox(cx, ridgeY + thick + 0.05, cz, ridgeHalf * 2 + 0.2, 0.12, 0.24);
    this.addSlopedBeam([x0, eaveY + thick + 0.04, z1], [rx0, ridgeY + thick + 0.05, cz], 0.2, 0.1);
    this.addSlopedBeam([x1, eaveY + thick + 0.04, z1], [rx1, ridgeY + thick + 0.05, cz], 0.2, 0.1);
    this.addSlopedBeam([x0, eaveY + thick + 0.04, z0], [rx0, ridgeY + thick + 0.05, cz], 0.2, 0.1);
    this.addSlopedBeam([x1, eaveY + thick + 0.04, z0], [rx1, ridgeY + thick + 0.05, cz], 0.2, 0.1);

    // Flat ceiling soffit underside (terrace ceiling + eaves)
    const soffit = soffitBuilder ?? this;
    soffit.addQuad([x0, eaveY, z0], [x1, eaveY, z0], [x1, eaveY, z1], [x0, eaveY, z1]);

    // Perimeter fascia
    this.addQuad([x0, eaveY, z1], [x1, eaveY, z1], [x1, eaveY + thick, z1], [x0, eaveY + thick, z1]);
    this.addQuad([x1, eaveY, z0], [x0, eaveY, z0], [x0, eaveY + thick, z0], [x1, eaveY + thick, z0]);
    this.addQuad([x0, eaveY, z0], [x0, eaveY, z1], [x0, eaveY + thick, z1], [x0, eaveY + thick, z0]);
    this.addQuad([x1, eaveY, z1], [x1, eaveY, z0], [x1, eaveY + thick, z0], [x1, eaveY + thick, z1]);
  }
}

/**
 * Openable window leaves (sashes). addWallWithOpenings pushes one entry per leaf of an opening that has
 * `leaves` in the house JSON; attachWindowLeaves writes them as their own nodes so Scene3D can open them.
 * Reset per house build.
 */
let windowLeafSink = [];

function offsetBuilder(builder, [px, py, pz]) {
  const out = new MeshBuilder();
  out.positions = builder.positions.map((v, i) => v - (i % 3 === 0 ? px : i % 3 === 1 ? py : pz));
  out.normals = builder.normals;
  out.uvs = builder.uvs;
  out.indices = builder.indices;
  return out;
}

function primitiveFor(doc, buffer, name, builder, mat) {
  const posAcc = doc.createAccessor(`${name}_pos`).setType('VEC3').setArray(new Float32Array(builder.positions)).setBuffer(buffer);
  const normAcc = doc.createAccessor(`${name}_norm`).setType('VEC3').setArray(new Float32Array(builder.normals)).setBuffer(buffer);
  const uvAcc = doc.createAccessor(`${name}_uv`).setType('VEC2').setArray(new Float32Array(builder.uvs)).setBuffer(buffer);
  const idxAcc = doc.createAccessor(`${name}_idx`).setType('SCALAR').setArray(new Uint32Array(builder.indices)).setBuffer(buffer);
  return doc.createPrimitive()
    .setAttribute('POSITION', posAcc)
    .setAttribute('NORMAL', normAcc)
    .setAttribute('TEXCOORD_0', uvAcc)
    .setIndices(idxAcc)
    .setMaterial(mat);
}

/**
 * Each leaf = node `window_leaf_<id>` at its tilt pivot (bottom rail, inner face) carrying extras.windowLeaf,
 * → child turn node at the hinge line → frame mesh (role 'frame') + glass mesh (role 'glass').
 * Scene3D (WindowLeaves) rotates / slides these; the GLB pose is "closed".
 */
function attachWindowLeaves(doc, scene, buffer, leaves, { frameColor, frameRoughness = 0.55, frameMetalness = 0.04 }) {
  if (leaves.length === 0) return;
  const frameMat = doc.createMaterial('window_leaf_frame')
    .setBaseColorFactor([...hexToRgb(frameColor), 1])
    .setRoughnessFactor(frameRoughness)
    .setMetallicFactor(frameMetalness);
  const glassMat = doc.createMaterial('window_leaf_glass')
    .setBaseColorFactor([...hexToRgb('#9ec5d6'), 0.30])
    .setRoughnessFactor(0.08)
    .setMetallicFactor(0.15)
    .setAlphaMode('BLEND');
  for (const leaf of leaves) {
    const tiltNode = doc.createNode(`window_leaf_${leaf.id}`).setTranslation(leaf.tiltPivot).setExtras({ windowLeaf: leaf.motion });
    const rel = [0, 1, 2].map((i) => leaf.turnPivot[i] - leaf.tiltPivot[i]);
    const turnNode = doc.createNode(`window_leaf_${leaf.id}_turn`).setTranslation(rel);
    tiltNode.addChild(turnNode);
    const parts = [
      ['frame', leaf.frame, frameMat],
      ['glass', leaf.glass, glassMat],
    ];
    for (const [role, builder, mat] of parts) {
      if (builder.indices.length === 0) continue;
      const local = offsetBuilder(builder, leaf.turnPivot);
      const mesh = doc.createMesh(`window_leaf_${role}`).addPrimitive(primitiveFor(doc, buffer, `wl_${leaf.id}_${role}`, local, mat));
      turnNode.addChild(doc.createNode(`window_leaf_${leaf.id}_${role}`).setMesh(mesh).setExtras({ role }));
    }
    scene.addChild(tiltNode);
  }
}

function attachMesh(doc, scene, buffer, name, builder, { color, roughness = 0.85, metalness = 0.05, alpha = 1.0 }) {
  if (builder.indices.length === 0) return;
  const mat = doc.createMaterial(name)
    .setBaseColorFactor([...hexToRgb(color), alpha])
    .setRoughnessFactor(roughness)
    .setMetallicFactor(metalness);
  if (alpha < 1.0) mat.setAlphaMode('BLEND');

  const posAcc = doc.createAccessor(`${name}_pos`).setType('VEC3').setArray(new Float32Array(builder.positions)).setBuffer(buffer);
  const normAcc = doc.createAccessor(`${name}_norm`).setType('VEC3').setArray(new Float32Array(builder.normals)).setBuffer(buffer);
  const uvAcc = doc.createAccessor(`${name}_uv`).setType('VEC2').setArray(new Float32Array(builder.uvs)).setBuffer(buffer);
  const idxAcc = doc.createAccessor(`${name}_idx`).setType('SCALAR').setArray(new Uint32Array(builder.indices)).setBuffer(buffer);

  const prim = doc.createPrimitive()
    .setAttribute('POSITION', posAcc)
    .setAttribute('NORMAL', normAcc)
    .setAttribute('TEXCOORD_0', uvAcc)
    .setIndices(idxAcc)
    .setMaterial(mat);
  const mesh = doc.createMesh(name).addPrimitive(prim);
  const node = doc.createNode(name).setMesh(mesh);
  scene.addChild(node);
}

/**
 * Realistic outdoor heat pump (PAC / M.E.A.) condenser unit mounted against an X-facing wall.
 * facingSignX: -1 if unit front grille faces -X (against a wall on its +X side), +1 if facing +X.
 */
function addHeatPumpUnit(housingBuilder, darkBuilder, cx, baseY, cz, facingSignX) {
  const depthX = 0.34;
  const widthZ = 0.82;
  const bodyH = 0.78;
  const footH = 0.06;
  const bodyCy = baseY + footH + bodyH / 2;

  // Two dark rubber anti-vibration feet
  darkBuilder.addBox(cx, baseY + footH / 2, cz - widthZ * 0.34, depthX + 0.04, footH, 0.08);
  darkBuilder.addBox(cx, baseY + footH / 2, cz + widthZ * 0.34, depthX + 0.04, footH, 0.08);

  // Main light-grey powder-coated metal housing + top overhang lid
  housingBuilder.addBox(cx, bodyCy, cz, depthX, bodyH, widthZ);
  housingBuilder.addBox(cx, baseY + footH + bodyH + 0.015, cz, depthX + 0.02, 0.03, widthZ + 0.02);

  // Dark circular fan grille on the front face (offset slightly toward -Z like real split PAC units)
  const faceX = cx + facingSignX * (depthX / 2 + 0.008);
  const fanCz = cz - 0.10;
  const fanCy = bodyCy + 0.02;
  const fanR = 0.25;
  // Dark recessed circular fan well (12-sided polygon approximated by cross-bars + octagonal ring)
  const segs = 12;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const z0 = fanCz + Math.cos(a0) * fanR;
    const y0 = fanCy + Math.sin(a0) * fanR;
    const z1 = fanCz + Math.cos(a1) * fanR;
    const y1 = fanCy + Math.sin(a1) * fanR;
    // Fan shroud ring segment
    darkBuilder.addSlopedBeam([faceX, y0, z0], [faceX, y1, z1], 0.028, 0.028);
    // Dark fan well disc wedge
    if (facingSignX > 0) {
      darkBuilder.addTri([faceX - 0.004, fanCy, fanCz], [faceX - 0.004, y0, z0], [faceX - 0.004, y1, z1]);
    } else {
      darkBuilder.addTri([faceX + 0.004, fanCy, fanCz], [faceX + 0.004, y1, z1], [faceX + 0.004, y0, z0]);
    }
  }
  // Horizontal protective grille slats across the fan circle
  for (const dy of [-0.16, -0.08, 0.0, 0.08, 0.16]) {
    const halfChord = Math.sqrt(Math.max(0.01, fanR * fanR - dy * dy));
    darkBuilder.addBox(faceX + facingSignX * 0.008, fanCy + dy, fanCz, 0.014, 0.012, halfChord * 2);
  }
  // Right-side service panel louvered vents (vertical stack)
  const louverCz = cz + 0.27;
  for (let i = 0; i < 6; i++) {
    const ly = baseY + footH + 0.14 + i * 0.085;
    darkBuilder.addBox(faceX, ly, louverCz, 0.016, 0.024, 0.18);
  }
  // Back intake coil grille + refrigerant conduit stub into wall
  const backX = cx - facingSignX * (depthX / 2 + 0.006);
  darkBuilder.addBox(backX, bodyCy, cz, 0.012, bodyH - 0.10, widthZ - 0.10);
  darkBuilder.addBox(cx - facingSignX * (depthX / 2 + 0.08), baseY + footH + 0.16, cz + 0.30, 0.16, 0.06, 0.06);
}

/**
 * Standard 1000L IBC rainwater tote (exact 1.00m × 1.00m × 1.00m cube)
 * with dark HDPE/composite pallet, translucent milky-white HDPE tank bladder,
 * galvanized tubular steel cage, top DN150 screw cap, and bottom drain valve.
 */
function addIbcTank(tankBuilder, cageBuilder, darkBuilder, cx, baseY, cz, valveFacingSignX = 1) {
  const wX = 1.00;
  const dZ = 1.00;
  const palletH = 0.12;
  const tankH = 0.88;
  const tankW = wX - 0.06;
  const tankD = dZ - 0.06;

  // Base pallet (bottom runners + corner blocks + top deck)
  darkBuilder.addBox(cx, baseY + palletH - 0.018, cz, wX, 0.036, dZ);
  for (const ox of [-wX / 2 + 0.07, 0, wX / 2 - 0.07]) {
    darkBuilder.addBox(cx + ox, baseY + 0.014, cz, 0.10, 0.028, dZ);
    for (const oz of [-dZ / 2 + 0.07, 0, dZ / 2 - 0.07]) {
      darkBuilder.addBox(cx + ox, baseY + 0.06, cz + oz, 0.10, 0.075, 0.10);
    }
  }

  // Translucent milky-white HDPE inner tank bladder
  const tankBaseY = baseY + palletH;
  tankBuilder.addBox(cx, tankBaseY + tankH / 2, cz, tankW, tankH, tankD);

  // Galvanized tubular steel cage (4 horizontal rings + vertical perimeter bars + 2 top tie bars)
  const bar = 0.020;
  const hx = wX / 2 - 0.01;
  const hz = dZ / 2 - 0.01;
  for (const ry of [0.05, 0.31, 0.57, 0.83]) {
    const y = tankBaseY + ry;
    cageBuilder.addBox(cx, y, cz - hz, wX, bar, bar);
    cageBuilder.addBox(cx, y, cz + hz, wX, bar, bar);
    cageBuilder.addBox(cx - hx, y, cz, bar, bar, dZ);
    cageBuilder.addBox(cx + hx, y, cz, bar, bar, dZ);
  }
  const vMidY = tankBaseY + tankH / 2;
  for (const vx of [-hx, -hx * 0.5, 0, hx * 0.5, hx]) {
    cageBuilder.addBox(cx + vx, vMidY, cz - hz, bar, tankH, bar);
    cageBuilder.addBox(cx + vx, vMidY, cz + hz, bar, tankH, bar);
  }
  for (const vz of [-hz * 0.5, 0, hz * 0.5]) {
    cageBuilder.addBox(cx - hx, vMidY, cz + vz, bar, tankH, bar);
    cageBuilder.addBox(cx + hx, vMidY, cz + vz, bar, tankH, bar);
  }
  // Two top galvanized tie-bars + front metallic label plate
  for (const vz of [-0.24, 0.24]) {
    cageBuilder.addBox(cx, tankBaseY + tankH + 0.01, cz + vz, wX, bar, bar);
  }
  cageBuilder.addBox(cx + valveFacingSignX * (hx + 0.004), tankBaseY + 0.57, cz, 0.008, 0.22, 0.36);

  // Top black DN150 screw fill cap
  darkBuilder.addBox(cx, tankBaseY + tankH + 0.03, cz, 0.18, 0.06, 0.18);
  // Bottom front butterfly drain valve / outlet spout
  darkBuilder.addBox(cx + valveFacingSignX * (hx + 0.05), tankBaseY + 0.08, cz, 0.13, 0.08, 0.08);
  darkBuilder.addBox(cx + valveFacingSignX * (hx + 0.07), tankBaseY + 0.13, cz, 0.03, 0.05, 0.11);
}

async function buildHouse9() {
  const h9 = JSON.parse(await fs.readFile('data/site/house9.json', 'utf8'));
  const { mainWidth: W, mainDepth: D, wallHeight: H, wallThickness: T, atelier, terrace } = h9.dimensions;
  // Main roof from the permit (33 %, ridge +4.70, égout +2.90) and the roof build-up: RH = underside at the ridge,
  // HE = underside where the roof crosses the outer wall face. H stays the 2.50 m interior wall / flat ceiling height.
  const roofGeo = house9MainRoof(h9.dimensions);
  const RH = roofGeo.ridgeUnderY;
  const HE = roofGeo.eaveUnderY;
  const m = h9.materials;

  const wallsExt = new MeshBuilder();
  const wallsAtelier = new MeshBuilder();
  const wallsInt = new MeshBuilder();
  const woodAccent = new MeshBuilder();
  const floors = new MeshBuilder();
  const floorsTile = new MeshBuilder();
  const deck = new MeshBuilder();
  const ceilings = new MeshBuilder();
  const trusses = new MeshBuilder();
  const roof = new MeshBuilder();
  const joinery = new MeshBuilder();
  const doors = new MeshBuilder();
  const glass = new MeshBuilder();
  const hvacHousing = new MeshBuilder();
  const hvacDark = new MeshBuilder();
  const flue = new MeshBuilder();
  const gtlBody = new MeshBuilder();
  const gtlLabel = new MeshBuilder();
  const chimney = new MeshBuilder();
  const ibcTank = new MeshBuilder();
  const ibcCage = new MeshBuilder();
  const wallsOsb = new MeshBuilder();
  const garageFrame = new MeshBuilder();
  const doorFrameOak = new MeshBuilder(); // interior door frames: oak, like the solid oak leaves (Menno 18/12)

  const innerMinX = -W / 2 + T; // -4.575
  const innerMaxX = W / 2 - T;  // +4.575
  const innerMinZ = -D / 2 + T; // -6.80
  const innerMaxZ = D / 2 - T;  // +6.80

  // Foundation plinth (extends 1.2m below y=0 so sloped terrain never exposes gaps)
  wallsAtelier.addBox(0, -0.6, 0, W + 0.06, 1.2, D + 0.06);
  wallsAtelier.addBox(-W / 2 - atelier.width / 2, -0.6, atelier.offsetZ, atelier.width + 0.04, 1.2, atelier.depth + 0.04);

  // Interior oak floor slab (main habitable areas)
  floors.addBox(0, 0.02, 0, W - 0.1, 0.04, D - 0.1);
  // Wet-room & utility ceramic/stone tiles (slightly proud at y=0.042 to avoid z-fighting)
  const addTileZone = (x0, z0, x1, z1) => {
    floorsTile.addBox((x0 + x1) / 2, 0.022, (z0 + z1) / 2, x1 - x0, 0.042, z1 - z0);
  };
  for (const r of h9.rooms.filter((rm) => rm.id === 'sde1' || rm.id === 'wc')) {
    addTileZone(r.bounds[0], r.bounds[1], r.bounds[2], r.bounds[3]); // wet rooms (EXE-3 interior faces)
  }
  // Atelier concrete/tile floor (open kitchen shares warm oak floor with Pièce de vie)
  floorsTile.addBox(-W / 2 - atelier.width / 2, 0.02, atelier.offsetZ, atelier.width - 0.1, 0.04, atelier.depth - 0.1);

  // Exterior walls of main block with detailed openings (including 3-panel 4.20m slider on East & Kitchen->Atelier door on West!)
  const opsBy = (w) => h9.openings.filter((o) => o.wall === w);

  wallsExt.addWallWithOpenings({
    axis: 'z', fixedCoord: W / 2 - T / 2, minC: -D / 2, maxC: D / 2,
    height: HE, thickness: T, openings: opsBy('east'), // wall plate meets the roof underside
    glassBuilder: glass, frameBuilder: joinery, exteriorSign: 1,
    interiorLinerBuilder: wallsInt,
  });
  wallsExt.addWallWithOpenings({
    axis: 'z', fixedCoord: -W / 2 + T / 2, minC: -D / 2, maxC: D / 2,
    height: HE, thickness: T, openings: opsBy('west'), // wall plate meets the roof underside
    glassBuilder: glass, frameBuilder: joinery, entryFrameBuilder: doorFrameOak, exteriorSign: -1, // kitchen→garage (interior) frame oak; front door paintedFrame = blue (Menno 18/12)
    interiorLinerBuilder: wallsInt,
  });
  wallsExt.addWallWithOpenings({
    axis: 'x', fixedCoord: -D / 2 + T / 2, minC: -W / 2, maxC: W / 2,
    height: HE, thickness: T, openings: opsBy('north'), // wall plate meets the roof underside
    glassBuilder: glass, frameBuilder: joinery, exteriorSign: -1,
    interiorLinerBuilder: wallsInt,
  });
  wallsExt.addWallWithOpenings({
    axis: 'x', fixedCoord: D / 2 - T / 2, minC: -W / 2, maxC: W / 2,
    height: HE, thickness: T, openings: opsBy('south'), // wall plate meets the roof underside
    glassBuilder: glass, frameBuilder: joinery, exteriorSign: 1,
    interiorLinerBuilder: wallsInt,
  });

  // Gable end walls (north & south) + airtight white plasterboard interior gable liners matching the exact roof underside slope
  const mainSlope = roofGeo.pitch;
  const roofUnderY = (x) => RH - Math.abs(x) * mainSlope;
  const addAirtightGableWall = (zPos, thick) => {
    const zF = zPos + thick / 2;
    const zB = zPos - thick / 2;
    const yEdge = roofUnderY(innerMaxX) + 0.04;
    const yPeak = RH + 0.04;
    const yBot = H - 0.01;
    // West half (innerMinX .. 0) & East half (0 .. innerMaxX), both front (+Z) and back (-Z) faces
    wallsInt.addQuad([innerMinX, yBot, zF], [0, yBot, zF], [0, yPeak, zF], [innerMinX, yEdge, zF]);
    wallsInt.addQuad([0, yBot, zF], [innerMaxX, yBot, zF], [innerMaxX, yEdge, zF], [0, yPeak, zF]);
    wallsInt.addQuad([0, yBot, zB], [innerMinX, yBot, zB], [innerMinX, yEdge, zB], [0, yPeak, zB]);
    wallsInt.addQuad([innerMaxX, yBot, zB], [0, yBot, zB], [0, yPeak, zB], [innerMaxX, yEdge, zB]);
  };
  wallsExt.addGableTriangle(0, -D / 2 + T / 2, W, HE, RH, T);
  wallsExt.addGableTriangle(0, D / 2 - T / 2, W, HE, RH, T);
  addAirtightGableWall(-D / 2 + T + 0.008, 0.016);

  // Interior gable wall above the thick living/sleeping partition (EXE-3: z = -0.843 .. -0.525)
  const h9WallById = (id) => {
    const w = h9.interiorWalls.find((x) => x.id === id);
    if (!w) throw new Error(`house9.json interiorWalls has no wall with id "${id}"`);
    return w;
  };
  const livingPart = h9WallById('living-sleeping');
  addAirtightGableWall(livingPart.fixedCoord, livingPart.thickness);

  // --- Walkable Interior Partitions (all 2.50m tall in flat-ceiling zones; Kitchen is 100% OPEN to Living!) ---
  // Note: doorLeafBuilder is null because Scene3D renders interactive animated swing doors (Enter / Numpad 0).
  const flatH = 2.50;

  // Interior partitions come ONLY from house9.json `interiorWalls` (EXE-3 Plan RDC, vector-measured).
  // src/lib/wallCollision.ts reads the same list, so every visible wall collides and no invisible walls exist.
  // Door leaves are rendered interactively by Scene3D (InteractiveDoorsLayer); here we build wall + casing only.
  for (const iw of h9.interiorWalls ?? []) {
    if (iw.render === false) continue; // collision-only entry (drawn elsewhere, e.g. the wooden kitchen post)
    const wallH = iw.height ?? flatH;
    wallsInt.addPartitionWithDoors({
      axis: iw.axis,
      fixedCoord: iw.fixedCoord,
      minC: iw.minC,
      maxC: iw.maxC,
      height: wallH,
      thickness: iw.thickness,
      doors: (iw.doors ?? []).map((d) => ({
        offset: d.offset,
        width: d.width,
        height: d.height ?? 2.04,
        isOpenArch: true,
      })),
      frameBuilder: doorFrameOak, // oak, not white (Menno 18/12)
      doorLeafBuilder: null,
      baseboardBuilder: wallH >= flatH ? doors : null,
    });
    if (wallH < flatH) {
      // Low fire wall (stove): dark mineral cap
      const len = iw.maxC - iw.minC;
      const mid = (iw.minC + iw.maxC) / 2;
      if (iw.axis === 'x') hvacDark.addBox(mid, wallH + 0.01, iw.fixedCoord, len + 0.012, 0.02, iw.thickness + 0.012);
      else hvacDark.addBox(iw.fixedCoord, wallH + 0.01, mid, iw.thickness + 0.012, 0.02, len + 0.012);
    }
  }

  // 3 interior AC split units (EXE-3 "Split" symbols), all blowing towards +X:
  //   (a) Pièce de vie: on the east face of the short kitchen end wall under the beam (z -3.27 .. -2.45)
  //   (b) Bureau: above the Bureau door on the +X face of the alcove wall (x = -0.309), z 1.475 .. 2.295
  //   (c) Suite Parentale: above the Suite door on the +X face of x = 0.713, z 3.19 .. 4.00
  const kb = h9.dimensions.kitchenBeam;
  for (const [sx, sy, sz] of [
    [(() => { const ew = h9WallById('kitchen-end-wall'); return ew.fixedCoord + ew.thickness / 2 + 0.105; })(), 2.18, -2.862],
    [-0.309 + 0.105, 2.24, 1.885], // Bureau: above the Bureau door (alcove wall face x -0.309, door z 1.47 .. 2.30)
    [0.713 + 0.105, 2.24, 3.6],
  ]) {
    hvacHousing.addBox(sx, sy, sz, 0.21, 0.28, 0.82);
    hvacDark.addBox(sx + 0.106, sy - 0.08, sz, 0.012, 0.045, 0.74); // front louver vent
  }

  // Interior wood paneling accents — the ONLY 3 wood walls inside House 9 (all other interior walls are white plasterboard):
  // 1) Pièce de vie south TV/accent wall; 2) Suite Parentale south headboard wall; 3) Suite Parentale west (SDE1) wall
  // EXE-3 "parement intérieur bois" lines (3 cm proud of the plaster face):
  woodAccent.addBox((-0.472 + innerMaxX) / 2, 1.24, -0.843 - 0.015, innerMaxX + 0.472, 2.44, 0.03); // Pièce de vie south wall
  woodAccent.addBox((1.453 + innerMaxX) / 2, 1.24, innerMaxZ - 0.015, innerMaxX - 1.453, 2.44, 0.03); // Suite south (headboard) wall
  woodAccent.addBox(1.453 + 0.015, 1.24, (4.072 + innerMaxZ) / 2, 0.03, 2.44, innerMaxZ - 4.072);      // Suite west (SDE 1) wall

  // --- Decorative Ceiling Beams in Living / Dining Room (non-structural, spanning cleanly from Entrée bulkhead to east roof slope) ---
  // Kitchen beam (EXE-3 dashed beam, x = -2.349, 12 cm wide) = edge of the 2.50 m flat kitchen/Entrée ceiling.
  const entreeWallX = kb.x;
  const entreeWallThick = kb.width;
  const flatWestMaxX = kb.x + kb.width / 2; // -2.289
  const partN = livingPart.fixedCoord - livingPart.thickness / 2; // -0.843 (living face of the thick partition)
  const partS = livingPart.fixedCoord + livingPart.thickness / 2; // -0.525 (bedroom-wing face)
  for (const tz of [-5.2, -3.5, -1.8]) {
    const beamY = 3.28;
    const beamMinX = flatWestMaxX - 0.02; // tucked 2 cm into bulkhead face
    const beamMaxX = (RH - beamY) / mainSlope + 0.02; // tucked 2 cm into east cathedral slope
    trusses.addBox((beamMinX + beamMaxX) / 2, beamY, tz, beamMaxX - beamMinX, 0.13, 0.11);
  }

  // --- Exact 2.50m Flat Ceilings (Bedroom Wing, Entrée + West Kitchen Galley) & Single Straight Bulkhead ---
  // Per Plan Electrique v2 blue diagonal hatching: the tall cathedral ceiling (Plafond rampant) spans the
  // entire Pièce de vie east of the kitchen beam (x = -2.289) from the north wall to the thick partition (z = -0.843).
  // 1. Entire sleeping / office / WC / SDE1 wing (z = -0.525 .. innerMaxZ)
  ceilings.addBox(0, flatH + 0.03, (innerMaxZ + partS) / 2, W - T * 2, 0.06, innerMaxZ - partS);
  // 2. West flat-ceiling strip: Entrée + kitchen back zone (x = innerMinX .. -2.289, z = innerMinZ .. -0.843)
  ceilings.addBox(
    (innerMinX + flatWestMaxX - 0.006) / 2,
    flatH + 0.03,
    (innerMinZ + partN) / 2,
    flatWestMaxX - 0.006 - innerMinX,
    0.06,
    partN - innerMinZ
  );

  // Exposed wooden beam running N–S at x = -2.349 (z = innerMinZ .. -0.843),
  // framing the step from the vaulted ceiling (east) to the 2.50 m flat kitchen/Entrée ceiling (west).
  // Bottom at y = 2.38 m (clears the AC split top at 2.32 m by 6 cm); 12 cm wide per EXE-3.
  const sepBeamH = kb.height;
  const sepBeamY = kb.bottomY + sepBeamH / 2; // 2.48
  const sepBeamTop = sepBeamY + sepBeamH / 2; // 2.58m
  // Beam spans only the open gap between kitchen and living room: north wall -> start of the kitchen end wall
  // (kb.maxZ, Menno 16/12). It tucks 2 cm into the end wall so no two faces share a plane (that z-fighting made
  // the beam colours flicker when you moved).
  const endWall = h9WallById('kitchen-end-wall');
  trusses.addBox(entreeWallX, sepBeamY, (innerMinZ + kb.maxZ + 0.02) / 2, kb.width, sepBeamH, kb.maxZ + 0.02 - innerMinZ);

  // Straight vertical plaster bulkhead from the flat-ceiling edge up to the vaulted roof underside:
  // above the beam over the gap, above the end wall (same plane as that wall), and down to the 2.50 m ceiling
  // over the Entrée/hallway opening. Over the beam it is 6 mm thinner than the beam, so their side faces never touch.
  const bulkTop = roofUnderY(flatWestMaxX) + 0.03;
  const endWallMaxZ = endWall.maxC;
  for (const [z0, z1, bottom, bx, bt] of [
    [innerMinZ, kb.maxZ, sepBeamTop - 0.01, entreeWallX, entreeWallThick - 0.006],
    [kb.maxZ, endWallMaxZ, flatH, endWall.fixedCoord, endWall.thickness],
    [endWallMaxZ, partN, flatH, entreeWallX, entreeWallThick],
  ]) {
    if (bulkTop > bottom + 0.05 && z1 - z0 > 0.01) {
      wallsInt.addBox(bx, (bottom + bulkTop) / 2, (z0 + z1) / 2, bt, bulkTop - bottom, z1 - z0);
    }
  }

  // Main gable roof (vaulted underside goes to ceilings so it renders as bright plaster inside Pièce de vie!)
  roof.addGableRoof(0, 0, W, D, HE, RH, roofGeo.overhang, roofGeo.vThick, ceilings, roof);

  // --- Wood stove flue (Jøtul F 105 R B, top outlet Ø125 mm): from the stove collar straight up through the vaulted
  // ceiling and the roof, then a twin-wall stainless chimney with rain cap. Position follows the stove in the
  // starter layout (outlet centre 125 mm from the back of the 410 × 325 × 690 mm body, per the Jøtul manual).
  // Height: DTU 24.1 — the outlet must be ≥ 0.40 m above the ridge when within 8 m of it.
  const layouts = JSON.parse(await fs.readFile('data/site/starter-layouts.json', 'utf8'));
  const stove = layouts.houses['9'].items.find((i) => i.catalogItemId === 'wood-stove');
  if (stove) {
    const rot = stove.rotationY ?? 0;
    const back = -(stove.depthCm ?? 33) / 200 + 0.125; // stove-local z of the outlet (front = +z)
    const fx = stove.x + back * Math.sin(rot);
    const fz = stove.z + back * Math.cos(rot);
    const collarTop = (stove.y ?? 0.04) + 0.69 + 0.03;
    const ceilY = roofGeo.underY(fx);                    // vaulted ceiling underside above the flue
    const roofTopY = roofGeo.topY(fx);                   // roof top (tiles)
    const capTopY = roofGeo.ridgeTopY + 0.45;            // ≥ 0.40 m above the ridge (DTU 24.1)
    flue.addCylinder(fx, fz, 0.0625, collarTop, ceilY, 24);               // Ø125 single-wall, matte black
    flue.addCylinder(fx, fz, 0.11, ceilY - 0.012, ceilY, 24);             // ceiling finishing plate
    chimney.addCylinder(fx, fz, 0.09, roofTopY - 0.25, capTopY - 0.12, 24); // Ø180 twin-wall above the roof
    chimney.addCylinder(fx, fz, 0.12, roofTopY - 0.06, roofTopY + 0.10, 24); // flashing collar (solin) meeting the sloped tiles
    chimney.addCylinder(fx, fz, 0.17, capTopY - 0.05, capTopY - 0.02, 24); // rain cap (chapeau)
    chimney.addCylinder(fx, fz, 0.10, capTopY - 0.12, capTopY - 0.05, 24); // cap riser
  }

  // --- Atelier isolé (NW attached garage wing — vertical wood cladding matching main house!) ---
  const ax = -W / 2 - atelier.width / 2;
  const az = atelier.offsetZ;
  const atMinX = -W / 2 - atelier.width; // -11.575
  const atMaxX = -W / 2;                 // -4.895
  const atMinZ = az - atelier.depth / 2; // -7.12
  const atMaxZ = az + atelier.depth / 2; // -2.07
  // EXE-3: atelier walls are thinner than the main house walls (N/S 0.255 m, outer -X gable 0.336 m)
  const TA = atelier.wallThicknessNS ?? T;
  const TAW = atelier.wallThicknessW ?? T;
  const kitDoor = h9.openings.find((o) => o.wall === 'west' && o.sill <= 0.05 && o.offset < -3) ?? { offset: -5.52, width: 0.9 };

  // Rear (-Z) wall with 0.90x2.15m service door opening (PS-oculus — outer RAL 5015 blue perimeter frame only;
  // interactive inward-swinging 50% solid / 50% glazed door leaf is rendered by InteractiveDoorsLayer in Scene3D.tsx),
  // 1.50m from main house -X wall
  const rearDoorOffset = atMaxX - 1.50 - 0.45; // -6.845 (4.28m from outer -X corner)
  const rearWallZ = atMinZ + TA / 2;
  wallsExt.addWallWithOpenings({
    axis: 'x',
    fixedCoord: rearWallZ,
    minC: atMinX,
    maxC: atMaxX,
    height: atelier.eaveHeight,
    thickness: TA,
    openings: [{ offset: rearDoorOffset, width: 0.9, sill: 0, height: 2.15, kind: 'entry', paintedFrame: true }],
    glassBuilder: glass,
    frameBuilder: joinery,
    entryFrameBuilder: doors, // side door frame is RAL 5015 blue via paintedFrame, matching its leaf (Menno 18/12)
    exteriorSign: -1,
    interiorLinerBuilder: wallsInt,
    linerInsetMax: 0.016,
  });

  // Outer (-X) gable wall — solid vertical wood cladding outside, white plasterboard liner inside
  wallsExt.addBox(atMinX + TAW / 2, atelier.eaveHeight / 2, az, TAW, atelier.eaveHeight, atelier.depth);
  wallsExt.addGableTriangleX(atMinX + TAW / 2, az, atelier.depth, atelier.eaveHeight, atelier.ridgeHeight, TAW);
  wallsInt.addBox(atMinX + TAW + 0.008, atelier.eaveHeight / 2, az, 0.016, atelier.eaveHeight, atelier.depth - TA * 2);

  // Shared (+X) Atelier interior wall against main house — white plasterboard liner split around Kitchen doorway (z = -5.52, w = 0.9)
  const atInZ0 = atMinZ + TA;
  const atInZ1 = atMaxZ - TA;
  const kitDoorZ0 = kitDoor.offset - kitDoor.width / 2;
  const kitDoorZ1 = kitDoor.offset + kitDoor.width / 2;
  wallsInt.addBox(atMaxX - 0.008, atelier.eaveHeight / 2, (atInZ0 + kitDoorZ0) / 2, 0.016, atelier.eaveHeight, kitDoorZ0 - atInZ0);
  wallsInt.addBox(atMaxX - 0.008, atelier.eaveHeight / 2, (kitDoorZ1 + atInZ1) / 2, 0.016, atelier.eaveHeight, atInZ1 - kitDoorZ1);
  wallsInt.addBox(atMaxX - 0.008, (2.15 + atelier.eaveHeight) / 2, kitDoor.offset, 0.016, atelier.eaveHeight - 2.15, kitDoor.width);

  // Front (+Z) wall with 2.80x2.15m custom wood double garage door opening (outer blue-grey perimeter frame only;
  // interactive outward-swinging wood/glass leaves are rendered by InteractiveDoorsLayer in Scene3D.tsx), 0.84m from outer -X corner
  const garageDoorOffset = atMinX + 0.84 + 2.80 / 2; // -9.335
  const frontWallZ = atMaxZ - TA / 2;
  wallsExt.addWallWithOpenings({
    axis: 'x',
    fixedCoord: frontWallZ,
    minC: atMinX,
    maxC: atMaxX,
    height: atelier.eaveHeight,
    thickness: TA,
    openings: [{ offset: garageDoorOffset, width: 2.8, sill: 0, height: 2.15, kind: 'entry' }],
    glassBuilder: glass,
    frameBuilder: garageFrame, // timber frame, not the blue RAL 5015 joinery (Menno 16/12)
    exteriorSign: 1,
    interiorLinerBuilder: wallsInt,
    linerInsetMax: 0.016,
  });

  // White GTL electrical / fuse-box pillar against south interior wall, just east of double garage doors
  // (where mains electricity, circuit breakers & telecom arrive per IKEA 3D plan & Plan Electrique v2)
  const gtlX = -7.20;
  const gtlW = 0.60;
  const gtlD = 0.28;
  const gtlH = 2.20;
  const gtlZ = atMaxZ - TA - 0.016 - gtlD / 2; // flush against south plasterboard liner (-2.406)
  // Own light-grey enclosure finish (was the wall plaster material, so it blended into the wall), with the two
  // doors drawn on its north face: electrical panel (top) and telecom / comms (bottom).
  gtlBody.addBox(gtlX, 0.04 + gtlH / 2, gtlZ, gtlW, gtlH, gtlD);
  const gF = gtlZ - gtlD / 2;          // front face (faces -Z, into the Atelier)
  const seam = 0.008, seamD = 0.004;
  const gx0 = gtlX - gtlW / 2 + 0.03, gx1 = gtlX + gtlW / 2 - 0.03;
  const doorsY = [[0.12, 1.16], [1.22, 2.18]];
  for (const [y0, y1] of doorsY) {
    hvacDark.addBox(gtlX, y0, gF - seamD / 2, gx1 - gx0, seam, seamD);       // bottom seam
    hvacDark.addBox(gtlX, y1, gF - seamD / 2, gx1 - gx0, seam, seamD);       // top seam
    hvacDark.addBox(gx0, (y0 + y1) / 2, gF - seamD / 2, seam, y1 - y0, seamD); // hinge-side seam
    hvacDark.addBox(gx1, (y0 + y1) / 2, gF - seamD / 2, seam, y1 - y0, seamD); // latch-side seam
    hvacDark.addBox(gx1 - 0.04, (y0 + y1) / 2, gF - 0.012, 0.016, 0.12, 0.024); // handle
  }
  // Smoked window in the panel door showing 4 rows of DIN-rail breakers
  hvacDark.addBox(gtlX - 0.02, 1.74, gF - 0.002, 0.40, 0.66, 0.004);
  for (const ry of [1.50, 1.66, 1.82, 1.98]) {
    for (let i = 0; i < 11; i++) gtlBody.addBox(gtlX - 0.20 + 0.018 + i * 0.0335, ry, gF - 0.006, 0.028, 0.085, 0.006);
  }
  // Yellow electrical hazard label on the panel door
  gtlLabel.addBox(gtlX - 0.02, 1.33, gF - 0.003, 0.09, 0.08, 0.004);

  // Atelier ceiling & perpendicular gabled roof (ridge along X, outer gable at -X, exact valley at main roof)
  ceilings.addBox(ax + (TAW - 0.0) / 2, atelier.eaveHeight + 0.03, az, atelier.width - TAW, 0.06, atelier.depth - TA * 2);
  const atValleyX = -W / 2 + Math.max(0, (atelier.ridgeHeight - HE) / mainSlope);
  roof.addPerpGableRoofAlongX({
    xOuter: atMinX - 0.35,
    xWall: -W / 2,
    xValleyRidge: atValleyX,
    cz: az,
    d: atelier.depth,
    eaveY: atelier.eaveHeight,
    ridgeY: atelier.ridgeHeight,
    overhangZ: 0.35,
    thick: 0.14,
    undersideBuilder: ceilings,
    ridgeCapBuilder: roof,
    mainRoof: { ridgeTopY: roofGeo.ridgeTopY, pitch: roofGeo.pitch, edgeX: roofGeo.halfW + roofGeo.overhang },
  });

  // --- House 9 Exterior Heat Pump Units (3 PAC condensers on 3.00x0.70m concrete pad at +Z end of -X Atelier wall per EXE-3) ---
  const pacPadX = atMinX - 0.375; // -11.95
  const pacPadZ = atMaxZ - 1.50;  // -3.57 (spans Z: -5.07 .. -2.07 at front/garage-door end per EXE-3)
  wallsAtelier.addBox(pacPadX, -0.41, pacPadZ, 0.70, 0.98, 3.00); // concrete pad top at y=+0.08, extending down into terrain
  for (const uz of [pacPadZ - 0.95, pacPadZ, pacPadZ + 0.95]) {
    addHeatPumpUnit(hvacHousing, hvacDark, atMinX - 0.34, 0.08, uz, -1);
  }

  // --- House 9 Rainwater IBC Tanks — Garage / Atelier -X Wall (2 stacked 1x1x1m cubes at -Z end, clear of hedge) ---
  const groundY = await makeLocalGroundY(h9);
  const garageIbcBaseY = ibcPadY(groundY, atMinX - 0.60, -6.50); // on the graded ground (plateau / slope)
  addIbcTank(ibcTank, ibcCage, hvacDark, atMinX - 0.60, garageIbcBaseY, -6.50, -1);
  addIbcTank(ibcTank, ibcCage, hvacDark, atMinX - 0.60, garageIbcBaseY + 1.00, -6.50, -1);

  // --- Wrap-Around Wooden Terraces (Sections A, B, C) & Perpendicular Gabled Covered Terrace Roof ---
  const tx = W / 2 + terrace.width / 2; // 6.545
  const tz = terrace.offsetZ;           // -3.82
  const tMinX = W / 2;                  // +4.895
  const tMaxX = W / 2 + terrace.width;  // +8.195

  // Section A — Covered Terrace (3.30m x 6.60m, Z: -7.12 .. -0.52)
  deck.addBox(tx, -0.05, tz, terrace.width, 0.14, terrace.depth);
  wallsAtelier.addBox(tx, -0.55, tz, terrace.width - 0.12, 0.9, terrace.depth - 0.12);

  // Section B — Open South-West Extension (exact 5.72m on EXE-3 Plan RDC, Z: -0.52 .. +5.20, stopping 1.92m before +Z house corner)
  const extLenZ = 5.72;
  const extMinZ = tz + terrace.depth / 2; // -0.52
  const extCenterZ = extMinZ + extLenZ / 2; // +2.34
  deck.addBox(tx, -0.05, extCenterZ, terrace.width, 0.14, extLenZ);
  wallsAtelier.addBox(tx, -0.55, extCenterZ, terrace.width - 0.12, 0.9, extLenZ - 0.12);

  // 3 wide wooden steps descending on outer +X edge centered between Bureau & Suite Parentale French doors (Z = +2.48 per EXE-3)
  const stepW = 2.60;
  const stepCenterZ = 2.48;
  const stepTread = 0.32;
  const stepRise = 0.17;
  for (let s = 0; s < 3; s++) {
    const sx = tMaxX + stepTread / 2 + s * stepTread;
    const stepTop = 0.02 - (s + 1) * stepRise;
    deck.addBox(sx, stepTop - 0.04, stepCenterZ, stepTread + 0.02, 0.08, stepW);
    wallsAtelier.addBox(sx, stepTop - 0.45, stepCenterZ, stepTread - 0.04, 0.78, stepW - 0.08);
  }

  // --- House 9 Rainwater IBC Tanks — Next to Master Bedroom (+X/+Z corner, directly on lower natural ground, no raised slab) ---
  // Each on a level pad at the mean ground height under it (was a fixed -1.14 / -1.18 m, which floated).
  addIbcTank(ibcTank, ibcCage, hvacDark, tMinX + 0.60, ibcPadY(groundY, tMinX + 0.60, 6.45), 6.45, 1);
  addIbcTank(ibcTank, ibcCage, hvacDark, tMinX + 1.68, ibcPadY(groundY, tMinX + 1.68, 6.45), 6.45, 1);
  console.log(`House 9 IBC pads (m below floor): garage ${garageIbcBaseY.toFixed(2)}, suite ${ibcPadY(groundY, tMinX + 0.60, 6.45).toFixed(2)} / ${ibcPadY(groundY, tMinX + 1.68, 6.45).toFixed(2)}`);

  // Section C — Rear South-East Deck (3.30m deep, Z: -10.42 .. -7.12, wrapping across Pièce de vie X: -4.895 .. +8.195)
  const rearDepth = 3.30;
  const rearMinX = -W / 2; // -4.895
  const rearMaxX = tMaxX;  // +8.195
  const rearW = rearMaxX - rearMinX; // 13.09m
  const rearCenterX = (rearMinX + rearMaxX) / 2;
  const rearCenterZ = -D / 2 - rearDepth / 2; // -8.77
  deck.addBox(rearCenterX, -0.05, rearCenterZ, rearW, 0.14, rearDepth);
  wallsAtelier.addBox(rearCenterX, -0.55, rearCenterZ, rearW - 0.14, 0.9, rearDepth - 0.14);

  // Perpendicular Gabled Covered Terrace Roof with Exposed Timber King-Post Truss & Knee-Braced Posts (PCMI.5)
  const trEaveY = terrace.roofHeight; // 2.50
  const trRidgeY = 3.72;              // matching ~36.8% pitch over 3.30m half-span
  const trOuterX = tMaxX + 0.35;      // 8.545
  const trPostX = tMaxX - 0.18;       // 8.015
  const trPostZ0 = tz - terrace.depth / 2 + 0.18; // -6.94
  const trPostZ1 = tz + terrace.depth / 2 - 0.18; // -0.70

  // Two corner timber posts + anthracite steel base shoes (leaving the 4.20m slider view completely open!)
  for (const pz of [trPostZ0, trPostZ1]) {
    hvacDark.addBox(trPostX, 0.09, pz, 0.22, 0.14, 0.22); // anthracite steel post shoe, not RAL 5015 blue (Menno 16/12)
    trusses.addBox(trPostX, trEaveY / 2 + 0.06, pz, 0.18, trEaveY - 0.12, 0.18);
    // Diagonal knee braces along Z (to tie beam) and along -X (to side wall plates)
    const dirZ = pz < tz ? 1 : -1;
    trusses.addSlopedBeam(
      [trPostX, trEaveY - 0.72, pz],
      [trPostX, trEaveY - 0.06, pz + dirZ * 0.68],
      0.11,
      0.13
    );
    trusses.addSlopedBeam(
      [trPostX, trEaveY - 0.72, pz],
      [trPostX - 0.68, trEaveY - 0.06, pz],
      0.11,
      0.13
    );
    // Side eave wall plates (sablières) running along X from main house wall to outer corner posts
    trusses.addBox((tMinX + trOuterX) / 2, trEaveY, pz, trOuterX - tMinX, 0.18, 0.16);
  }

  // Exposed Timber King-Post Truss (ferme) on outer +X gable face
  trusses.addBox(trPostX, trEaveY, tz, 0.18, 0.20, terrace.depth - 0.18); // horizontal tie beam (entrait)
  trusses.addSlopedBeam([trPostX, trEaveY + 0.04, tz - terrace.depth / 2 - 0.20], [trPostX, trRidgeY - 0.06, tz], 0.16, 0.18); // -Z arbalétrier
  trusses.addSlopedBeam([trPostX, trEaveY + 0.04, tz + terrace.depth / 2 + 0.20], [trPostX, trRidgeY - 0.06, tz], 0.16, 0.18); // +Z arbalétrier
  const trKpBot = trEaveY + 0.10;
  const trKpTop = trRidgeY - 0.10;
  trusses.addBox(trPostX, (trKpBot + trKpTop) / 2, tz, 0.16, trKpTop - trKpBot, 0.16); // central king post (poinçon)
  trusses.addSlopedBeam([trPostX, trEaveY + 0.20, tz], [trPostX, trEaveY + 0.72, tz - 1.42], 0.11, 0.13); // -Z strut (contrefiche)
  trusses.addSlopedBeam([trPostX, trEaveY + 0.20, tz], [trPostX, trEaveY + 0.72, tz + 1.42], 0.11, 0.13); // +Z strut (contrefiche)

  // Ridge beam (faîtière) & two mid-slope purlins (pannes) running along X from the main roof valley out to the gable overhang.
  // Each beam terminates at the main roof mid-slab (y = RH + 0.08 - x * mainSlope) so it seats solidly into
  // the terracotta roof from the terrace while staying ~8 cm above House 9's interior cathedral ceiling.
  const mainRoofMidX = (beamBottomY) => Math.min(tMinX, (RH + roofGeo.vThick / 2 - beamBottomY) / mainSlope);
  const trRidgeStartX = mainRoofMidX(trRidgeY - 0.20);
  trusses.addBox((trRidgeStartX + trOuterX) / 2, trRidgeY - 0.10, tz, trOuterX - trRidgeStartX, 0.20, 0.16);
  const trPurlinOffZ = terrace.depth * 0.26;
  const trPurlinY = trRidgeY - (trPurlinOffZ / (terrace.depth / 2 + 0.35)) * (trRidgeY - trEaveY) - 0.08;
  const trPurlinStartX = mainRoofMidX(trPurlinY - 0.08);
  trusses.addBox((trPurlinStartX + trOuterX) / 2, trPurlinY, tz - trPurlinOffZ, trOuterX - trPurlinStartX, 0.16, 0.14);
  trusses.addBox((trPurlinStartX + trOuterX) / 2, trPurlinY, tz + trPurlinOffZ, trOuterX - trPurlinStartX, 0.16, 0.14);

  // Perpendicular gabled terrace roof intersecting main house roof cleanly at valley
  const trValleyX = W / 2 - Math.max(0, (trRidgeY - HE) / mainSlope);
  roof.addPerpGableRoofAlongX({
    xOuter: trOuterX,
    xWall: tMinX,
    xValleyRidge: trValleyX,
    cz: tz,
    d: terrace.depth,
    eaveY: trEaveY,
    ridgeY: trRidgeY,
    overhangZ: 0.35,
    thick: 0.14,
    undersideBuilder: trusses,
    ridgeCapBuilder: roof,
    mainRoof: { ridgeTopY: roofGeo.ridgeTopY, pitch: roofGeo.pitch, edgeX: roofGeo.halfW + roofGeo.overhang },
  });

  // --- Zinc gutters + downspouts (Menno 16/12). Sizes are common French defaults, not on the plans:
  // half-round 25 cm development ≈ 12 cm wide × 9 cm deep, Ø80 mm downspouts. Gutters only on eaves (no gables).
  // Downspouts feed the two IBC tank groups where they stand under an eave, otherwise end 5 cm above the ground.
  const gutters = new MeshBuilder();
  const GW = 0.12; // gutter width
  const GH = 0.09; // gutter depth
  const GT = 0.012; // zinc sheet (drawn thick enough to read at a distance)
  const DS = 0.08; // downspout
  // Gutter along X at eave line zEdge; out = +1/-1 (side it hangs on); yTop = top of the gutter lip.
  const gutterAlongX = (x0, x1, zEdge, out, yTop) => {
    const len = x1 - x0, cx = (x0 + x1) / 2, zc = zEdge + out * (GW / 2 + 0.01);
    gutters.addBox(cx, yTop - GH + GT / 2, zc, len, GT, GW);
    gutters.addBox(cx, yTop - GH / 2, zc + out * (GW / 2 - GT / 2), len, GH, GT);
    gutters.addBox(cx, yTop - GH / 2 - 0.01, zc - out * (GW / 2 - GT / 2), len, GH - 0.02, GT);
    for (const xe of [x0, x1]) gutters.addBox(xe, yTop - GH / 2, zc, GT, GH, GW);
    return zc;
  };
  const gutterAlongZ = (z0, z1, xEdge, out, yTop) => {
    const len = z1 - z0, cz = (z0 + z1) / 2, xc = xEdge + out * (GW / 2 + 0.01);
    gutters.addBox(xc, yTop - GH + GT / 2, cz, GW, GT, len);
    gutters.addBox(xc + out * (GW / 2 - GT / 2), yTop - GH / 2, cz, GT, GH, len);
    gutters.addBox(xc - out * (GW / 2 - GT / 2), yTop - GH / 2 - 0.01, cz, GT, GH - 0.02, len);
    for (const ze of [z0, z1]) gutters.addBox(xc, yTop - GH / 2, ze, GW, GH, GT);
    return xc;
  };
  // Vertical downspout from under the gutter to yBottom, with a short outlet piece.
  const downspout = (x, z, yGutterBottom, yBottom) => {
    const h = yGutterBottom - yBottom;
    if (h <= 0.05) return;
    gutters.addBox(x, yBottom + h / 2, z, DS, h, DS);
    gutters.addBox(x, yGutterBottom - 0.03, z, DS + 0.03, 0.06, DS + 0.03); // outlet sleeve
  };
  const groundAt = (x, z) => groundY(x, z) + 0.05;

  // Main roof: eaves along Z on both long sides (x = ±(halfW + overhang)), cut where the wing roofs meet it.
  const mainEdgeX = roofGeo.halfW + roofGeo.overhang;
  const mainGutterTop = roofGeo.eaveTopY - 0.04;
  const mainZ1 = D / 2 + roofGeo.overhang;
  const atZ1 = az + atelier.depth / 2 + 0.35; // atelier eave line (+Z)
  const trZ1 = tz + terrace.depth / 2 + 0.35; // terrace eave line (+Z)
  const ibcSuiteX = tMinX + 0.60;
  const ibcSuiteTop = ibcPadY(groundY, ibcSuiteX, 6.45) + 1.0;
  const xW = gutterAlongZ(atZ1 + 0.05, mainZ1, -mainEdgeX, -1, mainGutterTop);
  downspout(xW, mainZ1 - 0.25, mainGutterTop - GH, groundAt(xW, mainZ1 - 0.25));
  const xE = gutterAlongZ(trZ1 + 0.05, mainZ1, mainEdgeX, 1, mainGutterTop);
  // East downspout drops straight into the Suite-corner IBC (tank centre x 5.495, gutter centre x 5.53).
  downspout(xE, 6.45, mainGutterTop - GH, ibcSuiteTop + 0.02);

  // Wing gutters stop 16 cm short of the main roof edge: closer in, their 2.46-2.48 m tops would cut into the
  // main roof's eave (underside 2.43 m at its edge).
  const wingGutterEnd = mainEdgeX - 0.16;
  // Atelier wing: eaves along X on both sides, from its outer gable to just under the main eave.
  const atSlopeZ = (atelier.ridgeHeight - atelier.eaveHeight) / (atelier.depth / 2);
  const atGutterTop = atelier.eaveHeight - atSlopeZ * 0.35 + 0.14 - 0.03;
  const atX0 = atMinX - 0.35;
  const atZ0 = az - atelier.depth / 2 - 0.35;
  const zAtN = gutterAlongX(atX0, -wingGutterEnd, atZ0, -1, atGutterTop);
  const zAtS = gutterAlongX(atX0, -wingGutterEnd, atZ1, 1, atGutterTop);
  // North downspout feeds the stacked garage IBCs (centre x atMinX - 0.60, z -6.50): down, then a sloped leg to the inlet.
  const garageTankTop = garageIbcBaseY + 2.0;
  const dnX = atX0 + 0.10;
  downspout(dnX, zAtN, atGutterTop - GH, garageTankTop + 0.25);
  gutters.addSlopedBeam([dnX, garageTankTop + 0.27, zAtN], [atMinX - 0.60, garageTankTop + 0.04, -6.50], DS, DS);
  downspout(dnX, zAtS, atGutterTop - GH, groundAt(dnX, zAtS));

  // Covered terrace wing: eaves along X on both sides, from the main wall face to its outer gable.
  const trSlopeZ = (trRidgeY - trEaveY) / (terrace.depth / 2);
  const trGutterTop = trEaveY - trSlopeZ * 0.35 + 0.14 - 0.03;
  const trZ0 = tz - terrace.depth / 2 - 0.35;
  const zTrN = gutterAlongX(wingGutterEnd, trOuterX, trZ0, -1, trGutterTop);
  const zTrS = gutterAlongX(wingGutterEnd, trOuterX, trZ1, 1, trGutterTop);
  for (const zd of [zTrN, zTrS]) downspout(trOuterX - 0.10, zd, trGutterTop - GH, groundAt(trOuterX - 0.10, zd));

  // --- Bamboo cane screens around the IBC tanks (Menno 16/12: "bamboo or hazel screens"). Bamboo chosen: canes
  // Ø~3.5 cm at 4.5 cm pitch on two rails, 15 cm taller than the tanks, each cane down to the local ground.
  const screens = new MeshBuilder();
  const screenRun = (x0, z0, x1, z1, yTop) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(2, Math.round(len / 0.045));
    let minG = Infinity;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      const g = groundY(x, z) - 0.05;
      minG = Math.min(minG, g);
      const jitter = ((i * 7919) % 5) * 0.012; // uneven cane tops, like a real roll
      screens.addBox(x, (g + yTop + jitter) / 2, z, 0.036, yTop + jitter - g, 0.036);
    }
    // Two horizontal rails on the tank side
    const ux = (x1 - x0) / len, uz = (z1 - z0) / len;
    for (const ry of [minG + 0.35, yTop - 0.25]) {
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      if (Math.abs(ux) > Math.abs(uz)) screens.addBox(cx, ry, cz, len, 0.04, 0.03);
      else screens.addBox(cx, ry, cz, 0.03, 0.04, len);
    }
  };
  // Suite-corner tanks (x 4.995 .. 7.075, z 5.95 .. 6.95), against the main east wall: screen the 3 open sides.
  const suiteScreenTop = Math.max(ibcSuiteTop, ibcPadY(groundY, tMinX + 1.68, 6.45) + 1.0) + 0.15;
  screenRun(W / 2 + 0.02, 5.82, 7.21, 5.82, suiteScreenTop);
  screenRun(7.21, 5.82, 7.21, 7.08, suiteScreenTop);
  screenRun(7.21, 7.08, W / 2 + 0.02, 7.08, suiteScreenTop);
  // Garage tanks (stacked, x -12.675 .. -11.675, z -7.0 .. -6.0), against the atelier west wall.
  const garageScreenTop = garageTankTop + 0.1;
  screenRun(atMinX - 0.02, -7.13, atMinX - 1.22, -7.13, garageScreenTop);
  screenRun(atMinX - 1.22, -7.13, atMinX - 1.22, -5.87, garageScreenTop);
  screenRun(atMinX - 1.22, -5.87, atMinX - 0.02, -5.87, garageScreenTop);

  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene('House9');
  attachWindowLeaves(doc, scene, buffer, windowLeafSink, { frameColor: m.joinery });
  windowLeafSink = [];
  attachMesh(doc, scene, buffer, 'gutters', gutters, { color: '#868c90', roughness: 0.42, metalness: 0.55 });
  attachMesh(doc, scene, buffer, 'screens', screens, { color: '#b49a62', roughness: 0.78 });
  attachMesh(doc, scene, buffer, 'walls_ext', wallsExt, { color: m.extMain, roughness: 0.88 });
  attachMesh(doc, scene, buffer, 'walls_atelier', wallsAtelier, { color: '#c8c3ba', roughness: 0.92 });
  attachMesh(doc, scene, buffer, 'walls_int', wallsInt, { color: m.intWall, roughness: 0.92 });
  attachMesh(doc, scene, buffer, 'walls_osb', wallsOsb, { color: '#c8a66e', roughness: 0.88 });
  attachMesh(doc, scene, buffer, 'wood_accent', woodAccent, { color: '#b58d63', roughness: 0.72 });
  attachMesh(doc, scene, buffer, 'floors', floors, { color: m.floor, roughness: 0.65 });
  attachMesh(doc, scene, buffer, 'floors_tile', floorsTile, { color: '#ddd6ca', roughness: 0.78 });
  attachMesh(doc, scene, buffer, 'terrace', deck, { color: m.terraceDeck, roughness: 0.82 });
  attachMesh(doc, scene, buffer, 'ceilings', ceilings, { color: '#f8f6f2', roughness: 0.95 });
  attachMesh(doc, scene, buffer, 'trusses', trusses, { color: '#9c7148', roughness: 0.78 });
  attachMesh(doc, scene, buffer, 'roof', roof, { color: m.roof, roughness: 0.82 });
  attachMesh(doc, scene, buffer, 'garage_frame', garageFrame, { color: '#8f6b47', roughness: 0.72, metalness: 0.03 });
  attachMesh(doc, scene, buffer, 'door_frame_oak', doorFrameOak, { color: '#b8925f', roughness: 0.7, metalness: 0.02 }); // ≈ kitchen-natural-oak swatch
  attachMesh(doc, scene, buffer, 'joinery', joinery, { color: m.joinery, roughness: 0.55, metalness: 0.04 }); // painted wood, RAL 5015 (PCMI.4)
  attachMesh(doc, scene, buffer, 'doors', doors, { color: '#f0ece4', roughness: 0.75 });
  attachMesh(doc, scene, buffer, 'glass', glass, { color: '#9ec5d6', roughness: 0.08, metalness: 0.15, alpha: 0.30 });
  attachMesh(doc, scene, buffer, 'hvac_housing', hvacHousing, { color: '#d4d7dc', roughness: 0.45, metalness: 0.30 });
  attachMesh(doc, scene, buffer, 'hvac_dark', hvacDark, { color: '#252a30', roughness: 0.55, metalness: 0.40 });
  attachMesh(doc, scene, buffer, 'gtl_body', gtlBody, { color: '#c9ced3', roughness: 0.5, metalness: 0.12 }); // light grey, stands out from the plaster
  attachMesh(doc, scene, buffer, 'gtl_label', gtlLabel, { color: '#f2c500', roughness: 0.6, metalness: 0.0 });
  attachMesh(doc, scene, buffer, 'stove_flue', flue, { color: '#2e3134', roughness: 0.7, metalness: 0.25 });
  attachMesh(doc, scene, buffer, 'chimney_steel', chimney, { color: '#d3d6d9', roughness: 0.38, metalness: 0.35 }); // stainless twin-wall (low metalness: no env map)
  attachMesh(doc, scene, buffer, 'ibc_tank', ibcTank, { color: '#edf1f5', roughness: 0.34, metalness: 0.02 });
  attachMesh(doc, scene, buffer, 'ibc_cage', ibcCage, { color: '#bcc4cc', roughness: 0.30, metalness: 0.82 });

  const io = new NodeIO();
  const outPath = path.resolve('protected-assets/models/house9.glb');
  await io.write(outPath, doc);
  const stat = await fs.stat(outPath);
  console.log(`Built ${outPath} (${(stat.size / 1024).toFixed(1)} KB)`);
}

async function buildHouse11() {
  const h11 = JSON.parse(await fs.readFile('data/site/house11.json', 'utf8'));
  const { totalWidth: TW, totalDepth: TD, wallHeight: H, roofPitch, wallThickness: T } = h11.dimensions;
  const m = h11.materials;

  const wallsExt = new MeshBuilder();
  const wallsInt = new MeshBuilder();
  const colonnade = new MeshBuilder();
  const floorsTile = new MeshBuilder();
  const terrace = new MeshBuilder();
  const ceilings = new MeshBuilder();
  const roof = new MeshBuilder();
  const joinery = new MeshBuilder();
  const doors = new MeshBuilder();
  const frontDoor = new MeshBuilder();
  const glass = new MeshBuilder();
  const poolBasin = new MeshBuilder();
  const poolWater = new MeshBuilder();
  const carportTimber = new MeshBuilder();
  const carportFooting = new MeshBuilder();
  const hvacHousing = new MeshBuilder();
  const hvacDark = new MeshBuilder();

  // Stepped heated building envelope inside the 23.68m x 15.98m wrap-around tiled veranda (exact Plan RDC A3_12):
  // - Exterior wall thickness T = 0.34m -> interior width 20.00m (X: -10.00..+10.00)
  // - Entry (-X) veranda: 1.50m -> extMinX = -10.34, innerMinX = -10.00
  // - Kitchen (+X) veranda: 1.50m -> extMaxX = +10.34, innerMaxX = +10.00
  // - Pool (+Z) veranda: 3.60m in front of Salon/Cuisine (13.70m span incl. +X veranda) -> southMainZ = +4.39, inner = +4.05
  //   Hall/WC/Bureau bay (8.48m outer width, X: -10.34..-1.86) steps forward to 1.50m veranda -> southBayZ = +6.49, inner = +6.15
  // - Rear (-Z) veranda: 3.10m along bedrooms (17.10m span incl. -X veranda) -> northMainZ = -4.89, inner = -4.55
  //   Local technique (5.08m outer width, X: +5.26..+10.34) steps out to 1.50m veranda -> northTechZ = -6.49, inner = -6.15
  const extMinX = -TW / 2 + 1.50; // -10.34
  const extMaxX = TW / 2 - 1.50;  // +10.34
  const southStepX = extMinX + 8.48; // -1.86 (13.70m from +11.84 outer east veranda)
  const northStepX = extMaxX - 5.08; // +5.26 (4.40m interior + 2*0.34m walls; 17.10m from -11.84)
  const southMainZ = TD / 2 - 3.60;  // +4.39
  const southBayZ = TD / 2 - 1.50;   // +6.49
  const northMainZ = -TD / 2 + 3.10; // -4.89
  const northTechZ = -TD / 2 + 1.50; // -6.49

  const innerMinX = extMinX + T;        // -10.00
  const innerMaxX = extMaxX - T;        // +10.00
  const innerSouthMainZ = southMainZ - T; // +4.05
  const innerSouthBayZ = southBayZ - T;   // +6.15
  const innerNorthMainZ = northMainZ + T; // -4.55
  const innerNorthTechZ = northTechZ + T; // -6.15

  // Foundation plinth + 360-degree wrap-around tiled veranda platform (23.68m x 15.98m, top at y = 0.0)
  terrace.addBox(0, -0.65, 0, TW, 1.3, TD);

  // Interior floor: tiles everywhere (Tim & Chloe, 16/12). One tiled slab over the whole heated envelope;
  // the per-room tile finish (house11.json defaultFinishes.floor) draws on top of it.
  const mainSpanX = extMaxX - extMinX - 0.12;
  const mainSpanZ = southMainZ - northMainZ - 0.12;
  floorsTile.addBox((extMinX + extMaxX) / 2, 0.02, (northMainZ + southMainZ) / 2, mainSpanX, 0.04, mainSpanZ);
  // Hall / WC / Bureau +Z bay floor
  floorsTile.addBox((extMinX + southStepX) / 2, 0.02, (southMainZ + southBayZ) / 2 - 0.04, (southStepX - extMinX) - 0.12, 0.04, (southBayZ - southMainZ) + 0.08);
  // Local technique -Z bay floor
  floorsTile.addBox((northStepX + extMaxX) / 2, 0.02, (northTechZ + northMainZ) / 2 + 0.04, (extMaxX - northStepX) - 0.12, 0.04, (northMainZ - northTechZ) + 0.08);


  // --- Stepped Exterior Walls with Exact Window & Door Schedule (Plan RDC A3_12) ---
  const opsBy = (w) => h11.openings.filter((o) => o.wall === w);

  // Pool / Veranda (+Z) wall — split into Hall/WC/Bureau stepped bay (Z=+6.49) & Salon/Cuisine recessed wall (Z=+4.39)
  const southBayOps = opsBy('south').filter((o) => o.offset < southStepX);
  const southMainOps = opsBy('south').filter((o) => o.offset >= southStepX);
  wallsExt.addWallWithOpenings({
    axis: 'x', fixedCoord: southBayZ - T / 2, minC: extMinX, maxC: southStepX,
    height: H, thickness: T, openings: southBayOps,
    glassBuilder: glass, frameBuilder: joinery, exteriorSign: 1,
  });
  wallsExt.addWallWithOpenings({
    axis: 'x', fixedCoord: southMainZ - T / 2, minC: southStepX - T, maxC: extMaxX,
    height: H, thickness: T, openings: southMainOps,
    glassBuilder: glass, frameBuilder: joinery, exteriorSign: 1,
  });
  // Step return wall connecting southBayZ to southMainZ at X = southStepX
  wallsExt.addBox(southStepX - T / 2, H / 2, (southMainZ - T + southBayZ) / 2, T, H, (southBayZ - southMainZ) + T);

  // Rear (-Z) wall — split into bedroom wall (Z=-4.89) & Local technique protrusion (Z=-6.49)
  const northMainOps = opsBy('north').filter((o) => o.offset < northStepX);
  const northTechOps = opsBy('north').filter((o) => o.offset >= northStepX);
  wallsExt.addWallWithOpenings({
    axis: 'x', fixedCoord: northMainZ + T / 2, minC: extMinX, maxC: northStepX + T,
    height: H, thickness: T, openings: northMainOps,
    glassBuilder: glass, frameBuilder: joinery, exteriorSign: -1,
  });
  wallsExt.addWallWithOpenings({
    axis: 'x', fixedCoord: northTechZ + T / 2, minC: northStepX, maxC: extMaxX,
    height: H, thickness: T, openings: northTechOps,
    glassBuilder: glass, frameBuilder: joinery, exteriorSign: -1,
  });
  // Step return wall connecting northTechZ to northMainZ at X = northStepX
  wallsExt.addBox(northStepX + T / 2, H / 2, (northTechZ + northMainZ + T) / 2, T, H, (northMainZ - northTechZ) + T);

  // Entry (-X) wall (X = -10.34, Z: -4.89..+6.49)
  wallsExt.addWallWithOpenings({
    axis: 'z', fixedCoord: extMinX + T / 2, minC: northMainZ, maxC: southBayZ,
    height: H, thickness: T, openings: opsBy('west'),
    glassBuilder: glass, frameBuilder: joinery, exteriorSign: -1,
  });

  // Kitchen / Utility (+X) wall (X = +10.34, Z: -6.49..+4.39)
  wallsExt.addWallWithOpenings({
    axis: 'z', fixedCoord: extMaxX - T / 2, minC: northTechZ, maxC: southMainZ,
    height: H, thickness: T, openings: opsBy('east'),
    glassBuilder: glass, frameBuilder: joinery, exteriorSign: 1,
  });

  // Exact ZILTEN ACIER TIERCE Bicolore front entrance assembly (CONTRAT.pdf 9.1.3.1, Plan RDC A3_12, Insertion paysagère A_18):
  // 1.80m x 2.15m centered at z = +5.00 (z = 4.10..5.90):
  //   - Two 0.40m fixed glazed sidelights (z = 4.10..4.50 and 5.50..5.90)
  //   - Center 1.00m hinged door bay (z = 4.50..5.50, clear 0.94m between mullions) — rendered interactively in Scene3D
  //   - Bicolore frame: RAL 3004 Bordeaux Red (#7b1c24) exterior half, crisp white (#f0ece4) interior half
  //   - Brushed aluminium threshold (Seuil aluminium) across the full 1.80m width
  const entryCenterX = extMinX + T / 2; // -10.17 (wall centerline)
  const entryZ0 = 4.10;
  const entryZ1 = 5.90;
  const entryTopY = 2.15;
  const entryThreshTop = 0.044; // clears interior oak floor top (y = 0.04) with zero z-fighting
  const entryLintelBot = 2.09;
  const entrySillRailTop = 0.11;
  const entryExtCx = entryCenterX - 0.045; // -10.215, depth 0.09 (-10.26..-10.17) exterior RAL 3004 red
  const entryIntCx = entryCenterX + 0.045; // -10.125, depth 0.09 (-10.17..-10.08) interior white
  const addTierceFramePiece = (z0, z1, y0, y1) => {
    const cz = (z0 + z1) / 2;
    const dz = z1 - z0;
    const cy = (y0 + y1) / 2;
    const dy = y1 - y0;
    frontDoor.addBox(entryExtCx, cy, cz, 0.09, dy, dz);
    doors.addBox(entryIntCx, cy, cz, 0.09, dy, dz);
  };
  // Full-width top lintel
  addTierceFramePiece(entryZ0, entryZ1, entryLintelBot, entryTopY);
  // Outer jambs (0.06m each)
  addTierceFramePiece(entryZ0, entryZ0 + 0.06, entryThreshTop, entryLintelBot);
  addTierceFramePiece(entryZ1 - 0.06, entryZ1, entryThreshTop, entryLintelBot);
  // Inner vertical mullions separating the two 0.40m sidelights from the 1.00m center door (clear opening z = 4.53..5.47)
  addTierceFramePiece(4.46, 4.53, entryThreshTop, entryLintelBot);
  addTierceFramePiece(5.47, 5.54, entryThreshTop, entryLintelBot);
  // Sidelight bottom rails (between outer jamb and inner mullion)
  addTierceFramePiece(entryZ0 + 0.06, 4.46, entryThreshTop, entrySillRailTop);
  addTierceFramePiece(5.54, entryZ1 - 0.06, entryThreshTop, entrySillRailTop);
  // Brushed aluminium threshold (Seuil aluminium)
  hvacHousing.addBox(entryCenterX, entryThreshTop / 2, (entryZ0 + entryZ1) / 2, 0.24, entryThreshTop, entryZ1 - entryZ0);
  // Twin full-height fixed sidelight glass panes (0.30m x 1.98m clear glass each)
  glass.addBox(entryCenterX, (entrySillRailTop + entryLintelBot) / 2, (4.16 + 4.46) / 2, 0.024, entryLintelBot - entrySillRailTop, 0.30);
  glass.addBox(entryCenterX, (entrySillRailTop + entryLintelBot) / 2, (5.54 + 5.84) / 2, 0.024, entryLintelBot - entrySillRailTop, 0.30);

  // --- Walkable Interior Partitions (Single Source of Truth: driven directly from h11.interiorWalls!) ---
  // Guarantees every GLB wall opening, trim frame, collision gap, and interactive door leaf aligns to 0.00m!
  for (const wall of h11.interiorWalls ?? []) {
    wallsInt.addPartitionWithDoors({
      axis: wall.axis,
      fixedCoord: wall.fixedCoord,
      minC: wall.minC,
      maxC: wall.maxC,
      height: H,
      thickness: wall.thickness ?? 0.1,
      doors: (wall.doors ?? []).map((d) => ({
        offset: d.offset,
        width: d.width,
        height: d.height ?? (d.isOpenArch ? 2.35 : 2.06),
        isOpenArch: Boolean(d.isOpenArch),
        archTop: d.archTop,
        archRise: d.archRise,
      })),
      frameBuilder: doors,
      doorLeafBuilder: null,
      baseboardBuilder: doors,
    });
  }

  // Flat interior ceilings (HSP 2.80m) matching stepped envelope
  ceilings.addBox((extMinX + extMaxX) / 2, H + 0.03, (northMainZ + southMainZ) / 2, mainSpanX - T, 0.06, mainSpanZ - T);
  ceilings.addBox((extMinX + southStepX) / 2, H + 0.03, (southMainZ + southBayZ) / 2, (southStepX - extMinX) - T, 0.06, (southBayZ - southMainZ));
  ceilings.addBox((northStepX + extMaxX) / 2, H + 0.03, (northTechZ + northMainZ) / 2, (extMaxX - northStepX) - T, 0.06, (northMainZ - northTechZ));

  // --- 360° Wrap-Around Veranda Colonnade (exact 18 pillars per Plan RDC A3_12 & CONTRAT.pdf § 3.1.3.1) ---
  // 4 corner pillars (0.32x0.32m rendered over 30x30cm concrete) + 14 intermediate pillars (0.24x0.24m rendered over 20x20cm concrete)
  const addColonnadePillar = (cx, cz, size = 0.24) => {
    colonnade.addBox(cx, (H - 0.18) / 2, cz, size, H - 0.18, size);
  };
  const colCornerX = TW / 2 - 0.16; // +-11.68 (outer face flush at +-11.84)
  const colCornerZ = TD / 2 - 0.16; // +-7.83  (outer face flush at +-7.99)
  const colEdgeX = TW / 2 - 0.12;   // +-11.72
  const colEdgeZ = TD / 2 - 0.12;   // +-7.87

  // 4 corner pillars
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addColonnadePillar(sx * colCornerX, sz * colCornerZ, 0.32);
    }
  }
  // Rear (-Z) intermediate pillars (4 pillars per Plan RDC A3_12)
  // Pillar centres measured from the Plan RDC A3_12 vector drawing (1:75), not read off dimension text.
  for (const cx of [-6.96, -2.19, 2.59, 7.36]) {
    addColonnadePillar(cx, -colEdgeZ, 0.24);
  }
  // Pool (+Z) intermediate pillars (4 pillars per Plan RDC A3_12 & Insertion paysagère A_18)
  for (const cx of [-6.85, -2.01, 2.59, 7.36]) {
    addColonnadePillar(cx, colEdgeZ, 0.24);
  }
  // Entry (-X) intermediate pillars (3 pillars per Plan RDC A3_12; z = +2.80 aligns with Muret 1.25m & Gate 1)
  for (const cz of [-4.3, -0.75, 2.8]) {
    addColonnadePillar(-colEdgeX, cz, 0.24);
  }
  // Kitchen (+X) intermediate pillars (3 pillars per Plan RDC A3_12; z = +0.21 & +4.24 clear the 2.60m kitchen window at z = 0.55..3.15)
  for (const cz of [-3.82, 0.21, 4.24]) {
    addColonnadePillar(colEdgeX, cz, 0.24);
  }

  // Continuous perimeter architrave / fascia beams supporting the hip roof
  colonnade.addBox(0, H - 0.11, colCornerZ, TW, 0.24, 0.32);
  colonnade.addBox(0, H - 0.11, -colCornerZ, TW, 0.24, 0.32);
  colonnade.addBox(-colCornerX, H - 0.11, 0, 0.32, 0.24, TD);
  colonnade.addBox(colCornerX, H - 0.11, 0, 0.32, 0.24, TD);

  // 1.25m stucco privacy & dog-pen low walls (Muret 1.25m) wrapping -X (SDE 1 & French doors) and rear (-Z) veranda
  // Runs from the -X intermediate pillar (z = +2.79, right of the Chambre 1 French doors where the transverse Muret 1.25m
  // sits on Plan RDC A3_12) around the -X/-Z corner all the way along the back veranda to just past (left of, when viewed
  // from outside) the Local Technique service door (x = 6.90), with two anthracite slatted gates closing both ends.
  const colMinX = -colEdgeX; // -11.72
  const colMinZ = -colEdgeZ; // -7.87
  const gate1Z = 2.85; // centreline of the transverse Muret 1.25m on Plan RDC A3_12 (z 2.75..2.95)
  const penEndX = 6.90; // 0.30m past Local Technique door (+X edge 6.60), keeping heat pumps outside the pen
  colonnade.addBox(colMinX, 0.625, (colMinZ + gate1Z) / 2, 0.22, 1.25, gate1Z - colMinZ); // Outer -X muret along SDE 1 & French doors
  colonnade.addBox((colMinX + penEndX) / 2, 0.625, colMinZ, penEndX - colMinX, 1.25, 0.22); // Outer -Z rear muret
  colonnade.addBox(penEndX, 0.625, colMinZ, 0.26, 1.25, 0.26); // Corner return pier at rear gate end

  // Helper: anthracite aluminum-slat dog-pen gate (portillon, 1.22m tall matching 1.25m muret; uses hvacDark anthracite metal)
  const addPenGate = ({ axis, fixedCoord, minC, maxC }) => {
    const postW = 0.05;
    const postT = 0.06;
    const gateH = 1.18;
    const gateBottom = 0.04;
    const gateTop = gateBottom + gateH; // 1.22m
    const leafMin = minC + postW + 0.015;
    const leafMax = maxC - postW - 0.015;
    const leafLen = leafMax - leafMin;
    const leafMid = (leafMin + leafMax) / 2;
    const put = (c, y, spanLen, height, thick) => {
      if (axis === 'x') hvacDark.addBox(c, y, fixedCoord, spanLen, height, thick);
      else hvacDark.addBox(fixedCoord, y, c, thick, height, spanLen);
    };
    // Jamb posts flush to pillar/pier and house wall
    put(minC + postW / 2, 0.62, postW, 1.24, postT);
    put(maxC - postW / 2, 0.62, postW, 1.24, postT);
    // Gate perimeter frame (top rail, bottom rail, two vertical stiles)
    put(leafMid, gateBottom + 0.025, leafLen, 0.05, 0.042);
    put(leafMid, gateTop - 0.025, leafLen, 0.05, 0.042);
    put(leafMin + 0.025, (gateBottom + gateTop) / 2, 0.05, gateH, 0.042);
    put(leafMax - 0.025, (gateBottom + gateTop) / 2, 0.05, gateH, 0.042);
    // 6 horizontal dog-proof slats
    const slatCount = 6;
    const slatSpan = leafLen - 0.08;
    for (let i = 0; i < slatCount; i++) {
      const sy = gateBottom + 0.14 + i * ((gateH - 0.28) / (slatCount - 1));
      put(leafMid, sy, slatSpan, 0.085, 0.024);
    }
    // Latch handle block
    put(leafMax - 0.09, 0.96, 0.06, 0.045, 0.095);
  };
  // Gate 1: -X veranda end at z = +2.79 (between intermediate colonnade pillar and house -X wall, right of the French doors)
  addPenGate({ axis: 'x', fixedCoord: gate1Z, minC: colMinX + 0.12, maxC: extMinX });
  // Gate 2: Rear return wall next to Local Technique door (between corner pier and Local Technique wall)
  addPenGate({ axis: 'z', fixedCoord: penEndX, minC: colMinZ + 0.13, maxC: northTechZ });

  // --- House 11 Exterior Heat Pump Units (2 M.E.A. units against outside +X wall of Local Technique / Buanderie) ---
  // M.E.A. units per Plan RDC - Sanitaires_22: z -6.03..-5.13 and -5.03..-4.13 against the +X wall
  for (const uz of [-5.58, -4.58]) {
    addHeatPumpUnit(hvacHousing, hvacDark, extMaxX + 0.22, 0.0, uz, 1);
  }

  // --- House 11 Detached Two-Car Wooden Carport (over the PCMI2 2-car parking spot) ---
  // Not on the permit plans: it roofs the two cars drawn on PCMI2 - Plan de masse_3. Measured from the
  // plan vectors, the cars occupy local x -17.93..-13.43, z 2.59..7.05 (centre -15.68, 4.82).
  // 5.0m deep along X (4.5m cars, nose-in facing House 11) x 6.0m wide along Z (2 cars side-by-side).
  // Clearances: carport +X eave ~-12.83 vs House 11 -X roof eave -12.14 (0.69m gap); posts stay outside the
  // 6.81m turnaround island centred at (-21.46, 0.82).
  const cpCX = -15.68;
  const cpCZ = 4.82;
  const cpW = 5.0;
  const cpD = 6.0;
  // The parking spot is 0.97–1.49 m below the House 11 floor (ground falls west and south). The carport
  // stands on its own ground: base level = ground at its highest post, clear height 2.60 m above that.
  // Each post gets a concrete pier from 0.30 m below its own ground up to 0.12 m above the base, so no
  // post floats where the ground falls away (Menno 16/12: "the car port legs are floating").
  const cpGroundY = await makeLocalGroundY(h11);
  const cpClearH = 2.60;
  // 4 outer corner timber posts only (no middle poles — clean open span on all 4 sides)
  const cpPostXs = [cpCX - cpW / 2 + 0.18, cpCX + cpW / 2 - 0.18];
  const cpPostZs = [cpCZ - cpD / 2 + 0.18, cpCZ + cpD / 2 - 0.18];
  const cpPostGround = cpPostZs.flatMap((pz) => cpPostXs.map((px) => cpGroundY(px, pz)));
  const cpY0 = Math.floor(Math.max(...cpPostGround) * 100) / 100;
  console.log(`House 11 carport base ${cpY0.toFixed(2)} m; post ground ${cpPostGround.map((g) => g.toFixed(2)).join(' / ')} m (floor = 0)`);
  for (const pz of cpPostZs) {
    for (const px of cpPostXs) {
      // Concrete pier from below this post's ground to the base + slim anthracite steel post shoe on top
      const pierBot = cpGroundY(px, pz) - 0.30;
      const pierTop = cpY0 + 0.06;
      carportFooting.addBox(px, (pierBot + pierTop) / 2, pz, 0.30, pierTop - pierBot, 0.30);
      hvacDark.addBox(px, cpY0 + 0.12, pz, 0.21, 0.12, 0.21);
      carportTimber.addBox(px, cpY0 + (cpClearH + 0.04) / 2, pz, 0.18, cpClearH + 0.12, 0.18);
      // Diagonal timber knee braces inward along X & Z
      const dirX = px < cpCX ? 1 : -1;
      const dirZ = pz < cpCZ ? 1 : -1;
      carportTimber.addSlopedBeam([px, cpY0 + cpClearH - 0.56, pz], [px + dirX * 0.54, cpY0 + cpClearH - 0.04, pz], 0.10, 0.12);
      carportTimber.addSlopedBeam([px, cpY0 + cpClearH - 0.56, pz], [px, cpY0 + cpClearH - 0.04, pz + dirZ * 0.54], 0.10, 0.12);
    }
    // Longitudinal side wood header beams (sablières) along X
    carportTimber.addBox(cpCX, cpY0 + cpClearH + 0.08, pz, cpW, 0.20, 0.18);
  }
  // Cross timber tie beams spanning the 6.0m width along Z above clear height (2.60m)
  for (const px of [cpPostXs[0], cpCX, cpPostXs[1]]) {
    carportTimber.addBox(px, cpY0 + cpClearH + 0.08, cpCZ, 0.16, 0.20, cpD);
  }
  // Perimeter wooden fascia boards around the carport eaves
  carportTimber.addBox(cpCX, cpY0 + cpClearH + 0.18, cpCZ - cpD / 2 - 0.32, cpW + 0.72, 0.18, 0.06);
  carportTimber.addBox(cpCX, cpY0 + cpClearH + 0.18, cpCZ + cpD / 2 + 0.32, cpW + 0.72, 0.18, 0.06);
  carportTimber.addBox(cpCX - cpW / 2 - 0.32, cpY0 + cpClearH + 0.18, cpCZ, 0.06, 0.18, cpD + 0.72);
  carportTimber.addBox(cpCX + cpW / 2 + 0.32, cpY0 + cpClearH + 0.18, cpCZ, 0.06, 0.18, cpD + 0.72);
  // Low-pitch terracotta hip roof with exposed timber plank soffit underside
  roof.addHipRoof(cpCX, cpCZ, cpW, cpD, cpY0 + cpClearH + 0.18, 0.20, 0.35, 0.14, carportTimber);

  // --- West-Facing Swimming Pool & Large-Format Tiled Pool Terrace (11.5m x 6.5m) ---
  // Pool centered at x = +1.5, z = +10.9 (basin 8.5m x 4.0m: x ∈ [-2.75, +5.75], z ∈ [+8.90, +12.90])
  const pX0 = -2.75, pX1 = 5.75, pZ0 = 8.90, pZ1 = 12.90;
  const pW = pX1 - pX0; // 8.5m
  const pD = pZ1 - pZ0; // 4.0m
  const pCX = (pX0 + pX1) / 2;
  const pCZ = (pZ0 + pZ1) / 2;
  const pDepth = 1.35;

  // Pool deck surround apron connecting flush to +Z covered veranda at z = +TD/2 (7.99), total 11.5m x 6.5m
  const deckX0 = pX0 - 1.5;   // -4.25
  const deckX1 = pX1 + 1.5;   // +7.25 (width = 11.50m)
  const deckZ0 = TD / 2;      // +7.99
  const deckZ1 = deckZ0 + 6.5; // +14.49 (depth = 6.50m)
  // 4 solid deck segments framing the recessed pool opening (extending 1.45m down into sloped terrain)
  terrace.addBox(pCX, -0.725, (deckZ0 + pZ0) / 2, deckX1 - deckX0, 1.45, pZ0 - deckZ0); // Veranda-to-pool strip
  terrace.addBox(pCX, -0.725, (pZ1 + deckZ1) / 2, deckX1 - deckX0, 1.45, deckZ1 - pZ1); // Outer sun-lounger strip
  terrace.addBox((deckX0 + pX0) / 2, -0.725, pCZ, pX0 - deckX0, 1.45, pD);              // -X strip
  terrace.addBox((pX1 + deckX1) / 2, -0.725, pCZ, deckX1 - pX1, 1.45, pD);              // +X strip

  // Raised stone coping tiles around the pool rim
  const copeW = 0.34, copeH = 0.045;
  terrace.addBox(pCX, copeH / 2, pZ0 - copeW / 2, pW + copeW * 2, copeH, copeW);
  terrace.addBox(pCX, copeH / 2, pZ1 + copeW / 2, pW + copeW * 2, copeH, copeW);
  terrace.addBox(pX0 - copeW / 2, copeH / 2, pCZ, copeW, copeH, pD);
  terrace.addBox(pX1 + copeW / 2, copeH / 2, pCZ, copeW, copeH, pD);

  // Recessed tiled pool basin (floor + 4 walls + 4 wide Roman entry steps)
  poolBasin.addBox(pCX, -pDepth - 0.08, pCZ, pW + 0.16, 0.16, pD + 0.16);
  poolBasin.addBox(pCX, -pDepth / 2, pZ0 + 0.04, pW, pDepth, 0.08);
  poolBasin.addBox(pCX, -pDepth / 2, pZ1 - 0.04, pW, pDepth, 0.08);
  poolBasin.addBox(pX0 + 0.04, -pDepth / 2, pCZ, 0.08, pDepth, pD);
  poolBasin.addBox(pX1 - 0.04, -pDepth / 2, pCZ, 0.08, pDepth, pD);

  // 4 underwater entry steps along the -X side of the pool
  for (let s = 0; s < 4; s++) {
    const stepTop = -0.25 - s * 0.28;
    const stepH = stepTop - (-pDepth);
    const stepW = 0.34;
    const stepX = pX0 + 0.08 + s * stepW + stepW / 2;
    poolBasin.addBox(stepX, -pDepth + stepH / 2, pCZ, stepW, stepH, pD - 0.16);
  }

  // Translucent turquoise water surface at y = -0.10m
  poolWater.addQuad(
    [pX0 + 0.05, -0.10, pZ1 - 0.05],
    [pX1 - 0.05, -0.10, pZ1 - 0.05],
    [pX1 - 0.05, -0.10, pZ0 + 0.05],
    [pX0 + 0.05, -0.10, pZ0 + 0.05]
  );

  // 33% pitched hip roof. Plan RDC A3_12 draws the eave at ±12.14 x ±8.29 -> 0.30m beyond the 23.68 x 15.98 colonnade.
  const H11_ROOF_OVERHANG = 0.3;
  roof.addHipRoof(0, 0, TW, TD, H, roofPitch, H11_ROOF_OVERHANG, 0.2, ceilings);

  // --- House 11 Rooftop Solar PV Arrays (~17.1 kWp: 38 × 450 Wp full-black panels on West + South slopes) ---
  // World orientation (-86.7°): local +Z faces true compass WEST (266.7°); local +X faces true compass SOUTH (176.7°)
  const solarCells = new MeshBuilder();
  const solarFrame = new MeshBuilder();
  const roofHw = TW / 2 + H11_ROOF_OVERHANG; // 12.14
  const roofHd = TD / 2 + H11_ROOF_OVERHANG; // 8.29
  const roofRidgeHalf = roofHw - roofHd; // 3.85
  const roofRidgeTop = H + roofHd * roofPitch + 0.2; // 5.7357
  const panelW = 1.13;
  const panelGap = 0.03;
  const panelPitch = panelW + panelGap; // 1.16
  const panelLenHoriz = 1.76 / Math.hypot(1, roofPitch); // 1.671m horizontal projection
  const liftY = 0.10; // mounting rail clearance above terracotta tiles
  const frameT = 0.038;
  const frameBorder = 0.035;

  // Helper: add one sloped panel on the West (+Z) hip slope
  const addWestSlopePanel = (cx, zTop) => {
    const zBot = zTop + panelLenHoriz;
    const x0 = cx - panelW / 2;
    const x1 = cx + panelW / 2;
    const yTop = roofRidgeTop - zTop * roofPitch + liftY;
    const yBot = roofRidgeTop - zBot * roofPitch + liftY;
    // Aluminum frame backing & outer bevel box (top & bottom quads + 4 side rims)
    solarFrame.addQuad([x0, yBot, zBot], [x1, yBot, zBot], [x1, yTop, zTop], [x0, yTop, zTop]);
    solarFrame.addQuad([x0, yBot - frameT, zBot], [x0, yTop - frameT, zTop], [x1, yTop - frameT, zTop], [x1, yBot - frameT, zBot]);
    solarFrame.addQuad([x0, yBot - frameT, zBot], [x1, yBot - frameT, zBot], [x1, yBot, zBot], [x0, yBot, zBot]);
    solarFrame.addQuad([x1, yTop - frameT, zTop], [x0, yTop - frameT, zTop], [x0, yTop, zTop], [x1, yTop, zTop]);
    solarFrame.addQuad([x0, yTop - frameT, zTop], [x0, yBot - frameT, zBot], [x0, yBot, zBot], [x0, yTop, zTop]);
    solarFrame.addQuad([x1, yBot - frameT, zBot], [x1, yTop - frameT, zTop], [x1, yTop, zTop], [x1, yBot, zBot]);
    // Recessed glossy dark monocrystalline PV glass face (slightly proud by 4mm)
    const gx0 = x0 + frameBorder, gx1 = x1 - frameBorder;
    const gzTop = zTop + frameBorder, gzBot = zBot - frameBorder;
    const gyTop = roofRidgeTop - gzTop * roofPitch + liftY + 0.004;
    const gyBot = roofRidgeTop - gzBot * roofPitch + liftY + 0.004;
    solarCells.addQuad([gx0, gyBot, gzBot], [gx1, gyBot, gzBot], [gx1, gyTop, gzTop], [gx0, gyTop, gzTop]);
  };

  // Helper: add one sloped panel on the South (+X) hip slope
  const addSouthSlopePanel = (cz, xTop) => {
    const xBot = xTop + panelLenHoriz;
    const z0 = cz - panelW / 2;
    const z1 = cz + panelW / 2;
    const yTop = roofRidgeTop - (xTop - roofRidgeHalf) * roofPitch + liftY;
    const yBot = roofRidgeTop - (xBot - roofRidgeHalf) * roofPitch + liftY;
    solarFrame.addQuad([xBot, yBot, z1], [xBot, yBot, z0], [xTop, yTop, z0], [xTop, yTop, z1]);
    solarFrame.addQuad([xBot, yBot - frameT, z0], [xBot, yBot - frameT, z1], [xTop, yTop - frameT, z1], [xTop, yTop - frameT, z0]);
    solarFrame.addQuad([xBot, yBot - frameT, z1], [xBot, yBot - frameT, z0], [xBot, yBot, z0], [xBot, yBot, z1]);
    solarFrame.addQuad([xTop, yTop - frameT, z0], [xTop, yTop - frameT, z1], [xTop, yTop, z1], [xTop, yTop, z0]);
    solarFrame.addQuad([xTop, yTop - frameT, z1], [xBot, yBot - frameT, z1], [xBot, yBot, z1], [xTop, yTop, z1]);
    solarFrame.addQuad([xBot, yBot - frameT, z0], [xTop, yTop - frameT, z0], [xTop, yTop, z0], [xBot, yBot, z0]);
    const gz0 = z0 + frameBorder, gz1 = z1 - frameBorder;
    const gxTop = xTop + frameBorder, gxBot = xBot - frameBorder;
    const gyTop = roofRidgeTop - (gxTop - roofRidgeHalf) * roofPitch + liftY + 0.004;
    const gyBot = roofRidgeTop - (gxBot - roofRidgeHalf) * roofPitch + liftY + 0.004;
    solarCells.addQuad([gxBot, gyBot, gz1], [gxBot, gyBot, gz0], [gxTop, gyTop, gz0], [gxTop, gyTop, gz1]);
  };

  // West slope (+Z): 25 panels (14 lower + 11 upper = 11.25 kWp)
  for (const [count, zTop] of [[14, 5.15], [11, 3.35]]) {
    const startX = -((count - 1) * panelPitch) / 2;
    for (let i = 0; i < count; i++) {
      addWestSlopePanel(startX + i * panelPitch, zTop);
    }
    // Twin black aluminum mounting rails under each row
    for (const rOff of [0.35, panelLenHoriz - 0.35]) {
      const rz = zTop + rOff;
      const ry = roofRidgeTop - rz * roofPitch + liftY - frameT - 0.025;
      solarFrame.addBox(0, ry, rz, count * panelPitch, 0.035, 0.04);
    }
  }

  // South slope (+X): 13 panels (8 lower + 5 upper = 5.85 kWp)
  for (const [count, xTop] of [[8, 9.20], [5, 7.40]]) {
    const startZ = -((count - 1) * panelPitch) / 2;
    for (let i = 0; i < count; i++) {
      addSouthSlopePanel(startZ + i * panelPitch, xTop);
    }
    for (const rOff of [0.35, panelLenHoriz - 0.35]) {
      const rx = xTop + rOff;
      const ry = roofRidgeTop - (rx - roofRidgeHalf) * roofPitch + liftY - frameT - 0.025;
      solarFrame.addBox(rx, ry, 0, 0.04, 0.035, count * panelPitch);
    }
  }

  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene('House11');
  attachWindowLeaves(doc, scene, buffer, windowLeafSink, { frameColor: m.joinery, frameRoughness: 0.36, frameMetalness: 0.10 });
  windowLeafSink = [];
  attachMesh(doc, scene, buffer, 'walls_ext', wallsExt, { color: m.extMain, roughness: 0.92 });
  attachMesh(doc, scene, buffer, 'walls_int', wallsInt, { color: m.intWall, roughness: 0.92 });
  attachMesh(doc, scene, buffer, 'colonnade', colonnade, { color: m.extMain, roughness: 0.90 });
  attachMesh(doc, scene, buffer, 'floors_tile', floorsTile, { color: '#e2dbd0', roughness: 0.78 });
  attachMesh(doc, scene, buffer, 'terrace', terrace, { color: m.terraceDeck, roughness: 0.82 });
  attachMesh(doc, scene, buffer, 'ceilings', ceilings, { color: '#f7f4ee', roughness: 0.95 });
  attachMesh(doc, scene, buffer, 'roof', roof, { color: m.roof, roughness: 0.82 });
  attachMesh(doc, scene, buffer, 'solar_cells', solarCells, { color: '#141d2b', roughness: 0.14, metalness: 0.42 });
  attachMesh(doc, scene, buffer, 'solar_frame', solarFrame, { color: '#1f242b', roughness: 0.45, metalness: 0.65 });
  attachMesh(doc, scene, buffer, 'joinery', joinery, { color: m.joinery, roughness: 0.36, metalness: 0.10 });
  attachMesh(doc, scene, buffer, 'doors', doors, { color: '#f0ece4', roughness: 0.75 });
  attachMesh(doc, scene, buffer, 'front_door', frontDoor, { color: m.frontDoor, roughness: 0.44, metalness: 0.14 });
  attachMesh(doc, scene, buffer, 'glass', glass, { color: '#9ec5d6', roughness: 0.08, metalness: 0.15, alpha: 0.30 });
  attachMesh(doc, scene, buffer, 'pool_basin', poolBasin, { color: '#3b8da8', roughness: 0.45 });
  attachMesh(doc, scene, buffer, 'pool_water', poolWater, { color: '#29b6d8', roughness: 0.08, metalness: 0.12, alpha: 0.68 });
  attachMesh(doc, scene, buffer, 'carport_timber', carportTimber, { color: '#8f6742', roughness: 0.78 });
  attachMesh(doc, scene, buffer, 'carport_footing', carportFooting, { color: '#b9b5ac', roughness: 0.92 });
  attachMesh(doc, scene, buffer, 'hvac_housing', hvacHousing, { color: '#d4d7dc', roughness: 0.45, metalness: 0.30 });
  attachMesh(doc, scene, buffer, 'hvac_dark', hvacDark, { color: '#252a30', roughness: 0.55, metalness: 0.40 });

  const io = new NodeIO();
  const outPath = path.resolve('protected-assets/models/house11.glb');
  await io.write(outPath, doc);
  const stat = await fs.stat(outPath);
  console.log(`Built ${outPath} (${(stat.size / 1024).toFixed(1)} KB)`);
}

await fs.mkdir(path.resolve('protected-assets/models'), { recursive: true });
await buildHouse9();
await buildHouse11();
