"""Generate the original Paper Robot Courier fixture with Python and Pillow.

Run this file to recreate the PNG atlas, atlas index and Spine-compatible rig
in the same directory. All artwork and animation are built from code below.
"""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
import json
import math
import random

S = 3
INK = '#26383d'
SEA = '#167f79'
TEAL = '#55bea6'
MINT = '#96d8bc'
WARM = '#dbbb91'
PAPER = '#f5e1b7'
PALE = '#fff1cd'
RED = '#de7159'
PEACH = '#f5a176'
GOLD = '#eab769'
BLUE = '#294850'
DARK = '#182d37'
parts = {}


class Board:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.im = Image.new('RGBA', (w*S, h*S))
        self.draw = ImageDraw.Draw(self.im)

    def p(self, pts):
        return [(round(x*S), round(y*S)) for x, y in pts]

    def box(self, box):
        return tuple(round(x*S) for x in box)

    def polygon(self, pts, fill, outline=None, width=2):
        self.draw.polygon(self.p(pts), fill=fill)
        if outline:
            self.line([*pts, pts[0]], outline, width)

    def line(self, pts, fill, width=1):
        self.draw.line(self.p(pts), fill=fill, width=max(1, round(width*S)), joint='curve')

    def oval(self, box, fill, outline=None, width=1):
        self.draw.ellipse(self.box(box), fill=fill, outline=outline, width=max(1, round(width*S)))

    def rect(self, box, r, fill, outline=None, width=1):
        self.draw.rounded_rectangle(self.box(box), r*S, fill=fill, outline=outline, width=max(1, round(width*S)))

    def bolt(self, x, y, fill=PAPER, radius=3):
        self.oval((x-radius, y-radius, x+radius, y+radius), INK)
        self.oval((x-radius+1, y-radius+1, x+radius-1, y+radius-1), fill)
        self.line([(x-1, y+1), (x+1, y-1)], INK, .8)

    def finish(self, name, grain=True):
        im = self.im.resize((self.w, self.h), Image.Resampling.LANCZOS)
        if grain:
            rng = random.Random(name)
            pix = im.load()
            for y in range(self.h):
                for x in range(self.w):
                    r, g, b, a = pix[x, y]
                    if a > 232:
                        amount = rng.choice([-15, -8, -4, -2, 0, 0, 1, 2, 3, 7])
                        pix[x, y] = (*(min(255, max(0, c+amount)) for c in (r,g,b)), a)
        parts[name] = im


p = Board(174, 34)
p.oval((11, 9, 163, 26), '#17272b5c')
p.oval((25, 13, 149, 24), '#17272b79')
p.im = p.im.filter(ImageFilter.GaussianBlur(5))
p.finish('ground-shadow', False)

p = Board(76, 65)
p.polygon([(3,56), (13,26), (42,8), (65,5), (73,17), (63,30), (44,24), (31,34), (24,55), (9,53)], '#8c3e45', INK)
p.polygon([(6,47), (18,24), (48,6), (66,5), (68,14), (58,22), (46,19), (27,31), (19,52), (9,49)], RED)
p.line([(9,47),(24,27),(48,11),(64,9)], PEACH, 2)
p.line([(14,46),(16,41)], PAPER, 2)
p.line([(18,38),(21,34)], PAPER, 2)
p.finish('neck-ribbon')

p = Board(70, 82)
p.polygon([(20,9),(62,8),(66,14),(64,63),(51,76),(16,75),(5,66),(7,40)], SEA, INK, 4)
p.polygon([(8,41),(20,11),(58,10),(56,22),(17,39)], MINT)
p.line([(13,51),(12,64),(20,69),(46,68),(58,58),(60,20)], TEAL, 2)
p.polygon([(25,17),(59,17),(60,32),(38,39),(19,33)], PAPER, INK)
p.line([(21,22),(39,30),(58,22)], WARM, 2)
p.bolt(49,34,PEACH)
p.rect((21,47,48,62), 3, BLUE, INK)
p.line([(25,53),(31,53)], GOLD, 2)
p.line([(35,53),(43,53)], MINT, 2)
p.finish('mail-satchel')

p = Board(78, 45)
p.polygon([(15,6),(61,6),(72,17),(68,34),(53,40),(22,40),(9,30),(7,17)], BLUE, INK, 4)
p.polygon([(13,15),(63,15),(66,25),(58,31),(22,33),(12,28)], SEA)
p.line([(19,11),(58,11)], TEAL, 3)
p.rect((28,19,50,33),4,PAPER,INK,2)
p.line([(33,25),(45,25)], SEA, 2)
p.bolt(19,26,TEAL)
p.bolt(58,25,TEAL)
p.finish('hip-coupler')

