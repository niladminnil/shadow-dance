# -*- coding: utf-8 -*-
import zipfile, os, sys
p = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(p)
z = zipfile.ZipFile(p)
for n in z.namelist():
    if n.lower().endswith(('.bmp', '.png', '.jpg', '.xml')):
        data = z.read(n)
        dest = os.path.join(out, os.path.basename(n))
        open(dest, 'wb').write(data)
        print(n, len(data), '->', dest)
print('--- metadata.xml ---')
if 'metadata/metadata.xml' in z.namelist():
    print(z.read('metadata/metadata.xml')[:1200].decode('utf-8', 'replace'))
