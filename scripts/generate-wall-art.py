#!/usr/bin/env python3
"""Generate the original abstract wall-art images used by the starter layouts (public/art/*.jpg).

Run: pip install cairocffi pillow && python3 scripts/generate-wall-art.py
Every picture is drawn from code (no outside images). The aspect ratio of each picture matches the
canvas of its framed-art item in data/site/starter-layouts.json (the canvas is 84 % of the mat board).
"""
import io
import math
import os
import random

import cairocffi as cairo
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'art')
LONG = 900  # px on the long side


def hexrgb(h, a=1.0):
    h = h.lstrip('#')
    return (int(h[0:2], 16) / 255, int(h[2:4], 16) / 255, int(h[4:6], 16) / 255, a)


def canvas(w_cm, h_cm):
    if w_cm >= h_cm:
        w, h = LONG, round(LONG * h_cm / w_cm)
    else:
        w, h = round(LONG * w_cm / h_cm), LONG
    surf = cairo.ImageSurface(cairo.FORMAT_RGB24, w, h)
    return surf, cairo.Context(surf), w, h


def paper_grain(ctx, w, h, rnd, alpha=0.05):
    for _ in range(int(w * h / 90)):
        x, y = rnd.random() * w, rnd.random() * h
        ctx.set_source_rgba(0, 0, 0, alpha * rnd.random())
        ctx.rectangle(x, y, 1.2, 1.2)
        ctx.fill()


def wavy_band(ctx, w, y0, amp, freq, phase, color, h):
    ctx.move_to(0, h)
    for i in range(0, w + 8, 8):
        y = y0 + amp * math.sin(i / w * freq * math.pi * 2 + phase) + amp * 0.4 * math.sin(i / w * freq * 5.3 + phase * 2)
        ctx.line_to(i, y)
    ctx.line_to(w, h)
    ctx.close_path()
    ctx.set_source_rgba(*color)
    ctx.fill()


def fields(name, w_cm, h_cm, sky, bands, sun=None, seed=1):
    rnd = random.Random(seed)
    surf, ctx, w, h = canvas(w_cm, h_cm)
    g = cairo.LinearGradient(0, 0, 0, h)
    g.add_color_stop_rgba(0, *hexrgb(sky[0]))
    g.add_color_stop_rgba(1, *hexrgb(sky[1]))
    ctx.set_source(g)
    ctx.paint()
    if sun:
        cx, cy, r, col = sun
        ctx.arc(cx * w, cy * h, r * h, 0, math.pi * 2)
        ctx.set_source_rgba(*hexrgb(col, 0.9))
        ctx.fill()
    for i, col in enumerate(bands):
        y0 = h * (0.42 + i * (0.55 / len(bands)))
        wavy_band(ctx, w, y0, h * 0.05, 0.6 + rnd.random(), rnd.random() * 6, hexrgb(col), h)
    paper_grain(ctx, w, h, rnd)
    save(surf, name)


def poppies(name, w_cm, h_cm, seed):
    rnd = random.Random(seed)
    surf, ctx, w, h = canvas(w_cm, h_cm)
    ctx.set_source_rgba(*hexrgb('#efe6d4'))
    ctx.paint()
    for _ in range(26):  # stems
        x = rnd.random() * w
        top = h * (0.15 + rnd.random() * 0.55)
        ctx.move_to(x, h)
        ctx.curve_to(x + rnd.uniform(-40, 40), h * 0.8, x + rnd.uniform(-30, 30), top + 60, x, top)
        ctx.set_source_rgba(*hexrgb('#6f7d4a', 0.8))
        ctx.set_line_width(2.2)
        ctx.stroke()
        r = rnd.uniform(14, 34)
        for k in range(5):
            a = k / 5 * math.pi * 2 + rnd.random()
            ctx.arc(x + math.cos(a) * r * 0.45, top + math.sin(a) * r * 0.45, r * 0.62, 0, math.pi * 2)
            ctx.set_source_rgba(*hexrgb(rnd.choice(['#c8402e', '#d65a3a', '#b8322a']), 0.55))
            ctx.fill()
        ctx.arc(x, top, r * 0.18, 0, math.pi * 2)
        ctx.set_source_rgba(*hexrgb('#2b2622'))
        ctx.fill()
    paper_grain(ctx, w, h, rnd)
    save(surf, name)