p = Board(114, 99)
p.polygon([(14,15),(29,7),(89,8),(103,19),(108,69),(95,88),(71,94),(28,89),(11,77),(8,35)], INK, INK, 5)
p.polygon([(15,17),(31,9),(87,10),(100,21),(105,68),(94,85),(70,91),(28,86),(13,75),(11,37)], SEA)
p.polygon([(16,18),(36,11),(86,12),(97,23),(95,68),(82,81),(30,82),(16,71),(14,42)], PAPER)
p.polygon([(16,18),(36,11),(86,12),(97,22),(24,25),(15,42)], PALE)
p.polygon([(83,26),(96,24),(95,67),(81,80),(29,82),(17,72),(78,72)], WARM)
p.line([(18,46),(18,67),(29,77)], PALE, 2)
p.line([(64,87),(82,85),(90,80)], TEAL, 2)
p.rect((19,31,83,66), 6, BLUE, INK, 2)
p.rect((25,36,77,61), 5, DARK)
p.line([(30,51),(35,51),(38,43),(44,57),(48,47),(56,47)], TEAL, 1.8)
p.oval((64,43,70,49), PEACH)
p.oval((64,52,70,57), GOLD)
p.bolt(20,21,TEAL); p.bolt(90,21,TEAL)
p.bolt(26,76,TEAL); p.bolt(90,72,TEAL)
p.finish('torso')

p = Board(64, 48)
p.polygon([(10,9),(54,6),(59,15),(56,38),(48,44),(12,44),(5,37),(5,16)], INK, INK, 4)
p.polygon([(8,15),(15,9),(54,8),(56,16),(53,38),(48,41),(12,41),(8,36)], RED)
p.polygon([(8,15),(16,11),(54,9),(50,29),(29,34),(10,27)], PEACH, INK, 1.4)
p.line([(12,36),(22,31)], '#a3454c', 2)
p.line([(49,37),(43,31)], '#a3454c', 2)
p.polygon([(27,30),(34,26),(38,32),(31,37)], GOLD, INK, 1)
p.line([(19,17),(31,17)], PAPER, 1.3)
p.line([(19,21),(26,21)], PAPER, 1.3)
p.finish('sealed-parcel')

p = Board(121, 90)
p.polygon([(11,35),(14,21),(28,11),(89,7),(104,17),(111,36),(112,62),(101,77),(77,83),(30,81),(15,72),(8,51)], INK, INK, 4)
p.polygon([(10,36),(17,21),(29,13),(88,9),(102,20),(109,37),(110,61),(98,75),(77,81),(30,79),(16,70),(10,51)], SEA)
p.polygon([(17,35),(22,23),(34,16),(87,12),(99,22),(103,35),(104,62),(95,72),(76,76),(31,75),(20,68),(15,51)], PAPER)
p.polygon([(19,35),(23,24),(34,17),(87,13),(98,22),(96,27),(31,29),(24,40)], PALE)
p.polygon([(100,32),(104,42),(104,60),(94,71),(78,75),(36,74),(30,70),(80,67),(94,58)], WARM)
p.rect((17,37,28,59),5,PEACH,INK,2)
p.line([(21,42),(21,54)], PAPER, 1.5)
p.polygon([(33,29),(89,25),(99,33),(99,59),(91,67),(40,67),(31,59),(29,39)], BLUE, INK, 3)
p.polygon([(34,34),(88,29),(94,35),(95,57),(88,62),(41,63),(35,58),(33,42)], DARK)
p.line([(36,39),(41,35),(86,31)], '#53706a', 1.4)
p.bolt(96,19,TEAL,2.5)
p.bolt(94,69,TEAL,2.5)
p.line([(35,73),(57,73)], PALE, 1.6)
p.finish('head-shell')

