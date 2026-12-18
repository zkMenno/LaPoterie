#!/usr/bin/env python3
"""
One-off (idempotent) data move after scripts/rectify-drone.py (2026-12-16).

Site objects that were measured on the old, un-rectified ground photo move by the same correction
that moved the photo, so they stay on their crowns / slabs / edges. Objects that came from IGN,
the cadastre or the permit plans do not move.

Moves (full correction):  raised beds (#90), trees, hamletTrees auto-detected on the 2026-07 photo (#87), photo hedges and shrubs, mobile home, House 11 shed, driveways,
                          roadside bank points except the cadastre corner (see below).
Moves (blended):          gardenPlan. Weight 0 on the House 9 outline (a GardenLayer fit anchor and
                          plan-accurate), rising to 1 with distance (Gaussian, sigma GARDEN_SIGMA_M).
Does not move:            neighbours, woodlands, hedgerows, roads, fields, water (IGN BD TOPO / RPG),
                          hedge-neighbour-sw-path (IGN RPG), parcels, House 9, House 11.

Points outside the old photo's footprint came from IGN imagery, so they get no correction
(the photo's 12 m blend edge is ramped, like the ground texture).

The correction is a homography (old ground-core-10cm.jpg world -> rectified ground-core-10cm.jpg
world), fitted on 335 matched patches, residual median 0.11 m, p95 0.33 m.

Usage:  python3 scripts/apply-drone-rectify-shift.py
"""
import json
import os
import sys

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CTX = os.path.join(ROOT, 'data', 'site', 'site_context.json')
CFG = os.path.join(ROOT, 'data', 'site', 'site_config.json')
FRAME = 'ign-rectified-2026-12-16'

# Old ground photo -> rectified ground photo, world metres (x, z).
H = np.array([
    [1.022515247, -0.03221019861, -3.548529948],
    [0.002616069415, 1.01871251, -2.018470351],
    [0.0005281458656, 0.0003236618518, 1],
])
GARDEN_SIGMA_M = 6.0
FEATHER_M = 12.0          # same as build-ground-texture.py
BANK_CADASTRE_CORNER = 6  # bank point on the plot 9A cadastre vertex: never moves
BANK_SNAP_M = 1.0         # NW bank points: the rectified road edge is the cadastre line, so snap if farther
CADASTRE_NE_EDGE = [(-8.89, -78.78), (-7.41, -92.94), (2.48, -83.26), (11.41, -74.49), (19.06, -66.83),
                    (30.89, -56.44), (41.76, -47.47), (46.72, -43.43)]
KEEP_HEDGES = {'hedge-neighbour-sw-path'}


def load_h():
    return H / H[2, 2]


def apply_h(p):
    x, z = p
    v = load_h() @ np.array([x, z, 1.0])
    return v[0] / v[2], v[1] / v[2]


def photo_weight_fn(cfg):
    """1 inside the old drone footprint, ramping to 0 over FEATHER_M at its edge, 0 outside."""
    cap = next(c for c in cfg['droneCaptures'] if c['id'] == '2026-07-clean')
    a = cap['align']
    rad = np.deg2rad(a['rotationDeg'])
    c, s = np.cos(rad), np.sin(rad)

    def w(p):
        dx, dz = p[0] - a['x'], p[1] - a['z']
        lx = dx * c + dz * s
        lz = -dx * s + dz * c
        inside = min(a['widthM'] / 2 - abs(lx), a['heightM'] / 2 - abs(lz))
        t = float(np.clip(inside / FEATHER_M, 0, 1))
        return t * t * (3 - 2 * t)
    return w


def house9_outline():
    h9 = json.load(open(os.path.join(ROOT, 'data', 'site', 'house9.json'), encoding='utf-8'))['placement']
    th = np.deg2rad(h9['rotationDeg'])
    c, s = np.cos(th), np.sin(th)
    loc = [(-11.575, -7.12), (4.895, -7.12), (4.895, 7.12), (-4.895, 7.12), (-4.895, -2.07), (-11.575, -2.07)]
    return [(h9['x'] + x * c + z * s, h9['z'] - x * s + z * c) for x, z in loc]


def seg_dist(p, a, b):
    p, a, b = map(np.asarray, (p, a, b))
    ab = b - a
    t = np.clip(np.dot(p - a, ab) / np.dot(ab, ab), 0, 1)
    return float(np.linalg.norm(p - (a + t * ab))), a + t * ab


def poly_dist(p, poly):
    return min(seg_dist(p, a, b)[0] for a, b in zip(poly, poly[1:] + poly[:1]))