def vines(name, w_cm, h_cm, seed):
    rnd = random.Random(seed)
    surf, ctx, w, h = canvas(w_cm, h_cm)
    ctx.set_source_rgba(*hexrgb('#2f3b34'))
    ctx.paint()
    for _ in range(7):
        x = rnd.uniform(0.1, 0.9) * w
        y = h
        ctx.move_to(x, y)
        for _ in range(14):
            nx, ny = x + rnd.uniform(-60, 60), y - rnd.uniform(40, 90)
            ctx.line_to(nx, ny)
            # leaf
            la = rnd.uniform(0, math.pi * 2)
            ctx.save()
            ctx.translate(nx, ny)
            ctx.rotate(la)
            ctx.scale(1, 0.45)
            ctx.arc(18, 0, 18, 0, math.pi * 2)
            ctx.restore()
            ctx.set_source_rgba(*hexrgb(rnd.choice(['#8fae6b', '#b6c98a', '#6f9459']), 0.85))
            ctx.fill()
            if rnd.random() < 0.25:  # grape cluster
                for g in range(9):
                    ctx.arc(nx + rnd.uniform(-10, 10), ny + 12 + g * 3, 5.5, 0, math.pi * 2)
                    ctx.set_source_rgba(*hexrgb('#5b3a5e', 0.9))
                    ctx.fill()
            ctx.move_to(nx, ny)
            x, y = nx, ny
            if y < 0:
                break
        ctx.set_source_rgba(*hexrgb('#a68a64', 0.6))
        ctx.set_line_width(2)
        ctx.stroke()
    paper_grain(ctx, w, h, rnd, 0.03)
    save(surf, name)


def circles(name, w_cm, h_cm, palette, bg, seed):
    rnd = random.Random(seed)
    surf, ctx, w, h = canvas(w_cm, h_cm)
    ctx.set_source_rgba(*hexrgb(bg))
    ctx.paint()
    for _ in range(9):
        r = rnd.uniform(0.08, 0.3) * min(w, h)
        ctx.arc(rnd.uniform(0.15, 0.85) * w, rnd.uniform(0.15, 0.85) * h, r, 0, math.pi * 2)
        ctx.set_source_rgba(*hexrgb(rnd.choice(palette), 0.72))
        ctx.fill()
    ctx.set_source_rgba(*hexrgb('#2b2622', 0.85))
    ctx.set_line_width(3)
    ctx.move_to(w * 0.1, h * rnd.uniform(0.3, 0.7))
    ctx.curve_to(w * 0.4, h * 0.1, w * 0.6, h * 0.9, w * 0.9, h * rnd.uniform(0.3, 0.7))
    ctx.stroke()
    paper_grain(ctx, w, h, rnd)
    save(surf, name)


def geometric(name, w_cm, h_cm, palette, seed):
    rnd = random.Random(seed)
    surf, ctx, w, h = canvas(w_cm, h_cm)
    ctx.set_source_rgba(*hexrgb('#f1ebe0'))
    ctx.paint()
    cols, rows = 6, 4
    cw, ch = w / cols, h / rows
    for i in range(cols):
        for j in range(rows):
            x, y = i * cw, j * ch
            ctx.set_source_rgba(*hexrgb(rnd.choice(palette)))
            k = rnd.randint(0, 3)
            if k == 0:
                ctx.arc(x + cw / 2, y + ch / 2, min(cw, ch) * 0.42, 0, math.pi * 2)
            elif k == 1:
                ctx.move_to(x, y + ch)
                ctx.line_to(x + cw, y + ch)
                ctx.line_to(x + cw, y)
                ctx.close_path()
            elif k == 2:
                ctx.arc(x, y + ch, min(cw, ch) * 0.95, -math.pi / 2, 0)
                ctx.line_to(x, y + ch)
                ctx.close_path()
            else:
                ctx.rectangle(x + cw * 0.15, y + ch * 0.15, cw * 0.7, ch * 0.7)
            ctx.fill()
    paper_grain(ctx, w, h, rnd)
    save(surf, name)


