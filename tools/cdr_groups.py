# -*- coding: utf-8 -*-
# Inspect CDR group (grp) trees and bbox records
import sys, struct, zlib, zipfile, io
from collections import Counter

def container(path):
    raw = open(path, 'rb').read()
    if raw[:4] == b'PK\x03\x04':
        z = zipfile.ZipFile(io.BytesIO(raw))
        raw = z.read('content/riffData.cdr')
    return raw

def cpng(riff):
    pos = [i for i in range(len(riff) - 4) if riff[i:i+4] == b'CPng']
    out = []
    for i, p in enumerate(pos):
        start = p + 8
        end = pos[i + 1] if i + 1 < len(pos) else len(riff)
        try:
            out.append(zlib.decompress(riff[start:end]))
        except Exception:
            out.append(b'')
    return out

def build(buf, blocks, start, end, depth=0):
    nodes = []
    p = start
    while p < end:
        while p < end and buf[p] == 0:
            p += 1
        if p + 8 > end:
            break
        fourcc = buf[p:p+4]
        idx = struct.unpack('<I', buf[p+4:p+8])[0]
        length = blocks[idx] if idx < len(blocks) else None
        body = p + 8
        if length is None or length > end - body:
            break
        name = fourcc.decode('latin1', 'replace')
        if fourcc in (b'LIST', b'RIFF') and length >= 4:
            form = buf[body:body+4].decode('latin1', 'replace')
            node = {'t': 'list', 'form': form, 'pos': p, 'len': length, 'kids': build(buf, blocks, body + 4, body + length, depth + 1)}
            nodes.append(node)
        else:
            node = {'t': 'rec', 'name': name, 'pos': p, 'len': length, 'data': buf[body:body+length]}
            nodes.append(node)
        p = body + length
    return nodes

def walk(nodes, depth=0, out=None):
    if out is None:
        out = []
    for n in nodes:
        if n['t'] == 'list':
            out.append(('  ' * depth) + f"LIST {n['form']} len={n['len']} kids={len(n['kids'])}")
            walk(n['kids'], depth + 1, out)
        elif n['name'] in ('bbox', 'obbx'):
            d = n['data']
            if len(d) >= 16:
                vals = struct.unpack('<4i', d[:16])
                out.append(('  ' * depth) + f"{n['name']} {vals}")
            else:
                out.append(('  ' * depth) + f"{n['name']} raw={d.hex()}")
    return out

def main():
    riff = container(sys.argv[1])
    streams = sorted([s for s in cpng(riff) if s], key=len, reverse=True)
    data = streams[0]
    blocks_raw = streams[1] if len(streams) > 1 else b''
    blocks = [struct.unpack('<I', blocks_raw[i:i+4])[0] for i in range(0, len(blocks_raw) - 3, 4)]
    nodes = build(data, blocks, 0, len(data))
    forms = Counter(n['form'] for n in nodes if n['t'] == 'list')
    print('top forms:', forms)
    print('--- top-level tree (first 3 levels) ---')
    print('\n'.join(walk(nodes, 0)[:80]))

if __name__ == '__main__':
    main()
