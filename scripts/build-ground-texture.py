#!/usr/bin/env python3
"""
Build the merged core ground texture: IGN BD ORTHO (20 cm) + latest drone orthophoto (~10 cm).

Output (world square X,Z in [-205, 205] m, image top = north = -Z):
  protected-assets/drone/ground-core-10cm.jpg  (4096 px, 10 cm/px)  - desktop
  protected-assets/drone/ground-core-20cm.jpg  (2048 px, 20 cm/px)  - low-power devices

Steps:
  1. Upsample the IGN 20 cm mosaic to 10 cm/px.
  2. Warp the drone photo into the same world frame using its `align` from data/site/site_config.json.
  3. Refine that alignment with SIFT feature matching against IGN (small similarity correction only).
  4. Colour-match the drone photo to IGN (Lab mean/std transfer) so the seam disappears.
  5. Feather the drone footprint edge (distance-transform alpha) and composite.

Usage:  python3 scripts/build-ground-texture.py [--capture 2026-07-clean] [--no-refine]
Needs:  pip install opencv-python-headless numpy
"""
import argparse
import json
import os
import sys

import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DRONE_DIR = os.path.join(ROOT, 'protected-assets', 'drone')
HALF = 205.0          # world half-size covered by the IGN 20 cm mosaic
OUT_PX = 4096         # 410 m / 4096 px ~ 10 cm/px
FEATHER_M = 12.0      # edge blend width
COLOUR_STRENGTH = 0.75
MAX_FIX_M = 6.0       # refuse refinements larger than this (likely a bad match)


def world_to_out(px_m):
    """Affine: world (x, z) -> output pixel (col, row)."""
    s = 1.0 / px_m
    return np.array([[s, 0, HALF * s], [0, s, HALF * s]], dtype=np.float64)


def drone_world_affine(align, w, h):
    """Affine: drone pixel (col, row) -> world (x, z), matching DroneOverlayMesh in Scene3D.tsx."""
    W, H = align['widthM'], align['heightM']
    rad = np.deg2rad(align['rotationDeg'])
    c, s = np.cos(rad), np.sin(rad)
    # rx = (col/w - 0.5) W ; rz = (row/h - 0.5) H
    # x = dx + rx c - rz s ; z = dz + rx s + rz c
    sx, sz = W / w, H / h
    return np.array([
        [c * sx, -s * sz, align['x'] - c * W / 2 + s * H / 2],
        [s * sx, c * sz, align['z'] - s * W / 2 - c * H / 2],
    ], dtype=np.float64)


def compose(a, b):
    """a ∘ b for 2x3 affines (apply b, then a)."""
    A = np.vstack([a, [0, 0, 1]])
    B = np.vstack([b, [0, 0, 1]])
    return (A @ B)[:2]


def refine(ign_gray, drone_gray, mask):
    """Similarity (in output-pixel space) mapping the warped drone onto IGN, or None."""
    sift = cv2.SIFT_create(nfeatures=6000)
    k1, d1 = sift.detectAndCompute(drone_gray, (mask > 0).astype(np.uint8) * 255)
    k2, d2 = sift.detectAndCompute(ign_gray, (mask > 0).astype(np.uint8) * 255)
    if d1 is None or d2 is None:
        return None, 0
    matches = cv2.BFMatcher().knnMatch(d1, d2, k=2)
    good = [m for m, n in (p for p in matches if len(p) == 2) if m.distance < 0.75 * n.distance]
    if len(good) < 30:
        return None, len(good)
    src = np.float32([k1[m.queryIdx].pt for m in good])
    dst = np.float32([k2[m.trainIdx].pt for m in good])
    M, inl = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC, ransacReprojThreshold=4.0, maxIters=5000)
    return M, int(inl.sum()) if inl is not None else 0


