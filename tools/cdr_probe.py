# -*- coding: utf-8 -*-
"""CDR 结构探针：RIFF 块树 + 内嵌位图/PDF/PS 提取
用法：python tools/cdr_probe.py <file.cdr> [输出目录]
"""
import sys, os, struct

def chunks(buf, start, end, depth=0, out=None):
    p = start
    while p + 8 <= end:
        cid = buf[p:p+4]
        try:
            size = struct.unpack('<I', buf[p+4:p+8])[0]
        except struct.error:
            break
        data_start = p + 8
        data_end = data_start + size
        printable = ''.join(chr(c) if 32 <= c < 127 else '.' for c in cid)
        out.append(('  ' * depth) + f"{printable} size={size}")
        if printable in ('RIFF', 'LIST') and size >= 4:
            form = buf[data_start:data_start+4]
            printable_form = ''.join(chr(c) if 32 <= c < 127 else '.' for c in form)
            out.append(('  ' * (depth+1)) + f"form={printable_form}")
            chunks(buf, data_start + 4, min(data_end, end), depth + 2, out)
        p = data_end + (size & 1)

def find_embedded(buf):
    found = []
    # PNG
    i = 0
    while True:
        i = buf.find(b'\x89PNG\r\n\x1a\n', i)
        if i < 0: break
        j = i + 8
        end = -1
        while j + 12 <= len(buf):
            ln = struct.unpack('>I', buf[j:j+4])[0]
            typ = buf[j+4:j+8]
            nxt = j + 12 + ln
            if typ == b'IEND':
                end = nxt
                break
            if nxt <= j: break
            j = nxt
        if end > i:
            found.append(('png', buf[i:end]))
            i = end
        else:
            i += 8
    # JPEG
    i = 0
    while True:
        i = buf.find(b'\xff\xd8\xff', i)
        if i < 0: break
        j = buf.find(b'\xff\xd9', i)
        if j > i and j - i > 1000:
            found.append(('jpg', buf[i:j+2]))
            i = j + 2
        else:
            i += 3
    # PDF
    i = buf.find(b'%PDF')
    if i >= 0:
        found.append(('pdf', buf[i:]))
    # PostScript
    i = buf.find(b'%!PS')
    if i >= 0:
        found.append(('ps', buf[i:]))
    return found

def main():
    path = sys.argv[1]
    outdir = sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(path)
    buf = open(path, 'rb').read()
    print(f'文件: {path}  {len(buf)} 字节')
    if buf[:4] != b'RIFF':
        print('不是 RIFF 容器（CDR 应为 RIFF 开头）')
        return
    form = buf[8:12]
    print('RIFF 形式:', form)
    tree = []
    chunks(buf, 0, len(buf), 0, tree)
    print('块树（前 40 行）：')
    print('\n'.join(tree[:40]))
    emb = find_embedded(buf)
    print(f'内嵌资源: {len(emb)} 个')
    for idx, (kind, data) in enumerate(emb):
        out = os.path.join(outdir, f'{os.path.basename(path)}.{idx}.{kind}')
        open(out, 'wb').write(data)
        print(f'  提取 {kind}: {len(data)} 字节 -> {out}')

if __name__ == '__main__':
    main()