for state in ['open', 'shut', 'smile']:
    p = Board(68, 38)
    if state == 'open':
        p.rect((16,10,25,23),4,MINT)
        p.rect((42,9,51,22),4,MINT)
        p.line([(19,11),(21,11)], PALE, 1.8)
        p.line([(45,10),(47,10)], PALE, 1.8)
        p.line([(30,25),(35,27),(40,23)], MINT, 1.6)
    elif state == 'shut':
        p.line([(16,18),(24,18)], MINT, 2)
        p.line([(42,17),(50,17)], MINT, 2)
        p.line([(29,24),(34,25),(39,23)], MINT, 1.6)
    else:
        p.line([(15,15),(19,11),(23,10),(27,14)], MINT, 2.5)
        p.line([(41,14),(45,10),(49,9),(53,13)], MINT, 2.5)
        p.polygon([(28,22),(41,21),(37,27),(33,28),(30,26)], MINT)
    p.line([(12,22),(16,22)], '#627859', 1.2)
    p.line([(53,20),(57,19)], '#627859', 1.2)
    p.finish('face-' + state)

p = Board(41, 60)
p.rect((12,39,31,55),4,SEA,INK,2)
p.line([(22,45),(23,26),(19,13)], INK, 5)
p.line([(21,43),(22,27),(18,14)], PAPER, 1.4)
p.polygon([(12,11),(18,4),(27,5),(31,13),(27,22),(16,22),(11,18)], RED, INK, 2.5)
p.polygon([(13,12),(18,6),(26,7),(21,13),(15,17)], PEACH)
p.oval((17,8,21,12), PALE)
p.bolt(21,48,MINT)
p.finish('antenna')

for near in [False, True]:
    suffix = 'near' if near else 'far'
    main, shade, edge = (TEAL, SEA, MINT) if near else ('#6f9492','#4f7276','#aac1a9')
    p = Board(48, 65)
    p.polygon([(11,9),(35,8),(43,19),(41,43),(33,56),(15,56),(7,46),(6,25)], shade, INK, 4)
    p.polygon([(11,16),(19,8),(36,9),(41,20),(36,37),(15,39),(8,30)], main, INK, 2)
    p.line([(10,27),(15,17),(29,15),(34,17)], edge, 2)
    p.polygon([(11,40),(13,47),(23,53),(30,50),(32,40)], GOLD if near else WARM, INK, 1.5)
    p.bolt(25,28,PAPER if near else edge,4)
    p.finish('upper-arm-' + suffix)
    p = Board(41, 60)
    p.polygon([(12,7),(30,7),(37,16),(35,43),(26,52),(14,53),(7,46),(5,24)], shade, INK, 4)
    p.polygon([(11,19),(26,15),(34,21),(32,40),(25,47),(14,47),(10,43)], PAPER if near else main)
    p.line([(13,22),(25,18),(30,21)], PALE if near else edge, 2)
    p.line([(16,28),(27,26)], RED if near else INK, 2)
    p.line([(15,33),(25,31)], WARM if near else edge, 1.4)
    p.bolt(20,13,edge)
    p.finish('forearm-' + suffix)
    p = Board(47, 63)
    p.polygon([(10,8),(33,8),(41,19),(39,44),(31,54),(15,54),(7,46),(5,25)], shade, INK, 4)
    p.polygon([(12,19),(35,16),(37,24),(33,43),(24,48),(12,44),(9,28)], main)
    p.line([(12,26),(19,21),(33,20)], edge, 2)
    p.line([(16,31),(30,29)], INK, 1)
    p.bolt(23,12,PAPER)
    p.finish('thigh-' + suffix)
    p = Board(49, 66)
    p.polygon([(9,8),(33,7),(40,14),(44,44),(36,54),(12,55),(6,47),(5,20)], shade, INK, 4)
    p.polygon([(11,18),(34,17),(39,22),(40,42),(34,50),(14,50),(9,43)], PAPER if near else main)
    p.polygon([(10,41),(38,36),(40,42),(34,50),(14,50)], WARM if near else shade)
    p.line([(11,28),(14,21),(26,19)], PALE if near else edge, 2)
    p.line([(16,45),(31,42)], RED if near else edge, 2)
    p.bolt(23,12,edge, 4)
    p.finish('shin-' + suffix)
    p = Board(63, 38)
    p.polygon([(8,8),(26,7),(33,16),(48,17),(57,23),(59,30),(51,34),(9,34),(5,28)], DARK, INK, 4)
    p.polygon([(9,10),(26,9),(33,18),(48,19),(56,25),(55,29),(10,30),(7,27)], main)
    p.polygon([(32,19),(48,20),(55,25),(53,27),(30,27),(27,23)], GOLD if near else edge)
    p.line([(9,31),(53,31)], SEA if near else main, 1.4)
    p.line([(12,14),(25,13),(28,17)], edge, 1.8)
    p.bolt(17,24,edge)
    p.finish('boot-' + suffix)
    p = Board(36, 43)
    p.polygon([(9,8),(24,7),(31,13),(31,27),(26,37),(14,39),(7,31),(6,21)], RED if near else shade, INK, 3)
    p.polygon([(11,12),(24,10),(28,15),(26,24),(16,27),(10,23)], PAPER if near else main)
    p.line([(12,29),(23,27),(26,23)], PEACH if near else edge, 1.5)
    p.bolt(18,12,TEAL if near else edge,2.5)
    p.finish('glove-' + suffix)

