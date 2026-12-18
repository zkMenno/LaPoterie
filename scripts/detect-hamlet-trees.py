#!/usr/bin/env python3
"""
Detect neighbours' trees on the rectified ground photo and write them to site_context.json
`hamletTrees` (ids `ht-*`). Replaces the #87 detections, which often sat on crown shadows or lawn.

Canopy test, per pixel, on ground-core-10cm.jpg (Lab, 3 px blur):
  green   a* < A_MAX          (crowns are greener than dry lawn and roofs)
  lit     L_MIN < L < L_MAX   (shadows are darker, bare ground and roofs brighter)
  not blue b* > B_MIN         (shadows on grass are blue)
  rough   mean |Laplacian| over 2 m > TEX_MIN  (crowns are textured; mown grass and meadows are smooth)
Crowns: watershed on the distance transform of the canopy mask (seeds >= SEED_SEP_M apart).
Radius = sqrt(area / pi), 0.9-7.5 m. Height = 1.9 r + 2.2 m (3-14 m), as in #87 (estimate).
Crowns under SHRUB_MAX_R_M are bushes (type 'shrub', no trunk, 1.2 r + 0.8 m tall).
Site trees on neighbours' land with < 15 % canopy under their crown (bare lawn) are dropped.

Kept only where #87 put them: within NEAR_BUILDING_M of a neighbour building, not on our plots,
fields, woodlands, roads, buildings or hedgerows, not inside an existing site tree.
IGN field-edge oaks (`t-field-oak-*`) and other non-`ht-` hamlet trees are kept as they are.

Usage: python3 scripts/detect-hamlet-trees.py [--preview out.jpg]
"""
import argparse
import json
import os