def botanical(name, w_cm, h_cm, seed):
    rnd = random.Random(seed)
    surf, ctx, w, h = canvas(w_cm, h_cm)
    ctx.set_source_rgba(*hexrgb('#e9e2d2'))
    ctx.paint()
    for n in range(3):
        cx = w * (0.25 + n * 0.25)
        ctx.move_to(cx, h * 0.92)
        ctx.curve_to(cx - 20, h * 0.6, cx + 20, h * 0.35, cx + rnd.uniform(-15, 15), h * 0.1)
        ctx.set_source_rgba(*hexrgb('#4f5e43'))
        ctx.set_line_width(2.5)
        ctx.stroke()
        for k in range(9):
            t = 0.15 + k * 0.08
            y = h * (0.92 - t * 0.95)
            side = 1 if k % 2 else -1
            ctx.save()
            ctx.translate(cx + side * 4, y)
            ctx.rotate(side * (0.6 + rnd.random() * 0.3) - math.pi / 2 * 0)
            ctx.scale(1, 0.32)
            ctx.arc(side * 34, 0, 34, 0, math.pi * 2)
            ctx.restore()
            ctx.set_source_rgba(*hexrgb(rnd.choice(['#6d8358', '#85996a', '#a3b38a']), 0.9))
            ctx.fill()
    paper_grain(ctx, w, h, rnd)
    save(surf, name)


def rug(name, w_cm, h_cm, kind, seed):
    """Flat rug pattern for a rug's top (the rug mesh adds its own border and fringes)."""
    rnd = random.Random(seed)
    surf, ctx, w, h = canvas(w_cm, h_cm)
    if kind == 'berber':  # cream with charcoal diamond lattice
        ctx.set_source_rgba(*hexrgb('#ece4d4'))
        ctx.paint()
        step = w / 6
        ctx.set_line_width(max(2.0, w / 220))
        ctx.set_source_rgba(*hexrgb('#3b3733', 0.85))
        for i in range(-12, 13):
            ctx.move_to(i * step, 0)
            ctx.line_to(i * step + h, h)
            ctx.move_to(i * step, 0)
            ctx.line_to(i * step - h, h)
        ctx.stroke()
    elif kind == 'stripe':  # soft woven stripes
        ctx.set_source_rgba(*hexrgb('#e8dfd0'))
        ctx.paint()
        y = 0.0
        while y < h:
            bw = rnd.uniform(0.02, 0.07) * h
            ctx.rectangle(0, y, w, bw)
            ctx.set_source_rgba(*hexrgb(rnd.choice(['#c9b79a', '#a9b0a0', '#d8c7aa', '#b8a07c']), 0.8))
            ctx.fill()
            y += bw + rnd.uniform(0.03, 0.1) * h
    elif kind == 'kilim':  # terracotta kilim bands with diamonds
        ctx.set_source_rgba(*hexrgb('#b9654a'))
        ctx.paint()
        bands = 5
        for b in range(bands):
            y0 = h * (b + 0.5) / bands
            ctx.set_source_rgba(*hexrgb(['#e7d3b5', '#3f4a52', '#d99a5b'][b % 3]))
            n = 7
            for i in range(n):
                cx = w * (i + 0.5) / n
                r = min(w / n, h / bands) * 0.32
                ctx.move_to(cx, y0 - r)
                ctx.line_to(cx + r, y0)
                ctx.line_to(cx, y0 + r)
                ctx.line_to(cx - r, y0)
                ctx.close_path()
                ctx.fill()
            ctx.rectangle(0, y0 + h / bands * 0.42, w, h / bands * 0.06)
            ctx.set_source_rgba(*hexrgb('#e7d3b5', 0.9))
            ctx.fill()
    else:  # 'sage' plain wool with tone variation
        ctx.set_source_rgba(*hexrgb('#a7b29b'))
        ctx.paint()
        for _ in range(400):
            ctx.arc(rnd.random() * w, rnd.random() * h, rnd.uniform(4, 18), 0, math.pi * 2)
            ctx.set_source_rgba(*hexrgb(rnd.choice(['#9aa68e', '#b3bda7', '#a1ad95']), 0.35))
            ctx.fill()
    paper_grain(ctx, w, h, rnd, 0.04)
    save(surf, name)


