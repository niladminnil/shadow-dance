"""Generate a minimal CDR parser fixture with original geometric shapes."""
import argparse
from pathlib import Path
from struct import pack
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
import zlib


def loda(kind, code, payload):
    return pack('<7I', 28 + len(payload), 1, 20, 24, kind, 28, code) + payload


def path_record(points, point_types):
    payload = pack('<I', len(points))
    for x, y in points:
        payload += pack('<ii', round(x * 254000), round(y * 254000))
    return loda(3, 0x9c40, payload + bytes(point_types))


def primitive(kind, x, y, width, height):
    bounds = pack('<4i', *(round(value * 254000) for value in (x, y, width, height)))
    return loda(kind, 0x1e, bounds)


def build_riff():
    lengths = []

    def record(tag, payload):
        index = len(lengths)
        lengths.append(len(payload))
        return tag + pack('<I', index) + payload

    shapes = [
        path_record([(1, 6), (3, 9), (5, 6), (4, 5), (2, 5)], [0, 0x40, 0x40, 0x40, 0x48]),
        path_record([(6, 6), (6, 11), (10, 11), (10, 6)], [0, 0xc0, 0xc0, 0x88]),
        primitive(0, 1, 0, 4, 4),
        primitive(1, 5.5, 0.5, 5, 4),
    ]
    objects = b''.join(record(b'LIST', b'lgob' + record(b'loda', shape)) for shape in shapes)
    page = record(b'LIST', b'page' + objects)
    table = pack('<' + 'I' * len(lengths), *lengths)
    data = b'CDRE'
    for stream in (page, table):
        data += b'CPng' + pack('<I', len(stream)) + zlib.compress(stream, 9)
    return b'RIFF' + pack('<I', len(data)) + data


def build_preview():
    size = 32
    rows = bytearray()
    for y in range(size):
        for x in range(size):
            shade = 32 if abs(x - y) <= 1 or abs(x + y - size + 1) <= 1 else 255
            rows.extend((shade, shade, shade))
    start = 54
    file_header = pack('<2sIHHI', b'BM', start + len(rows), 0, 0, start)
    image_header = pack('<IiiHHIIiiII', 40, size, size, 1, 24, 0, len(rows), 0, 0, 0, 0)
    return file_header + image_header + rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    default = Path(__file__).resolve().parents[1] / 'samples' / 'test_shapes.cdr'
    parser.add_argument('output', type=Path, default=default, nargs='?')
    args = parser.parse_args()
    entries = {
        'mimetype': b'application/x-coreldraw',
        'content/riffData.cdr': build_riff(),
        'metadata/thumbnails/thumbnail.bmp': build_preview(),
    }
    with ZipFile(args.output, 'w') as archive:
        for name, data in entries.items():
            entry = ZipInfo(name, date_time=(2000, 1, 1, 0, 0, 0))
            archive.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    print(args.output)


if __name__ == '__main__':
    main()