p = Board(48, 55)
p.polygon([(15,8),(27,7),(31,14),(38,19),(43,31),(39,40),(34,41),(32,49),(25,50),(20,47),(15,50),(11,45),(5,36),(6,27),(10,24),(11,14)], RED, INK, 3)
p.polygon([(15,13),(25,11),(29,17),(32,25),(38,27),(38,34),(32,37),(29,44),(23,43),(18,45),(12,38),(10,31),(14,26)], PEACH)
p.line([(18,31),(17,42)], INK, 1.3)
p.line([(26,32),(26,42)], INK, 1.3)
p.line([(14,24),(22,22),(30,25)], PAPER, 1.7)
p.bolt(21,15,TEAL,3)
p.finish('glove-wave')

# Compact shelf packing leaves a gap between transparent-edged regions.
atlas_width = 512
x, y, row_h = 4, 4, 0
boxes = {}
for name, im in sorted(parts.items(), key=lambda part: -part[1].height):
    if x + im.width + 4 > atlas_width:
        x, y, row_h = 4, y + row_h + 6, 0
    boxes[name] = (x, y, im.width, im.height)
    x += im.width + 6
    row_h = max(row_h, im.height)
atlas_height = y + row_h + 4
atlas = Image.new('RGBA', (atlas_width, atlas_height))
atlas_text = ['paper-robot.png', f'size: {atlas_width},{atlas_height}', 'format: RGBA8888', 'filter: Linear,Linear', 'repeat: none']
for name, im in parts.items():
    x,y,w,h = boxes[name]
    atlas.paste(im, (x,y))
    atlas_text += [name, '  rotate: false', f'  xy: {x}, {y}', f'  size: {w}, {h}', f'  orig: {w}, {h}', '  offset: 0, 0', '  index: -1']

bones = []
def bone(name, parent=None, x=0, y=0, length=0, rotation=0):
    bones.append({k:v for k,v in zip(['name','parent','x','y','length','rotation'], [name,parent,x,y,length,rotation]) if v})

bone('root')
bone('ground', 'root', 0, 5)
bone('pelvis', 'root', 0, 100, 23)
bone('torso', 'pelvis', 0, 33, 44)
bone('satchel', 'torso', -27, 23, 43, -11)
bone('ribbon', 'torso', -16, 50, 38, 4)
bone('head', 'torso', 5, 59, 36)
bone('antenna', 'head', -21, 32, 28)
bone('parcel', 'torso', 16, -17, 24, -13)
for side, sign in [('far',-1),('near',1)]:
    bone(f'{side}-thigh', 'pelvis', sign*19, -9, 40)
    bone(f'{side}-shin', f'{side}-thigh', 0, -40, 39)
    bone(f'{side}-foot', f'{side}-shin', 0, -39, 21)
    bone(f'{side}-upper-arm', 'torso', sign*44, 23, 35, sign*8)
    bone(f'{side}-forearm', f'{side}-upper-arm', 0, -35, 31, -6)
    bone(f'{side}-hand', f'{side}-forearm', 0, -31, 14, 2)

slots = []
attachments = {}
def slot(name, bone_name, material, x=0, y=0, rotation=0, alternatives=()):
    slots.append({'name':name, 'bone':bone_name, 'attachment':material})
    attachments[name] = {}
    for path in [material, *alternatives]:
        w,h = parts[path].size
        att = dict(x=x, y=y, width=w, height=h)
        if rotation:
            att['rotation'] = rotation
        attachments[name][path] = att

def limbs(side):
    slot(f'{side}-thigh', f'{side}-thigh', f'thigh-{side}', 0, -18)
    slot(f'{side}-shin', f'{side}-shin', f'shin-{side}', 0, -17)
    slot(f'{side}-boot', f'{side}-foot', f'boot-{side}', 10, -1)

def sleeve(side):
    slot(f'{side}-sleeve', f'{side}-upper-arm', f'upper-arm-{side}', 0, -12)
    slot(f'{side}-forearm', f'{side}-forearm', f'forearm-{side}', 0, -13)
    slot(f'{side}-glove', f'{side}-hand', f'glove-{side}', 0, -8, alternatives=['glove-wave'] if side == 'near' else [])