def boho(name, w_cm, h_cm, kind, seed):
    """Warm boho rug tops (16/12, "warmer, more boho"): terracotta, rust, mustard, blush, cream, a little deep teal."""
    rnd = random.Random(seed)
    surf, ctx, w, h = canvas(w_cm, h_cm)
    m = min(w, h)

    def diamond(cx, cy, rx, ry, col, a=1.0):
        ctx.move_to(cx, cy - ry)
        ctx.line_to(cx + rx, cy)
        ctx.line_to(cx, cy + ry)
        ctx.line_to(cx - rx, cy)
        ctx.close_path()
        ctx.set_source_rgba(*hexrgb(col, a))
        ctx.fill()

    def border(cols, inset0=0.0):
        ins = inset0
        for c, t in cols:
            ctx.rectangle(ins, ins, w - 2 * ins, h - 2 * ins)
            ctx.set_source_rgba(*hexrgb(c))
            ctx.set_line_width(t)
            ctx.stroke()
            ins += t
        return ins

    if kind == 'medallion':
        ctx.set_source_rgba(*hexrgb('#a4553a'))
        ctx.paint()
        ins = border([('#e9d9bf', m * 0.05), ('#c98a3c', m * 0.02), ('#7a3524', m * 0.03), ('#e9d9bf', m * 0.012)], m * 0.025)
        # little border triangles
        step = m * 0.06
        y0 = m * 0.025 + m * 0.025
        x = m * 0.03
        while x < w - m * 0.03:
            for yy, sgn in ((y0, 1), (h - y0, -1)):
                ctx.move_to(x, yy - sgn * m * 0.018)
                ctx.line_to(x + step / 2, yy + sgn * m * 0.018)
                ctx.line_to(x + step, yy - sgn * m * 0.018)
                ctx.close_path()
                ctx.set_source_rgba(*hexrgb('#b4662f'))
                ctx.fill()
            x += step
        cx, cy = w / 2, h / 2
        for k, col in enumerate(['#e9d9bf', '#c98a3c', '#7a3524', '#2f5a5c', '#e7b98d', '#a4553a', '#e9d9bf']):
            f = 1 - k * 0.13
            diamond(cx, cy, (w / 2 - ins) * 0.62 * f, (h / 2 - ins) * 0.62 * f, col)
        for fx in (0.2, 0.8):
            for fy in (0.25, 0.75):
                diamond(w * fx, h * fy, m * 0.07, m * 0.09, '#e7b98d')
                diamond(w * fx, h * fy, m * 0.035, m * 0.045, '#7a3524')
    elif kind == 'kilim':
        ctx.set_source_rgba(*hexrgb('#e8d6bb'))
        ctx.paint()
        rows = 7
        pal = ['#b4572f', '#d39b3d', '#c77d6b', '#7a3524', '#2f5a5c', '#b4572f', '#d39b3d']
        for r in range(rows):
            y0, y1 = h * r / rows, h * (r + 1) / rows
            col = pal[r % len(pal)]
            n = 9
            for i in range(n):
                x0 = w * i / n
                xm = x0 + w / n / 2
                ctx.move_to(x0, y1 - (y1 - y0) * 0.15)
                ctx.line_to(xm, y0 + (y1 - y0) * 0.15)
                ctx.line_to(x0 + w / n, y1 - (y1 - y0) * 0.15)
                ctx.set_source_rgba(*hexrgb(col))
                ctx.set_line_width((y1 - y0) * 0.22)
                ctx.stroke()
            ctx.rectangle(0, y1 - (y1 - y0) * 0.06, w, (y1 - y0) * 0.06)
            ctx.set_source_rgba(*hexrgb('#7a3524', 0.7))
            ctx.fill()
    elif kind == 'faded':
        ctx.set_source_rgba(*hexrgb('#c9826b'))
        ctx.paint()
        ins = border([('#e3c3a6', m * 0.06), ('#9b4d3a', m * 0.02)], m * 0.02)
        cx, cy = w / 2, h / 2
        for k, col in enumerate(['#e3c3a6', '#b7604a', '#e9cf9e', '#9b4d3a']):
            f = 1 - k * 0.22
            ctx.save()
            ctx.translate(cx, cy)
            ctx.scale((w / 2 - ins) * 0.55 * f, (h / 2 - ins) * 0.55 * f)
            ctx.arc(0, 0, 1, 0, math.pi * 2)
            ctx.restore()
            ctx.set_source_rgba(*hexrgb(col, 0.85))
            ctx.fill()
        for _ in range(2600):  # washed-out wear
            ctx.arc(rnd.random() * w, rnd.random() * h, rnd.uniform(2, 14), 0, math.pi * 2)
            ctx.set_source_rgba(*hexrgb(rnd.choice(['#e8cdb3', '#d9a88f', '#b9715b']), 0.12))
            ctx.fill()
    else:  # 'jute': natural jute with rust and mustard diamond rows
        ctx.set_source_rgba(*hexrgb('#c8a878'))
        ctx.paint()
        for y in range(0, h, 3):
            ctx.rectangle(0, y, w, 1)
            ctx.set_source_rgba(*hexrgb('#a8895c', 0.35))
            ctx.fill()
        for r, col in ((0.2, '#9b4527'), (0.5, '#d39b3d'), (0.8, '#9b4527')):
            n = 10
            for i in range(n):
                diamond(w * (i + 0.5) / n, h * r, w / n * 0.38, h * 0.07, col, 0.9)
                diamond(w * (i + 0.5) / n, h * r, w / n * 0.16, h * 0.03, '#efe2c8', 0.9)
    paper_grain(ctx, w, h, rnd, 0.05)
    save(surf, name)


