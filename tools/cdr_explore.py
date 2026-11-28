# -*- coding: utf-8 -*-
"""CDR 内部结构探针：解 zip → RIFF/CPng → 内层文档 → 列出 tag 与后续 4 字节"""
import sys, struct, zlib, zipfile, io, re

TAG_RE = re.compile(rb'[A-Za-z][A-Za-z0-9 ]{3}')

def load_riff(data):
    if data[:4] == b'PK\x03\x04':
        z = zipfile.ZipFile(io.BytesIO(data))
        for n in z.namelist():
            if n.lower().endswith('riffdata.cdr'):
                return z.read(n), n
        return b'', ''
    return data, 'raw'

def decompress_cpng(buf):
    """找 CPng 块并 zlib 解压，返回 [(offset, data)]"""
    out = []
    pos = [i for i in range(len(buf) - 4) if buf[i:i+4] == b'CPng']
    for idx, p in enumerate(pos):
        start = p + 8
        end = pos[idx + 1] if idx + 1 < len(pos) else len(buf)
        try:
            d = zlib.decompress(buf[start:end])
            if d:
                out.append((p, d))
        except Exception:
            pass
    return out

def scan_tags(buf, label):
    print(f'--- {label}: {len(buf)} bytes ---')
    hits = [(m.start(), m.group().decode('latin1')) for m in TAG_RE.finditer(buf)]
    rows = []
    for k, (off, tag) in enumerate(hits[:120]):
        val = struct.unpack('<I', buf[off+4:off+8])[0] if off + 8 <= len(buf) else -1
        nxt = hits[k+1][0] if k + 1 < len(hits) else len(buf)
        rows.append((off, tag, val, nxt - off))
    for off, tag, val, dist in rows:
        print(f'{off:06x} {tag} val={val:<8} dist_next={dist}')

def main():
    path = sys.argv[1]
    raw = open(path, 'rb').read()
    riff, name = load_riff(raw)
    print('container:', name, 'size', len(riff), 'head', riff[:12])
    inners = decompress_cpng(riff)
    print('CPng streams:', [(p, len(d)) for p, d in inners])
    for i, (p, d) in enumerate(inners):
        scan_tags(d, f'inner#{i} from {p}')

if __name__ == '__main__':
    main()