def main():
    ctx = json.load(open(CTX, encoding='utf-8'))
    cfg = json.load(open(CFG, encoding='utf-8'))
    if ctx.get('photoFrame') == FRAME:
        print('already applied')
        return 0
    wphoto = photo_weight_fn(cfg)
    moves = []

    def move(p, weight=1.0, tag=''):
        w = weight * wphoto(p)
        q = apply_h(p)
        out = [round(p[0] + (q[0] - p[0]) * w, 2), round(p[1] + (q[1] - p[1]) * w, 2)]
        moves.append((tag, float(np.hypot(out[0] - p[0], out[1] - p[1]))))
        return out

    for t in ctx['trees']:
        t['x'], t['z'] = move((t['x'], t['z']), tag=t['id'])
    for t in ctx.get('hamletTrees', []):
        if 'IGN' in t.get('label', ''):
            continue  # field-edge oaks drawn from the IGN ortho
        t['x'], t['z'] = move((t['x'], t['z']), tag=t['id'])
    # A photo-detected neighbour tree that now lands inside a site tree's crown is the same tree.
    dups = [t['id'] for t in ctx.get('hamletTrees', []) if t['id'].startswith('ht-') and any(
        np.hypot(s['x'] - t['x'], s['z'] - t['z']) < s['radiusM'] for s in ctx['trees'])]
    if dups:
        ctx['hamletTrees'] = [t for t in ctx['hamletTrees'] if t['id'] not in dups]
        print('dropped duplicate hamlet trees:', ', '.join(dups))
    for h in ctx['hedges']:
        if h['id'] in KEEP_HEDGES:
            continue
        h['points'] = [move(p, tag=h['id']) for p in h['points']]
    for key in ('mobileHome', 'shedH11'):
        o = ctx[key]
        o['x'], o['z'] = move((o['x'], o['z']), tag=key)
    for d in ctx['driveways']:
        d['points'] = [move(p, tag=d['id']) for p in d['points']]
    # Raised beds (#90) were measured on the old 2026-07 photo.
    for b in ctx.get('raisedBeds', {}).get('beds', []):
        b['x'], b['z'] = move((b['x'], b['z']), tag=b['id'])

    # Roadside bank: keep the cadastre corner; NE frontage and NW road-edge points follow the photo.
    for e in ctx['embankments']:
        old = [tuple(p) for p in e['points']]
        new = []
        for i, p in enumerate(old):
            if i == BANK_CADASTRE_CORNER:
                new.append(list(p))
                continue
            q = move(p, tag=e['id'])
            if i > BANK_CADASTRE_CORNER:
                d, foot = min((seg_dist(q, a, b) for a, b in zip(CADASTRE_NE_EDGE, CADASTRE_NE_EDGE[1:])),
                              key=lambda r: r[0])
                if d > BANK_SNAP_M:
                    q = [round(float(foot[0]), 2), round(float(foot[1]), 2)]
            new.append(q)
        # Snapping can land two end points on the same cadastre vertex: drop repeats (and their heights).
        keep = [i for i in range(len(new)) if i == len(new) - 1 or new[i] != new[i + 1]]  # keep the last of a run
        remap = dict(zip(old, new))
        new = [new[i] for i in keep]
        if isinstance(e.get('pointHeightsM'), list):
            e['pointHeightsM'] = [e['pointHeightsM'][i] for i in keep]
        e['points'] = new
        if e.get('clipPolygon'):
            e['clipPolygon'] = [remap.get(tuple(p), p) for p in e['clipPolygon']]
        if isinstance(e.get('highSidePoint'), list):
            e['highSidePoint'] = move(tuple(e['highSidePoint']), tag=e['id'])

    # Garden: hold at the House 9 outline, follow the photo further out.
    outline = house9_outline()

    def gmove(p, tag):
        d = poly_dist(p, outline)
        return move(p, 1 - np.exp(-d * d / (2 * GARDEN_SIGMA_M ** 2)), tag)

    g = ctx.get('gardenPlan')
    if g:
        for pl in g['plants']:
            pl['x'], pl['z'] = gmove((pl['x'], pl['z']), pl['id'])
        for sct in g['sectors']:
            sct['points'] = [gmove(p, 'sector') for p in sct['points']]
        for ew in g['earthworks']:
            ew['points'] = [gmove(p, ew['id']) for p in ew['points']]
            if ew.get('uphillPoint'):
                ew['uphillPoint'] = gmove(tuple(ew['uphillPoint']), ew['id'])
        g['photoRectifyNote'] = ('Moved with the rectified drone photo (2026-12-16): weight 0 at the House 9 '
                                 f'outline, Gaussian sigma {GARDEN_SIGMA_M} m. Re-import applies the same step.')

    ctx['photoFrame'] = FRAME
    json.dump(ctx, open(CTX, 'w', encoding='utf-8'), indent=2, ensure_ascii=False)
    open(CTX, 'a', encoding='utf-8').write('\n')
    L = np.array([m for _, m in moves])
    print(f'moved {len(L)} points: median {np.median(L):.2f} m, max {L.max():.2f} m')
    return 0


if __name__ == '__main__':
    sys.exit(main())
