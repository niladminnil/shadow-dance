# -*- coding: utf-8 -*-
"""生成「火丸」logo：assets/huowan-64.png / huowan-128.png / huowan-32.png"""
import os
from PIL import Image, ImageDraw, ImageFilter

S = 512
CX, CY = 256, 268


def glow(radius, color, peak):
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    steps = 60
    for i in range(steps, 0, -1):
        r = radius * i / steps
        a = int(peak * (1 - i / steps) ** 1.6)
        d.ellipse([CX - r, CY - r, CX + r, CY + r], fill=color + (a,))
    return layer.filter(ImageFilter.GaussianBlur(radius * 0.10))


img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
img.alpha_composite(glow(250, (255, 140, 40), 110))

# 火球主体
ball = Image.new('RGBA', (S, S), (0, 0, 0, 0))
bd = ImageDraw.Draw(ball)
bd.ellipse([CX - 196, CY - 178, CX + 196, CY + 196], fill=(249, 115, 22, 255))
bd.ellipse([CX - 160, CY - 176, CX + 160, CY + 130], fill=(251, 146, 60, 255))
bd.ellipse([CX - 120, CY - 166, CX + 110, CY + 70], fill=(253, 186, 116, 255))
ball = ball.filter(ImageFilter.GaussianBlur(2))
img.alpha_composite(ball)

# 内焰
flame = Image.new('RGBA', (S, S), (0, 0, 0, 0))
fd = ImageDraw.Draw(flame)
pts = [(CX, CY - 190), (CX + 62, CY - 96), (CX + 44, CY - 30), (CX, CY + 46),
       (CX - 44, CY - 30), (CX - 62, CY - 96)]
fd.polygon(pts, fill=(255, 236, 170, 255))
fd.ellipse([CX - 34, CY - 66, CX + 34, CY + 40], fill=(255, 249, 220, 255))
flame = flame.filter(ImageFilter.GaussianBlur(2))
img.alpha_composite(flame)

# 高光与火星
det = Image.new('RGBA', (S, S), (0, 0, 0, 0))
dd = ImageDraw.Draw(det)
dd.ellipse([CX - 120, CY - 140, CX - 36, CY - 60], fill=(255, 255, 255, 90))
for x, y, r in [(CX - 210, CY - 120, 10), (CX + 196, CY - 70, 8), (CX + 150, CY + 150, 7), (CX - 170, CY + 130, 6)]:
    dd.ellipse([x - r, y - r, x + r, y + r], fill=(255, 200, 120, 200))
img.alpha_composite(det)

out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'assets')
os.makedirs(out, exist_ok=True)
for size in (128, 64, 32):
    img.resize((size, size), Image.LANCZOS).save(os.path.join(out, f'huowan-{size}.png'))
print('huowan logo written')
