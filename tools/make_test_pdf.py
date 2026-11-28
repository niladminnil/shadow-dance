# -*- coding: utf-8 -*-
"""生成测试 PDF（矢量路径，含一个 FlateDecode 版本）"""
import sys, zlib

def make_pdf(path, content, compress=False):
    objs = {}
    objs[1] = b"<< /Type /Catalog /Pages 2 0 R >>"
    objs[2] = b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>"
    objs[3] = b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << >> >>"
    data = content.encode('latin1')
    if compress:
        data = zlib.compress(data)
        objs[4] = b"<< /Length %d /Filter /FlateDecode >>\nstream\n" % len(data) + data + b"\nendstream"
    else:
        objs[4] = b"<< /Length %d >>\nstream\n" % len(data) + data + b"\nendstream"

    out = bytearray(b"%PDF-1.4\n")
    offsets = {}
    for num in sorted(objs):
        offsets[num] = len(out)
        out += b"%d 0 obj\n" % num + objs[num] + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n" % (len(objs) + 1)
    out += b"0000000000 65535 f \n"
    for num in sorted(objs):
        out += b"%010d 00000 n \n" % offsets[num]
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
    with open(path, 'wb') as f:
        f.write(out)
    print('wrote', path, len(out), 'bytes compress=', compress)

content = """
1 0 0 RG 4 w
20 20 m 180 20 l 180 180 l 20 180 l h S
1 0 0 rg
60 60 80 80 re f
0 0 1 rg
0 0 m 100 0 100 100 0 100 c h f
"""
make_pdf(sys.argv[1] if len(sys.argv) > 1 else 'test_vector.pdf', content, False)
if len(sys.argv) > 2:
    make_pdf(sys.argv[2], content, True)
