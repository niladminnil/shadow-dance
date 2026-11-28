# -*- coding: utf-8 -*-
"""生成一个最小的 FWS 测试 SWF（只有标签结构，不含真实绘制记录）"""
import struct, sys

class BitWriter:
    def __init__(self):
        self.bits = []
    def ub(self, v, n):
        for i in range(n - 1, -1, -1):
            self.bits.append((v >> i) & 1)
    def sb(self, v, n):
        if v < 0: v += 1 << n
        self.ub(v, n)
    def align(self):
        while len(self.bits) % 8: self.bits.append(0)
    def bytes(self):
        self.align()
        out = bytearray()
        for i in range(0, len(self.bits), 8):
            b = 0
            for bit in self.bits[i:i+8]:
                b = (b << 1) | bit
            out.append(b)
        return bytes(out)

def rect(w, h, nbits=15):
    bw = BitWriter()
    bw.ub(nbits, 5)
    bw.sb(0, nbits); bw.sb(w, nbits); bw.sb(0, nbits); bw.sb(h, nbits)
    return bw.bytes()

def tag(code, body):
    return struct.pack('<H', (code << 6) | len(body)) + body

W, H = 11000, 8000  # twips
head = rect(W, H) + struct.pack('<H', 24 << 8) + struct.pack('<H', 1)

shape_body = struct.pack('<H', 1) + rect(W, H) + b'\x00\x00\x00'
place_body = b'\x06' + struct.pack('<H', 1) + struct.pack('<H', 1) + b'\x00\x00'  # flags, depth, char, dummy matrix
sprite_body = struct.pack('<H', 2) + struct.pack('<H', 1) + tag(1, b'') + tag(0, b'')

body = head + tag(22, shape_body) + tag(26, place_body) + tag(39, sprite_body) + tag(1, b'') + tag(0, b'')
out = b'FWS' + bytes([10]) + struct.pack('<I', 8 + len(body)) + body
path = sys.argv[1] if len(sys.argv) > 1 else 'test.swf'
open(path, 'wb').write(out)
print('wrote', path, len(out), 'bytes')
