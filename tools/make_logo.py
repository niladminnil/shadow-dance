"""Generate Yingwu's PNG and Windows icon assets."""
from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 768


def point(x, y):
    return round(x * SIZE / 100), round(y * SIZE / 100)


def curve(start, first, second, end):
    for step in range(25):
        t = step / 24
        u = 1 - t
        yield (
            u**3 * start[0] + 3 * u*u*t * first[0] + 3 * u*t*t * second[0] + t**3 * end[0],
            u**3 * start[1] + 3 * u*u*t * first[1] + 3 * u*t*t * second[1] + t**3 * end[1],
        )


def ribbon(drawing, start, segments, color):
    outline = []
    for segment in segments:
        outline.extend(point(*position) for position in curve(start, *segment))
        start = segment[-1]
    drawing.polygon(outline, fill=color)


def build():
    tile = Image.new('RGBA', (SIZE, SIZE))
    drawing = ImageDraw.Draw(tile)
    drawing.rounded_rectangle([point(3, 3), point(97, 97)], radius=point(24, 0)[0],
                              fill='#232039', outline='#5d507e', width=point(1, 0)[0])
    ribbon(drawing, (18, 66), [
        ((35, 64), (44, 52), (54, 41)),
        ((61, 33), (68, 28), (83, 29)),
        ((77, 34), (70, 40), (65, 49)),
        ((55, 65), (44, 75), (18, 66)),
    ], '#9e8cf2')
    ribbon(drawing, (31, 34), [
        ((42, 31), (52, 36), (59, 45)),
        ((68, 57), (72, 66), (84, 69)),
        ((74, 73), (60, 72), (51, 62)),
        ((43, 54), (41, 42), (31, 34)),
    ], '#e6dcff')
    drawing.ellipse([point(66, 18), point(75, 27)], fill='#e6dcff')

    root = Path(__file__).resolve().parents[1]
    for size in (64, 256):
        tile.resize((size, size), Image.Resampling.LANCZOS).save(root / 'assets' / f'logo-{size}.png')
    tile.save(root / 'pack' / 'icon.ico', sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])


if __name__ == '__main__':
    build()
