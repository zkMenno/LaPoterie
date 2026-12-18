#!/usr/bin/env python3
"""
Rectify the drone captures onto IGN BD ORTHO with a projective (homography) warp.

Why: a drone photo is a perspective image. `align` in site_config.json (shift, scale, rotation)
cannot remove its keystone, so ground features in the photo sat 1-5 m off their true position.
The error grew towards the edges, which made IGN-accurate neighbours look misplaced.

What it does, per capture:
  1. Read the untouched original from protected-assets/drone/raw/<id>.jpg (copied there on first run).
  2. Place it in the world with its `align` (unchanged), at 20 cm/px.
  3. Match 20 m edge-gradient patches against IGN BD ORTHO 20 cm (normalised cross-correlation).
  4. Fit a world->world homography with RANSAC (1.2 m) on the matched ground patches.
  5. Re-sample the original into the SAME `align` rectangle, through that homography.
     Pixels the photo no longer covers are filled from IGN (colour-matched), so no black slivers.

Result: same file names, same `align`, so no code or config change. Run the ground texture build
after this:  python3 scripts/build-ground-texture.py

Limits (say so in reviews): roofs and tree crowns still lean away from the drone (relief
displacement, ~0.5 m per 10 m of height and distance). Only ground-level features are corrected.

Usage:  python3 scripts/rectify-drone.py [--capture ID ...] [--report report.json]
Needs:  pip install opencv-python-headless numpy
"""
import argparse
import json
import os
import shutil
import sys

import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DRONE_DIR = os.path.join(ROOT, 'protected-assets', 'drone')
RAW_DIR = os.path.join(DRONE_DIR, 'raw')
HALF = 205.0   # IGN 20 cm mosaic covers world [-205, 205] m
PX = 0.2       # matching grid, m/px
N = int(2 * HALF / PX)
TPL = 100      # template 20 m
SEARCH = 50    # +-10 m
STEP = 40      # 8 m grid
RANSAC_M = 1.2
MIN_INLIERS = 20
# Edited copies of the same photo reuse the source photo's fit, so both stay pixel-identical in place.
SHARED_FIT = {'2026-07-clean': '2026-07'}


def world_to_px():
    s = 1.0 / PX
    return np.array([[s, 0, HALF * s], [0, s, HALF * s], [0, 0, 1]], dtype=np.float64)


def drone_world(align, w, h):
    """3x3: drone pixel (col, row) -> world (x, z). Same maths as DroneOverlayMesh in Scene3D.tsx."""
    W, H = align['widthM'], align['heightM']
    rad = np.deg2rad(align['rotationDeg'])
    c, s = np.cos(rad), np.sin(rad)
    sx, sz = W / w, H / h
    return np.array([
        [c * sx, -s * sz, align['x'] - c * W / 2 + s * H / 2],
        [s * sx, c * sz, align['z'] - s * W / 2 - c * H / 2],
        [0, 0, 1],
    ], dtype=np.float64)


def grad(img):
    g = cv2.GaussianBlur(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32), (0, 0), 2)
    m = np.hypot(cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1))
    return m / (m.mean() + 1e-6)


def match_flow(photo_w, valid_w, ign):
    """Return rows (x, z, dx, dz, score) in metres: photo feature at (x, z) is at (x+dx, z+dz) in IGN."""
    g1, g2 = grad(photo_w), grad(ign)
    rows = []
    h = TPL // 2
    for cy in range(SEARCH + h, N - SEARCH - h, STEP):
        for cx in range(SEARCH + h, N - SEARCH - h, STEP):
            if valid_w[cy - h:cy + h, cx - h:cx + h].min() == 0:
                continue
            t = g1[cy - h:cy + h, cx - h:cx + h]
            if t.std() < 0.6:
                continue
            r = cv2.matchTemplate(g2[cy - h - SEARCH:cy + h + SEARCH, cx - h - SEARCH:cx + h + SEARCH],
                                  t, cv2.TM_CCOEFF_NORMED)
            _, mx, _, loc = cv2.minMaxLoc(r)
            r2 = r.copy()
            cv2.circle(r2, loc, 8, -1, -1)
            if mx < 0.35 or mx - r2.max() < 0.06:
                continue
            rows.append((cx * PX - HALF, cy * PX - HALF, (loc[0] - SEARCH) * PX, (loc[1] - SEARCH) * PX, mx))
    return np.array(rows, dtype=np.float64).reshape(-1, 5)


def fit(rows):
    src = rows[:, :2].astype(np.float32)
    dst = (rows[:, :2] + rows[:, 2:4]).astype(np.float32)
    Hc, inl = cv2.findHomography(src, dst, cv2.RANSAC, RANSAC_M, maxIters=20000, confidence=0.999)
    if Hc is None:
        return None, None, None
    inl = inl.ravel() > 0
    res = np.hypot(*(cv2.perspectiveTransform(src[None], Hc)[0] - dst).T)
    return Hc, inl, res


