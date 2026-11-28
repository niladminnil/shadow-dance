# -*- coding: utf-8 -*-
# Prototype: extract geometry from CDR loda records (v1400)
import sys, struct, zlib, zipfile, io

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

def build(buf, blocks, start, end):
    nodes = []
    p = start
    while p < end:
        while p < end and buf[p] == 0:
            p += 1
        if p + 8 > end:
            break
        tag = buf[p:p+4]
        idx = struct.unpack('<I', buf[p+4:p+8])[0]
        length = blocks[idx] if idx < len(blocks) else None
        body = p + 8
        if length is None or length > end - body:
            break
        if tag in (b'LIST', b'RIFF') and length >= 4:
            form = buf[body:body+4].decode('latin1', 'replace')
            nodes.append({'t': 'list', 'form': form, 'len': length, 'pos': p, 'kids': build(buf, blocks, body + 4, body + length)})
        else:
            nodes.append({'t': 'rec', 'tag': tag.decode('latin1', 'replace'), 'len': length, 'pos': p, 'data': buf[body:body+length]})
        p = body + length
    return nodes

def find_all(nodes, form):
    out = []
    for n in nodes:
        if n['t'] == 'list':
            if n['form'].strip() == form:
                out.append(n)
            out.extend(find_all(n['kids'], form))
    return out

def main():
    riff = container(sys.argv[1])
    streams = sorted([s for s in cpng(riff) if s], key=len, reverse=True)
    data, blocks_raw = streams[0], streams[1]
    blocks = [struct.unpack('<I', blocks_raw[i:i+4])[0] for i in range(0, len(blocks_raw) - 3, 4)]
    nodes = build(data, blocks, 0, len(data))
    objs = find_all(nodes, 'obj')
    print('objs', len(objs))
    for o in objs[:3]:
        recs = {k['tag']: k for k in o['kids'] if k['t'] == 'rec'}
        print('obj len', o['len'], 'recs', list(recs.keys()))
        bb = recs.get('bbox')
        if bb: print('  bbox', struct.unpack('<4i', bb['data'][:16]))
        lo = recs.get('loda')
        if lo:
            d = lo['data']
            print('  loda head', d[:24].hex())
            chunk_len, num, start_args, start_types = struct.unpack('<4I', d[:16])
            print('  chunkLen', chunk_len, 'num', num, 'startArgs', start_args, 'startTypes', start_types, 'type', d[16:20].hex())
            if start_args + 4 * num <= len(d):
                offs = struct.unpack('<%dI' % num, d[start_args:start_args+4*num])
                types = struct.unpack('<%dI' % num, d[start_types:start_types+4*num])
                print('  offsets', offs[:6], 'types', types[:6])
                for off, typ in zip(offs, types):
                    if typ == 0x1e and off < len(d):
                        g = d[off:]
                        pn = struct.unpack('<H', g[:2])[0]
                        print('    geom at', off, 'pointNum', pn, 'next2', g[2:4].hex())

if __name__ == '__main__':
    main()