def save(surf, name):
    os.makedirs(OUT, exist_ok=True)
    buf = io.BytesIO()
    surf.write_to_png(buf)
    buf.seek(0)
    Image.open(buf).convert('RGB').save(os.path.join(OUT, f'{name}.jpg'), quality=84)
    print('wrote', name)


if __name__ == '__main__':
    # Canvas ratios = framed-art W x H (the mat board keeps the same ratio).
    poppies('h11-poppies', 60, 80, 3)
    vines('h11-vines', 60, 80, 5)
    fields('h11-charente-fields', 120, 80, ('#f3d9a4', '#e9b980'), ['#c9a55a', '#a7a35a', '#7f8a4c', '#5f6e3d'], (0.72, 0.28, 0.09, '#f7efe0'), 7)
    fields('h11-sunset-hills', 120, 80, ('#e98b5d', '#f4c58e'), ['#9b5a4a', '#7a4a45', '#53383c'], (0.3, 0.4, 0.12, '#fbe3b6'), 11)
    circles('h11-terracotta-circles', 80, 100, ['#c4704f', '#d9a066', '#7f8f6a', '#e8cfa5', '#3f5a63'], '#efe7d8', 13)
    fields('h11-blue-coast', 100, 60, ('#cfe0e6', '#eef1ec'), ['#7fa3b3', '#4f7f94', '#d8c8a8'], None, 17)
    botanical('h11-fern-study', 90, 60, 19)
    geometric('h11-geometric', 90, 60, ['#c4704f', '#e2b56c', '#7f8f6a', '#3f5a63', '#d9cbb3'], 23)
    circles('h11-lavender', 60, 80, ['#8e7cb0', '#b4a6cf', '#6e8a5a', '#e7dcc8'], '#f2ede6', 29)
    # Wave 3 (16/12, "cozier"): House 11 hall, House 9 bedrooms + hallway, rug tops
    fields('h11-hall-meadow', 80, 60, ('#e9eef0', '#f6efe0'), ['#c2b46a', '#9aa35e', '#6f8048'], (0.2, 0.3, 0.08, '#f3e3b8'), 31)
    botanical('h9-olive-branches', 90, 50, 37)
    circles('h9-sage-circles', 90, 50, ['#7f9a7a', '#c9d3b8', '#d8b38a', '#e9e1d0'], '#f3eee5', 41)
    vines('h9-hallway-vines', 60, 80, 43)
    fields('h9-hallway-dusk', 50, 70, ('#c9b8d8', '#f1d3b0'), ['#8c7aa0', '#6c5d7e', '#4e445c'], (0.5, 0.35, 0.1, '#f8e7c8'), 47)
    rug('rug-berber', 300, 200, 'berber', 51)
    rug('rug-stripe', 240, 170, 'stripe', 53)
    rug('rug-kilim', 240, 170, 'kilim', 59)
    rug('rug-sage', 220, 160, 'sage', 61)
    rug('rug-runner', 300, 80, 'stripe', 67)
    rug('rug-berber-tall', 200, 300, 'berber', 71)
    rug('rug-kilim-tall', 200, 300, 'kilim', 73)
    # Office art (16/12)
    geometric('h9-office-geometric', 90, 60, ['#b4572f', '#d39b3d', '#e7c9a0', '#6f7f5a', '#7a3524'], 101)
    fields('h9-office-hills', 100, 60, ('#f2d7b0', '#e9b98a'), ['#c98a3c', '#a4553a', '#7a3524'], (0.75, 0.3, 0.1, '#fbecd0'), 103)
    circles('h11-office-circles', 80, 50, ['#c4704f', '#e2b56c', '#7f8f6a', '#efe3cf'], '#f4ede2', 107)
    # Warmer boho rugs (16/12), replacing the rug-* patterns above on every starter rug
    boho('boho-medallion', 300, 200, 'medallion', 81)
    boho('boho-medallion-tall', 200, 300, 'medallion', 83)
    boho('boho-kilim', 240, 170, 'kilim', 85)
    boho('boho-kilim-small', 220, 160, 'kilim', 87)
    boho('boho-faded', 240, 170, 'faded', 89)
    boho('boho-faded-tall', 200, 300, 'faded', 91)
    boho('boho-jute', 240, 170, 'jute', 93)