import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CTX = os.path.join(ROOT, 'data', 'site', 'site_context.json')
CFG = os.path.join(ROOT, 'data', 'site', 'site_config.json')
PHOTO = os.path.join(ROOT, 'protected-assets', 'drone', 'ground-core-10cm.jpg')
HALF = 205.0
A_MAX, L_MIN, L_MAX, B_MIN, TEX_MIN = -3.0, 32.0, 120.0, -8.5, 6.5
B_MIN_IGN = -15.0   # outside the drone photo: IGN crowns are darker and bluer; texture still rules out shadows
SEED_SEP_M = 4.0
MIN_AREA_M2 = 3.0
NEAR_BUILDING_M = 80.0
HEDGEROW_BUFFER_M = 3.0
SITE_TREE_MIN_CANOPY = 0.15
SHRUB_MAX_R_M = 1.6   # smaller crowns are garden bushes: no trunk, 1.5-3 m tall (est.)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--preview')
    args = ap.parse_args()
    ctx = json.load(open(CTX, encoding='utf-8'))
    cfg = json.load(open(CFG, encoding='utf-8'))
    img = cv2.imread(PHOTO)
    n = img.shape[0]
    px_m = 2 * HALF / n
    to_px = lambda pts: np.array([[(x + HALF) / px_m, (z + HALF) / px_m] for x, z in pts], np.int32)

    # Canopy mask
    lab = cv2.cvtColor(cv2.GaussianBlur(img, (0, 0), 3), cv2.COLOR_BGR2LAB).astype(np.float32)
    L, a, b = lab[..., 0], lab[..., 1] - 128, lab[..., 2] - 128
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
    tex = cv2.blur(np.abs(cv2.Laplacian(cv2.GaussianBlur(g, (0, 0), 1), cv2.CV_32F, ksize=3)), (21, 21))
    cap = next(c for c in cfg['droneCaptures'] if c['id'] == '2026-07-clean')['align']
    rad = np.deg2rad(cap['rotationDeg'])
    hw, hh = cap['widthM'] / 2 - 6, cap['heightM'] / 2 - 6  # minus the blend edge
    corners = [(cap['x'] + u * hw * np.cos(rad) - v * hh * np.sin(rad), cap['z'] + u * hw * np.sin(rad) + v * hh * np.cos(rad))
               for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    in_drone = np.zeros((n, n), np.uint8)
    cv2.fillPoly(in_drone, [to_px(corners)], 1)
    b_min = np.where(in_drone > 0, B_MIN, B_MIN_IGN)
    canopy = ((a < A_MAX) & (L > L_MIN) & (L < L_MAX) & (b > b_min) & (tex > TEX_MIN)).astype(np.uint8)
    canopy = cv2.morphologyEx(canopy, cv2.MORPH_OPEN, np.ones((7, 7), np.uint8))
    canopy = cv2.morphologyEx(canopy, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))

    # Allowed area: near a neighbour building, minus everything that is not a neighbour's garden.
    near = np.zeros((n, n), np.uint8)
    block = np.zeros((n, n), np.uint8)
    for nb in ctx['neighbors']:
        if nb.get('footprint'):
            cv2.fillPoly(near, [to_px(nb['footprint'])], 1)
            cv2.fillPoly(block, [to_px(nb['footprint'])], 1)
    near = (cv2.distanceTransform(1 - near, cv2.DIST_L2, 5) * px_m <= NEAR_BUILDING_M).astype(np.uint8)
    for p in cfg['parcels']:
        cv2.fillPoly(block, [to_px(p['points'])], 1)
    for key in ('fields', 'woodlands', 'water'):
        for f in ctx.get(key, []):
            pts = f.get('points') or f.get('polygon')
            if pts and len(pts) >= 3:
                cv2.fillPoly(block, [to_px(pts)], 1)
    for r in ctx.get('roads', []) + ctx.get('driveways', []):
        w = max(1, int((r.get('widthM', 4) / 2 + 0.5) / px_m))
        cv2.polylines(block, [to_px(r['points'])], False, 1, w * 2)
    for h in ctx.get('hedges', []):
        cv2.polylines(block, [to_px(h['points'])], False, 1, int((h.get('widthM', 2.0) + 2 * HEDGEROW_BUFFER_M) / px_m))
    for h in ctx.get('hedgerows', []):
        cv2.polylines(block, [to_px(h['points'])], False, 1, int(2 * HEDGEROW_BUFFER_M / px_m))
    allowed = near & (1 - block)
    mask = canopy & allowed

    # Split into crowns
    dist = cv2.distanceTransform(mask, cv2.DIST_L2, 5)
    sep = int(SEED_SEP_M / px_m)
    peaks = (dist == cv2.dilate(dist, np.ones((sep, sep), np.uint8))) & (dist * px_m > 0.8)
    nlab, markers = cv2.connectedComponents(peaks.astype(np.uint8))
    markers = markers + 1
    markers[mask == 0] = 0
    markers[(mask > 0) & ~peaks] = 0
    unknown = (mask > 0) & (markers == 0)
    markers[(mask == 0)] = 1  # background
    markers = markers.astype(np.int32)
    markers[unknown] = 0
    ws = cv2.watershed(cv2.cvtColor((mask * 255).astype(np.uint8), cv2.COLOR_GRAY2BGR), markers)

    # Site trees on neighbours' land that stand on bare lawn (no canopy under the crown) are dropped;
    # the crowns that are really there come back as ht- trees below.
    ours = np.zeros((n, n), np.uint8)
    for p in cfg['parcels']:
        cv2.fillPoly(ours, [to_px(p['points'])], 1)
    dropped = []
    site_trees = []
    for t in ctx['trees']:
        c = (int((t['x'] + HALF) / px_m), int((t['z'] + HALF) / px_m))
        disk = np.zeros((n, n), np.uint8)
        cv2.circle(disk, c, max(2, int(t['radiusM'] / px_m)), 1, -1)
        frac = float(canopy[disk > 0].mean())
        if not ours[c[1], c[0]] and frac < SITE_TREE_MIN_CANOPY:
            dropped.append(f"{t['id']} ({frac:.0%})")
            continue
        site_trees.append(t)
    ctx['trees'] = site_trees
    if dropped:
        print('dropped site trees on bare ground:', ', '.join(dropped))
    found = []
    for lbl in range(2, nlab + 1):
        ys, xs = np.nonzero(ws == lbl)
        area = len(xs) * px_m * px_m
        if area < MIN_AREA_M2:
            continue
        x = float(xs.mean() * px_m - HALF)
        z = float(ys.mean() * px_m - HALF)
        r = float(np.clip(np.sqrt(area / np.pi), 0.9, 7.5))
        if any(np.hypot(t['x'] - x, t['z'] - z) < t['radiusM'] + 0.5 * r for t in site_trees):
            continue
        found.append((x, z, r))
    found.sort(key=lambda t: (round(t[1]), t[0]))

    keep = [t for t in ctx.get('hamletTrees', []) if not t['id'].startswith('ht-')]
    def item(i, x, z, r):
        shrub = r < SHRUB_MAX_R_M
        return {
            'id': f'ht-{i + 1:03d}',
            'label': f"Neighbour {'shrub' if shrub else 'tree'} (rectified drone photo, size est.)",
            'x': round(x, 2), 'z': round(z, 2),
            'heightM': round(float(np.clip(1.2 * r + 0.8, 1.5, 3.0) if shrub else np.clip(1.9 * r + 2.2, 3, 14)), 1),
            'radiusM': round(r, 2),
            'type': 'shrub' if shrub else 'deciduous',
        }
    new = [item(i, *f) for i, f in enumerate(found)]
    old_n = len(ctx.get('hamletTrees', [])) - len(keep)
    ctx['hamletTrees'] = keep + new
    json.dump(ctx, open(CTX, 'w', encoding='utf-8'), indent=2, ensure_ascii=False)
    open(CTX, 'a', encoding='utf-8').write('\n')
    print(f'ht- trees: {old_n} -> {len(new)}')

    if args.preview:
        vis = img.copy()
        vis[mask > 0] = (0.6 * vis[mask > 0] + [0, 0, 100]).astype(np.uint8)
        for t in new:
            c = (int((t['x'] + HALF) / px_m), int((t['z'] + HALF) / px_m))
            cv2.circle(vis, c, int(t['radiusM'] / px_m), (0, 255, 255), 3)
        for t in site_trees:
            c = (int((t['x'] + HALF) / px_m), int((t['z'] + HALF) / px_m))
            cv2.circle(vis, c, int(t['radiusM'] / px_m), (255, 0, 255), 3)
        cv2.imwrite(args.preview, vis)


if __name__ == '__main__':
    main()
