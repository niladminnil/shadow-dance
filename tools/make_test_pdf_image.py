# -*- coding: utf-8 -*-
"""生成带内嵌位图（Flate RGB）的测试 PDF，用来验证 PDF 图片导入"""
import sys, zlib

W, H = 32, 32
raw = bytearray()
for y in range(H):
    for x in range(W):
        raw += bytes([x * 8 % 256, y * 8 % 256, 128])
img = zlib.compress(bytes(raw))

content = f"""q
1 0 0 RG 3 w 10 10 180 180 re S
q 120 0 0 120 40 40 cm /Im0 Do Q
Q
""".encode('latin1')

objs = {
    1: b"<< /Type /Catalog /Pages 2 0 R >>",
    2: b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    3: (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R "
        b"/Resources << /XObject << /Im0 5 0 R >> >> >>"),
    4: b"<< /Length %d >>\nstream\n" % len(content) + content + b"\nendstream",
    5: (b"<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB "
        b"/BitsPerComponent 8 /Filter /FlateDecode /Length %d >>\nstream\n" % (W, H, len(img))
        + img + b"\nendstream"),
}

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
path = sys.argv[1] if len(sys.argv) > 1 else 'test_image.pdf'
open(path, 'wb').write(out)
print('wrote', path, len(out), 'bytes')