slot('contact-shadow', 'ground', 'ground-shadow')
limbs('far')
sleeve('far')
slot('satchel', 'satchel', 'mail-satchel', -27, -23)
slot('ribbon', 'ribbon', 'neck-ribbon', -27, -16)
limbs('near')
slot('pelvis', 'pelvis', 'hip-coupler', 0, -3)
slot('torso', 'torso', 'torso', 0, 0)
slot('antenna', 'antenna', 'antenna', 0, 17)
slot('head', 'head', 'head-shell', 0, 0)
slot('face', 'head', 'face-open', 6, -3, alternatives=['face-shut','face-smile'])
slot('parcel', 'parcel', 'sealed-parcel')
sleeve('near')

EASE = [.38, 0, .62, 1]
def n(value):
    value = round(value,4)
    return int(value) if value == int(value) else value
def scalar(times, values, field, curve=EASE):
    return [{**{'time':n(t),field:n(val)}, **({'curve':curve} if curve and i < len(times)-1 else {})} for i,(t,val) in enumerate(zip(times,values))]
def pair(times, values, curve=EASE):
    return [{**{'time':n(t),'x':n(a),'y':n(b)}, **({'curve':curve} if curve and i < len(times)-1 else {})} for i,(t,(a,b)) in enumerate(zip(times,values))]
def track(clip, name, **tracks):
    clip.setdefault('bones', {}).setdefault(name, {}).update(tracks)
def switch(clip,name,changes):
    clip.setdefault('slots', {})[name] = {'attachment':[{'time':t, 'name':path} for t,path in changes]}

idle={}
t=[0,.6,1.2,1.8,2.4]
track(idle,'pelvis',translate=pair(t,[(0,0),(0,.8),(0,2.7),(0,1.1),(0,0)]))
track(idle,'torso',rotate=scalar(t,[0,-1.4,1.2,1.8,0],'angle'))
track(idle,'head',rotate=scalar(t,[0,2,-2,-.5,0],'angle'), translate=pair(t,[(0,0),(.6,.7),(.9,0),(.5,-.4),(0,0)]))
track(idle,'antenna',rotate=scalar(t,[0,5,-7,2,0],'angle'))
track(idle,'ribbon',rotate=scalar(t,[0,3,-3,-1,0],'angle'))
track(idle,'satchel',rotate=scalar(t,[0,-2,2.4,1,0],'angle'))
track(idle,'near-forearm',rotate=scalar(t,[0,3,5,1,0],'angle'))
track(idle,'far-upper-arm',rotate=scalar(t,[0,-2,-3,-1,0],'angle'))
switch(idle,'face',[(0,'face-open'),(1.12,'face-shut'),(1.21,'face-open')])

# Upper-body counter-rotation and geometric two-segment leg keys for planted feet.
walk={}
stride=1.2
steps=16
times=[i*stride/steps for i in range(steps+1)]
phases=[i/steps for i in range(steps+1)]
pelvis=[(1.4*math.sin(2*math.pi*p), -5.8 + 1.6*math.cos(4*math.pi*p)) for p in phases]
track(walk,'pelvis',translate=pair(times,pelvis,None))
track(walk,'torso',rotate=scalar(times,[3.5+2.8*math.sin(2*math.pi*p) for p in phases],'angle',None))
track(walk,'head',rotate=scalar(times,[-1.7+2.2*math.cos(2*math.pi*p) for p in phases],'angle',None))
track(walk,'antenna',rotate=scalar(times,[8*math.sin(4*math.pi*p+.65) for p in phases],'angle',None))
track(walk,'ribbon',rotate=scalar(times,[-6+8*math.sin(4*math.pi*p-.5) for p in phases],'angle',None))
track(walk,'satchel',rotate=scalar(times,[3+6*math.sin(2*math.pi*p-1.1) for p in phases],'angle',None))
track(walk,'parcel',rotate=scalar(times,[1.5*math.cos(4*math.pi*p) for p in phases],'angle',None))
track(walk,'ground',scale=pair(times,[(1+.04*math.cos(4*math.pi*p),1-.05*math.cos(4*math.pi*p)) for p in phases],None))
for side, phase, sign in [('near',0,1),('far',.5,-1)]:
    a1, a2, feet = [], [], []
    for p,(hip_x,hip_y) in zip(phases,pelvis):
        u=(p+phase)%1
        if u < .57:
            t=u/.57
            px=26-52*t
            py=16
            foot_angle=10*(1-t)**4-13*t**5
        else:
            t=(u-.57)/.43
            px=-26+52*(.5-.5*math.cos(math.pi*t))
            py=16+23*math.sin(math.pi*t)
            foot_angle=-13*(1-t)+10*t
        dx,dy=px-hip_x,py-(91+hip_y)
        distance=min(78.99,math.hypot(dx,dy))
        theta=math.atan2(dx,-dy)
        thigh=math.degrees(theta+math.acos((40**2+distance**2-39**2)/(2*40*distance)))
        shin=-math.degrees(math.acos((distance**2-40**2-39**2)/(2*40*39)))
        a1.append(thigh); a2.append(shin); feet.append(foot_angle-thigh-shin)
    track(walk,f'{side}-thigh',rotate=scalar(times,a1,'angle',None))
    track(walk,f'{side}-shin',rotate=scalar(times,a2,'angle',None))
    track(walk,f'{side}-foot',rotate=scalar(times,feet,'angle',None))
    track(walk,f'{side}-upper-arm',rotate=scalar(times,[-sign*29*math.cos(2*math.pi*p-.4)-sign*3 for p in phases],'angle',None))
    track(walk,f'{side}-forearm',rotate=scalar(times,[8-sign*13*math.sin(2*math.pi*p-.6) for p in phases],'angle',None))
    track(walk,f'{side}-hand',rotate=scalar(times,[sign*6*math.sin(2*math.pi*p-.6) for p in phases],'angle',None))
