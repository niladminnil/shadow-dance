# -*- coding: utf-8 -*-
"""生成测试用 PSD（8 位 RGB，未压缩通道），用于验证 OSSA 的 PSD 导入。
图层（文件顺序 = 从下到上）：
  bg        400x300 铺满
  [组 char]
    body    200x200 @ (100,50)
    head    120x120 @ (140,20)
  [组结束]
  extra     80x80  @ (300,200) 隐藏
"""
import struct, sys, os

W, H = 400, 300

def be16(v): return struct.pack('>H', v & 0xffff)
def be32(v): return struct.pack('>I', v & 0xffffffff)
def i32(v): return struct.pack('>i', v)

def pascal_padded(s):
    b = s.encode('ascii')
    pad = (4 - ((1 + len(b)) % 4)) % 4
    return bytes([len(b)]) + b + b'\x00' * pad

def luni(name):
    enc = name.encode('utf-16-be')
    data = be32(len(name)) + enc
    if len(data) % 2:
        data += b'\x00'
    return b'8BIM' + b'luni' + be32(len(data)) + data

def lsct(kind):
    data = be32(kind) + be32(0)
    return b'8BIM' + b'lsct' + be32(len(data)) + data

def solid(w, h, rgba):
    return [bytes([rgba[0]]) * (w * h), bytes([rgba[1]]) * (w * h), bytes([rgba[2]]) * (w * h), bytes([rgba[3]]) * (w * h)]

layers = []
def add(name, top, left, bottom, right, planes, hidden=False, lsct_type=None):
    layers.append(dict(name=name, rect=(top, left, bottom, right), planes=planes, hidden=hidden, lsct=lsct_type))

# 文件顺序：从下到上
add('bg', 0, 0, H, W, solid(W, H, (40, 44, 52, 255)))
add('char', 0, 0, 0, 0, [], lsct_type=1)          # 组开始
add('body', 50, 100, 250, 300, solid(200, 200, (200, 120, 90, 255)))
add('head', 20, 140, 140, 260, solid(120, 120, (240, 220, 200, 255)))
add('char', 0, 0, 0, 0, [], lsct_type=3)          # 组结束
add('extra', 200, 300, 280, 380, solid(80, 80, (120, 200, 160, 255)), hidden=True)

# ---- 组装图层记录 ----
recs = b''
for L in layers:
    top, left, bottom, right = L['rect']
    w, h = right - left, bottom - top
    chans = 4 if L['planes'] else 0
    rec = i32(top) + i32(left) + i32(bottom) + i32(right) + be16(chans)
    for i, cid in enumerate([0, 1, 2, -1][:chans]):
        rec += struct.pack('>h', cid) + be32(w * h + 2)
    rec += b'8BIM' + b'norm' + bytes([255, 0, 2 if L['hidden'] else 0, 0])
    extra = be32(0) + be32(0) + pascal_padded(L['name'] if L['lsct'] is None else L['name'])
    extra += luni(L['name'])
    if L['lsct'] is not None:
        extra += lsct(L['lsct'])
    rec += be32(len(extra)) + extra
    recs += rec

# 通道数据
chdata = b''
for L in layers:
    for plane in L['planes']:
        chdata += be16(0) + plane

layer_info = be16(len(layers)) + recs + chdata
# 外层「图层与蒙版信息」= 内层长度字段 + 内层数据 + 全局蒙版长度
layer_mask = be32(4 + len(layer_info)) + be32(len(layer_info)) + layer_info + be32(0)

out = b'8BPS' + be16(1) + b'\x00' * 6 + be16(3) + be32(H) + be32(W) + be16(8) + be16(3)
out += be32(0)  # color mode data
out += be32(0)  # image resources
out += layer_mask
# 合成图（不压缩 RGB）
out += be16(0)
for c in range(3):
    out += bytes([60 + c * 40]) * (W * H)

path = sys.argv[1] if len(sys.argv) > 1 else 'test.psd'
with open(path, 'wb') as f:
    f.write(out)
print('wrote', path, len(out), 'bytes', 'layers=', len(layers))
