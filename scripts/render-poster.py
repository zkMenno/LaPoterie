#!/usr/bin/env python3
"""
Render the boot-screen picture (public/boot/poster-*.jpg) from the running app.

The picture is the default start view (Site, Orbit: camera (38, 52, 42) → target (-6, -2, -30),
fov 48°), rendered 3:1 wide. index.html fits it to the window height and centres it, which matches
the 3D camera's vertical field of view at any window shape up to 3:1. So when the live scene fades
in, it lands on the same picture. Re-run this when the site view changes a lot.

Usage:
  DB_PATH=/tmp/lp.db PORT=3100 npm start &          # a local copy, any account state
  python3 scripts/render-poster.py http://localhost:3100/
Needs: pip install playwright opencv-python-headless && python3 -m playwright install chromium
"""
import asyncio
import os
import sys

import cv2
import numpy as np
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, 'public', 'boot')
H_FULL = 1080
SIZES = {'poster-1080.jpg': 1080, 'poster-640.jpg': 640}
QUALITY = 72

HIDE_UI = """
  #lp-boot { display: none !important; }
  body * { visibility: hidden !important; }
  canvas { visibility: visible !important; }
"""


async def main(url):
    async with async_playwright() as p:
        browser = await p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader',
                                                '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        page = await browser.new_page(viewport={'width': H_FULL * 3, 'height': H_FULL})
        await page.goto(url)
        # The house picker does not move the camera; HIDE_UI hides it. Boot screen gone = scene drawn. Then let shadows and late textures settle.
        await page.wait_for_function("!document.getElementById('lp-boot')", timeout=120000)
        await page.wait_for_timeout(6000)
        await page.add_style_tag(content=HIDE_UI)
        await page.wait_for_timeout(500)
        png = await page.screenshot(type='png')
        await browser.close()
    img = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_COLOR)
    os.makedirs(OUT_DIR, exist_ok=True)
    for name, h in SIZES.items():
        w = round(img.shape[1] * h / img.shape[0])
        out = cv2.resize(img, (w, h), interpolation=cv2.INTER_AREA)
        path = os.path.join(OUT_DIR, name)
        cv2.imwrite(path, out, [cv2.IMWRITE_JPEG_QUALITY, QUALITY, cv2.IMWRITE_JPEG_PROGRESSIVE, 1])
        print(f'wrote {path} {w}x{h} ({os.path.getsize(path) // 1024} KB)')


if __name__ == '__main__':
    asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:3100/'))