switch(walk,'face',[(0,'face-open'),(.92,'face-shut'),(1,'face-open')])

wave={}
t=[0,.18,.41,.64,.82,1,1.18,1.36,1.55,1.82,2.04,2.3]
track(wave,'near-upper-arm',rotate=scalar(t,[0,-9,140,145,141,146,140,145,137,63,-6,0],'angle'))
track(wave,'near-forearm',rotate=scalar(t,[0,-13,33,-5,31,-4,31,-4,19,52,7,0],'angle'))
track(wave,'near-hand',rotate=scalar(t,[0,4,-18,18,-11,18,-10,16,-9,-14,3,0],'angle'))
track(wave,'torso',rotate=scalar(t,[0,-5,5,7,5,6,4,6,3,1,-2,0],'angle'))
track(wave,'pelvis',translate=pair(t,[(0,0),(-2,-2),(3,3),(4,2),(4,2),(4,2),(3,1),(3,2),(2,1),(1,-2),(0,-1),(0,0)]))
track(wave,'head',rotate=scalar(t,[0,6,-8,-9,-7,-8,-7,-8,-4,2,3,0],'angle'))
track(wave,'antenna',rotate=scalar(t,[0,3,9,-9,5,-5,4,-3,3,-7,6,0],'angle'))
track(wave,'ribbon',rotate=scalar(t,[0,-5,7,11,4,8,4,8,3,-5,2,0],'angle'))
track(wave,'far-upper-arm',rotate=scalar(t,[0,-9,5,8,4,6,4,6,4,-2,-4,0],'angle'))
switch(wave,'near-glove',[(0,'glove-near'),(.35,'glove-wave'),(1.78,'glove-near')])
switch(wave,'face',[(0,'face-open'),(.2,'face-shut'),(.33,'face-smile'),(1.65,'face-open')])

doc = {
  'skeleton': {'name':'Paper Robot Courier', 'spine':'3.8.75', 'width':310, 'height':310, 'fps':30},
  'bones':bones, 'slots':slots, 'skins':[{'name':'default','attachments':attachments}],
  'animations':{'idle':idle, 'walk':walk, 'wave':wave},
}
out=Path(__file__).resolve().parent
atlas.save(out/'paper-robot.png', optimize=True)
(out/'paper-robot.atlas').write_text('\n'.join(atlas_text)+'\n', encoding='utf-8')
# One key per line keeps the editable fixture readable without repeating blank indentation.
def format_json(data):
    text = json.dumps(data, indent=2, ensure_ascii=False)
    import re
    return re.sub(r'\{[^{}]*\}', lambda m: json.dumps(json.loads(m.group()), ensure_ascii=False) if '\n' in m.group() else m.group(), text)
(out/'paper-robot.json').write_text(format_json(doc)+'\n', encoding='utf-8')
print(len(parts), atlas.size, len(bones), len(slots), [(f.name,f.stat().st_size) for f in out.iterdir()])