def lab_transfer(src, ref, mask, strength):
    s = cv2.cvtColor(src, cv2.COLOR_BGR2LAB).astype(np.float32)
    r = cv2.cvtColor(ref, cv2.COLOR_BGR2LAB).astype(np.float32)
    m = mask > 0
    out = s.copy()
    for ch in range(3):
        sm, ss = s[..., ch][m].mean(), s[..., ch][m].std() + 1e-6
        rm, rs = r[..., ch][m].mean(), r[..., ch][m].std() + 1e-6
        moved = (s[..., ch] - sm) * (rs / ss) + rm
        out[..., ch] = s[..., ch] + (moved - s[..., ch]) * strength
    return cv2.cvtColor(np.clip(out, 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--capture', default='2026-07-clean')
    ap.add_argument('--no-refine', action='store_true')
    args = ap.parse_args()

    cfg = json.load(open(os.path.join(ROOT, 'data', 'site', 'site_config.json'), encoding='utf-8'))
    cap = next((c for c in cfg['droneCaptures'] if c['id'] == args.capture), None)
    if not cap:
        sys.exit(f'capture {args.capture} not in site_config.json')

    ign = cv2.imread(os.path.join(DRONE_DIR, 'ign-ortho-20cm.jpg'))
    base = cv2.resize(ign, (OUT_PX, OUT_PX), interpolation=cv2.INTER_LANCZOS4)
    px_m = 2 * HALF / OUT_PX

    drone = cv2.imread(os.path.join(DRONE_DIR, os.path.basename(cap['url'])))
    dh, dw = drone.shape[:2]
    # drone pixel -> output pixel
    d2o = compose(world_to_out(px_m), drone_world_affine(cap['align'], dw, dh))
    warp = lambda img, M, interp=cv2.INTER_LANCZOS4: cv2.warpAffine(
        img, M, (OUT_PX, OUT_PX), flags=interp, borderMode=cv2.BORDER_CONSTANT, borderValue=0)

    valid_src = np.full((dh, dw), 255, np.uint8)
    # Drop near-black no-data borders, if any.
    valid_src[cv2.cvtColor(drone, cv2.COLOR_BGR2GRAY) < 6] = 0
    valid_src = cv2.erode(valid_src, np.ones((5, 5), np.uint8))

    fix_note = 'alignment refinement skipped'
    if not args.no_refine:
        sc = 0.25  # match at 40 cm/px
        small = lambda im: cv2.resize(im, None, fx=sc, fy=sc, interpolation=cv2.INTER_AREA)
        d_w = warp(drone, d2o)
        m_w = warp(valid_src, d2o, cv2.INTER_NEAREST)
        g1 = cv2.createCLAHE(2.0, (8, 8)).apply(cv2.cvtColor(small(d_w), cv2.COLOR_BGR2GRAY))
        g2 = cv2.createCLAHE(2.0, (8, 8)).apply(cv2.cvtColor(small(base), cv2.COLOR_BGR2GRAY))
        M, inliers = refine(g1, g2, small(m_w))
        if M is not None and inliers >= 40:
            scale = float(np.hypot(M[0, 0], M[1, 0]))
            rot = float(np.degrees(np.arctan2(M[1, 0], M[0, 0])))
            cx = cy = OUT_PX * sc / 2
            moved = M @ np.array([cx, cy, 1.0]) - np.array([cx, cy])
            shift_m = float(np.hypot(*moved)) * px_m / sc
            if shift_m <= MAX_FIX_M and abs(rot) < 3 and abs(scale - 1) < 0.03:
                S = np.array([[sc, 0, 0], [0, sc, 0], [0, 0, 1]])
                Mf = np.linalg.inv(S) @ np.vstack([M, [0, 0, 1]]) @ S
                d2o = compose(Mf[:2], d2o)
                fix_note = f'refined: shift {shift_m:.2f} m, rot {rot:+.2f}°, scale {scale:.4f}, {inliers} inliers'
            else:
                fix_note = f'refinement rejected (shift {shift_m:.2f} m, rot {rot:+.2f}°, scale {scale:.4f})'
        else:
            fix_note = f'refinement skipped ({inliers} inliers)'

    d_w = warp(drone, d2o)
    m_w = warp(valid_src, d2o, cv2.INTER_NEAREST)
    d_w = lab_transfer(d_w, base, cv2.erode(m_w, np.ones((41, 41), np.uint8)), COLOUR_STRENGTH)

    dist = cv2.distanceTransform((m_w > 0).astype(np.uint8), cv2.DIST_L2, 5) * px_m
    t = np.clip(dist / FEATHER_M, 0, 1)
    alpha = (t * t * (3 - 2 * t))[..., None]
    out = (d_w.astype(np.float32) * alpha + base.astype(np.float32) * (1 - alpha)).astype(np.uint8)

    hi = os.path.join(DRONE_DIR, 'ground-core-10cm.jpg')
    lo = os.path.join(DRONE_DIR, 'ground-core-20cm.jpg')
    cv2.imwrite(hi, out, [cv2.IMWRITE_JPEG_QUALITY, 86, cv2.IMWRITE_JPEG_PROGRESSIVE, 1])
    cv2.imwrite(lo, cv2.resize(out, (2048, 2048), interpolation=cv2.INTER_AREA),
                [cv2.IMWRITE_JPEG_QUALITY, 86, cv2.IMWRITE_JPEG_PROGRESSIVE, 1])
    print(f'{cap["id"]}: {fix_note}')
    print(f'wrote {hi} ({os.path.getsize(hi) // 1024} KB), {lo} ({os.path.getsize(lo) // 1024} KB)')
    # Print the final drone->world affine so site_config align can be updated if refined.
    o2w = np.linalg.inv(np.vstack([world_to_out(px_m), [0, 0, 1]]))
    print('drone->world affine:', np.round(compose(o2w[:2], d2o), 6).tolist())


if __name__ == '__main__':
    main()
