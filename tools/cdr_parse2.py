# -*- coding: utf-8 -*-
# CDR inner parser: cmpr block-length table + record framing (libcdr approach)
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

def parse(buf, blocks, start=0, end=None, depth=0, log=None, stats=None):
    end = len(buf) if end is None else end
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
        name = fourcc.decode('latin1', 'replace')
        if length is None or length > end - body:
            if log is not None:
                log.append(('bad', depth, hex(p), name, idx, length, end - body, buf[p:p+16].hex()))
            break
        if stats is not None:
            stats[name] = stats.get(name, 0) + 1
        if fourcc in (b'LIST', b'RIFF') and length >= 4:
            form = buf[body:body+4].decode('latin1', 'replace')
            if log is not None and depth <= 4:
                log.append(('list', depth, hex(p), form, length))
            parse(buf, blocks, body + 4, body + length, depth + 1, log, stats)
        elif log is not None and depth <= 4:
            log.append(('rec', depth, hex(p), name, length))
        p = body + length

def main():
    riff = container(sys.argv[1])
    streams = cpng(riff)
    nonempty = sorted([s for s in streams if s], key=len, reverse=True)
    data = nonempty[0] if nonempty else b''
    blocks_raw = nonempty[1] if len(nonempty) > 1 else b''
    blocks = [struct.unpack('<I', blocks_raw[i:i+4])[0] for i in range(0, len(blocks_raw) - 3, 4)]
    print('streams', [len(s) for s in streams], 'blocks', len(blocks), blocks[:12])
    log, stats = [], {}
    parse(data, blocks, 0, len(data), 0, log, stats)
    print('stats', stats)
    for row in log[:60]:
        print(row)

if __name__ == '__main__':
    main()