def lab_match(src, ref, mask):
    s = cv2.cvtColor(src, cv2.COLOR_BGR2LAB).astype(np.float32)
    r = cv2.cvtColor(ref, cv2.COLOR_BGR2LAB).astype(np.float32)
    m = mask > 0
    for ch in range(3):
        sm, ss = s[..., ch][m].mean(), s[..., ch][m].std() + 1e-6
        rm, rs = r[..., ch][m].mean(), r[..., ch][m].std() + 1e-6
        s[..., ch] = (s[..., ch] - sm) * (rs / ss) + rm
    return cv2.cvtColor(np.clip(s, 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR)


def rectify(cap, ign_full, fixed_h=None):
    name = os.path.basename(cap['url'])
    raw_path = os.path.join(RAW_DIR, name)
    out_path = os.path.join(DRONE_DIR, name)
    if not os.path.exists(raw_path):
        os.makedirs(RAW_DIR, exist_ok=True)
        shutil.copy2(out_path, raw_path)
    raw = cv2.imread(raw_path)
    h, w = raw.shape[:2]
    D2W = drone_world(cap['align'], w, h)
    W2P = world_to_px()

    # Two passes: the second matches the already-corrected photo, so its search finds more patches.
    Hc = np.eye(3) if fixed_h is None else fixed_h
    rows = None
    for _ in range(0 if fixed_h is not None else 2):
        M = W2P @ Hc @ D2W
        photo_w = cv2.warpPerspective(raw, M, (N, N), flags=cv2.INTER_AREA)
        valid_w = cv2.warpPerspective(np.full((h, w), 255, np.uint8), M, (N, N), flags=cv2.INTER_NEAREST)
        rows = match_flow(photo_w, valid_w, ign_full)
        if len(rows) < MIN_INLIERS:
            break
        H2, inl, res = fit(rows)
        if H2 is None or inl.sum() < MIN_INLIERS:
            break
        Hc = H2 @ Hc
    # Final residuals of the corrected photo against IGN.
    M = W2P @ Hc @ D2W
    photo_w = cv2.warpPerspective(raw, M, (N, N), flags=cv2.INTER_AREA)
    valid_w = cv2.warpPerspective(np.full((h, w), 255, np.uint8), M, (N, N), flags=cv2.INTER_NEAREST)
    after = match_flow(photo_w, valid_w, ign_full)
    before_M = W2P @ D2W
    before = match_flow(cv2.warpPerspective(raw, before_M, (N, N), flags=cv2.INTER_AREA),
                        cv2.warpPerspective(np.full((h, w), 255, np.uint8), before_M, (N, N),
                                            flags=cv2.INTER_NEAREST), ign_full)

    def stats(r):
        if len(r) == 0:
            return None
        _, inl, _ = fit(r) if len(r) >= 8 else (None, np.ones(len(r), bool), None)
        L = np.hypot(r[:, 2], r[:, 3])[inl]
        return {'patches': int(inl.sum()), 'medianM': round(float(np.median(L)), 2),
                'p90M': round(float(np.percentile(L, 90)), 2)}

    report = {'capture': cap['id'], 'before': stats(before), 'after': stats(after)}
    if np.allclose(Hc, np.eye(3)):
        report['skipped'] = 'not enough matched ground patches; image left as is'
        return report, None

    # Re-sample into the same align rectangle: output pixel -> world (D2W) -> raw pixel (inv(Hc @ D2W)).
    P = np.linalg.inv(Hc @ D2W) @ D2W  # output pixel -> raw pixel
    out = cv2.warpPerspective(raw, P, (w, h), flags=cv2.INTER_LANCZOS4 | cv2.WARP_INVERSE_MAP)
    covered = cv2.warpPerspective(np.full((h, w), 255, np.uint8), P, (w, h),
                                  flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP)
    covered = cv2.erode(covered, np.ones((3, 3), np.uint8))
    if covered.min() == 0:
        ign_in = cv2.warpPerspective(ign_full, W2P @ D2W, (w, h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
        ign_in = lab_match(ign_in, out, cv2.erode(covered, np.ones((31, 31), np.uint8)))
        a = cv2.GaussianBlur(covered.astype(np.float32) / 255, (0, 0), 3)[..., None]
        a = np.where(covered[..., None] > 0, np.maximum(a, 0.0), 0.0)
        out = (out.astype(np.float32) * a + ign_in.astype(np.float32) * (1 - a)).astype(np.uint8)
        report['ignFillPct'] = round(100 * float((covered == 0).mean()), 2)
    cv2.imwrite(out_path, out, [cv2.IMWRITE_JPEG_QUALITY, 88, cv2.IMWRITE_JPEG_PROGRESSIVE, 1])
    report['homographyWorld'] = np.round(Hc / Hc[2, 2], 8).tolist()
    return report, Hc


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--capture', nargs='*')
    ap.add_argument('--report', default=None)
    args = ap.parse_args()
    cfg = json.load(open(os.path.join(ROOT, 'data', 'site', 'site_config.json'), encoding='utf-8'))
    ign_full = cv2.imread(os.path.join(DRONE_DIR, 'ign-ortho-20cm.jpg'))
    if ign_full.shape[0] != N:
        ign_full = cv2.resize(ign_full, (N, N), interpolation=cv2.INTER_AREA)
    reports = []
    fits = {}
    caps = sorted(cfg['droneCaptures'], key=lambda c: c['id'] in SHARED_FIT)
    for cap in caps:
        if args.capture and cap['id'] not in args.capture:
            continue
        src = SHARED_FIT.get(cap['id'])
        if src and fits.get(src) is None:
            sys.exit(f"{cap['id']} reuses the fit of {src}: rectify {src} in the same run, and it must fit")
        rep, Hc = rectify(cap, ign_full, fits.get(src) if src else None)
        if src:
            rep['fitFrom'] = src
        fits[cap['id']] = Hc
        print(json.dumps({k: v for k, v in rep.items() if k != 'homographyWorld'}))
        reports.append(rep)
    if args.report:
        json.dump(reports, open(args.report, 'w'), indent=1)


if __name__ == '__main__':
    sys.exit(main())
