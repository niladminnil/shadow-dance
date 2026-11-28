# -*- coding: utf-8 -*-
"""按 libcdr 的 record 规则试解析 CDR 内层文档，验证 fourCC+length 框架"""
import sys, struct, zlib, zipfile, io

NAMES = {
    b'RIFF': 'RIFF', b'LIST': 'LIST', b'grp ': 'grp', b'lnkg': 'lnkg', b'obj ': 'obj',
    b'layr': 'layr', b'page': 'page', b'doc ': 'doc', b'cmpr': 'cmpr', b'CPng': 'CPng',
    b'bbox': 'bbox', b'trfd': 'trfd', b'outl': 'outl', b'fild': 'fild', b'loda': 'loda',
    b'lgob': 'lgob', b'trfl': 'trfl', b'filc': 'filc', b'flgs': 'flgs', b'mcfg': 'mcfg',
}

def container(path):
    raw = open(path, 'rb').read()
    if raw[:4] == b'PK\x03\x04':
        z = zipfile.ZipFile(io.BytesIO(raw))
        raw = z.read('content/riffData.cdr')
    return raw

def cpng_streams(riff):
    pos = [i for i in range(len(riff) - 4) if riff[i:i+4] == b'CPng']
    out = []
    for i, p in enumerate(pos):
        start = p + 8
        end = pos[i + 1] if i + 1 < len(pos) else len(riff)
        try:
            d = zlib.decompress(riff[start:end])
            if d:
                out.append(d)
        except Exception:
            pass
    return out

def parse(buf, start=0, end=None, depth=0, maxdepth=6, stats=None, log=None):
    end = len(buf) if end is None else end
    p = start
    while p < end:
        # 跳过 0
        while p < end and buf[p] == 0:
            p += 1
        if p + 8 > end:
            break
        fourcc = buf[p:p+4]
        length = struct.unpack('<I', buf[p+4:p+8])[0]
        body = p + 8
        name = NAMES.get(fourcc, fourcc.decode('latin1', 'replace'))
        if length > end - body:
            log.append(('badlen', p, name, length, end - body))
            break
        if stats is not None:
            stats[name] = stats.get(name, 0) + 1
        if fourcc in (b'LIST', b'RIFF') and length >= 4:
            form = buf[body:body+4]
            fname = NAMES.get(form, form.decode('latin1', 'replace'))
            if log is not None and depth <= maxdepth:
                log.append(('list', depth, p, fname, length))
            parse(buf, body + 4, body + length, depth + 1, maxdepth, stats, log)
        elif log is not None and depth <= maxdepth:
            log.append(('rec', depth, p, name, length))
        p = body + length
        if length == 0:
            p += 1  # 防止死循环

def main():
    path = sys.argv[1]
    riff = container(path)
    print('riff size', len(riff), riff[:12])
    streams = cpng_streams(riff)
    print('streams', [len(s) for s in streams])
    best = max(streams, key=len) if streams else b''
    logs = []
    stats = {}
    parse(best, 0, len(best), 0, 5, stats, logs)
    print('stats', stats)
    for row in logs[:60]:
        print(row)

if __name__ == '__main__':
    main()
