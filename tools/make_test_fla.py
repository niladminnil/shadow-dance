"""Generate the two-layer FLA fixture with original geometric bitmaps."""
import argparse
from pathlib import Path
from struct import pack
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
import zlib

doc = '''<?xml version="1.0" encoding="UTF-8"?>
<DOMDocument xmlns="http://ns.adobe.com/xfl/2008/" width="400" height="300" frameRate="24">
 <timelines><DOMTimeline name="Scene 1"><layers>
  <DOMLayer name="head" layerType="normal"><frames>
   <DOMFrame index="0" duration="12"><elements>
    <DOMBitmapInstance libraryItemName="head.png"><matrix><Matrix a="1" b="0" c="0" d="1" tx="200" ty="120"/></matrix></DOMBitmapInstance>
   </elements></DOMFrame></frames></DOMLayer>
  <DOMLayer name="body" layerType="normal"><frames>
   <DOMFrame index="0" duration="12"><elements>
    <DOMBitmapInstance libraryItemName="body.png"><matrix><Matrix a="1" b="0" c="0" d="1" tx="200" ty="210"/></matrix></DOMBitmapInstance>
   </elements></DOMFrame></frames></DOMLayer>
 </layers></DOMTimeline></timelines>
 <library><DOMBitmapItem name="head.png" href="head.png"/><DOMBitmapItem name="body.png" href="body.png"/></library>
</DOMDocument>'''

def png_chunk(tag, data):
    return pack('>I', len(data)) + tag + data + pack('>I', zlib.crc32(tag + data))


def make_bitmap(shape, color):
    size = 64
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            rows.extend(color if shape(x - 32, y - 32) else (0, 0, 0, 0))
    header = pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    return (b'\x89PNG\r\n\x1a\n' + png_chunk(b'IHDR', header)
            + png_chunk(b'IDAT', zlib.compress(rows, 9)) + png_chunk(b'IEND', b''))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    default = Path(__file__).resolve().parents[1] / 'samples' / 'test.fla'
    parser.add_argument('output', type=Path, default=default, nargs='?')
    args = parser.parse_args()
    entries = {
        'DOMDocument.xml': doc.encode(),
        'head.png': make_bitmap(lambda x, y: x * x + y * y <= 25 * 25, (252, 171, 90, 255)),
        'body.png': make_bitmap(lambda x, y: abs(x) + abs(y) <= 29, (72, 187, 184, 255)),
    }
    with ZipFile(args.output, 'w') as archive:
        for name, data in entries.items():
            entry = ZipInfo(name, date_time=(2000, 1, 1, 0, 0, 0))
            archive.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    print(args.output)


if __name__ == '__main__':
    main()
