# -*- coding: utf-8 -*-
import sys, zlib, zipfile, io

def inner(path):
    raw = open(path, 'rb').read()
    if raw[:4] == b'PK\x03\x04':
        z = zipfile.ZipFile(io.BytesIO(raw))
        raw = z.read('content/riffData.cdr')
    pos = [i for i in range(len(raw) - 4) if raw[i:i+4] == b'CPng']
    best = b''
    for i, p in enumerate(pos):
        start = p + 8
        end = pos[i + 1] if i + 1 < len(pos) else len(raw)
        try:
            d = zlib.decompress(raw[start:end])
            if len(d) > len(best):
                best = d
        except Exception:
            pass
    return best

def dump(buf, start, end):
    for off in range(start, min(end, len(buf)), 16):
        c = buf[off:off+16]
        print(f'{off:05x}  ' + ' '.join(f'{b:02x}' for b in c) + '  ' + ''.join(chr(b) if 32 <= b < 127 else '.' for b in c))

if __name__ == '__main__':
    buf = inner(sys.argv[1])
    print('inner len', len(buf))
    a = int(sys.argv[2], 0) if len(sys.argv) > 2 else 0
    b = int(sys.argv[3], 0) if len(sys.argv) > 3 else a + 0x200
    dump(buf, a, b)
