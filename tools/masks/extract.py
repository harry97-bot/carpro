import zipfile,re,io,collections,json,hashlib
from PIL import Image
z=zipfile.ZipFile("/mnt/user-data/uploads/1567b806-____________.xlsx")
rel=dict(re.findall(r'Id="(\w+)"[^>]*?Target="\.\./media/([^"]+)"',z.read('xl/drawings/_rels/drawing1.xml.rels').decode()))
d=z.read('xl/drawings/drawing1.xml').decode()
m={}
for a in re.findall(r'<xdr:(?:one|two)CellAnchor.*?</xdr:(?:one|two)CellAnchor>',d,re.S):
    r=int(re.search(r'<xdr:row>(\d+)',a)[1]); e=re.search(r'r:embed="(\w+)"',a)
    if e: m.setdefault(r,[]).append(rel[e[1]])
print(len(m),[r for r in range(1,163) if r not in m],[r for r in m if len(m[r])>1])
st=collections.Counter(); hs=collections.defaultdict(list)
for r,f in sorted(m.items()):
    b=z.read('xl/media/'+f[0]); im=Image.open(io.BytesIO(b)); 
    im.load(); A=im.convert('RGBA'); al=A.getchannel('A').getextrema()
    st[(im.mode,im.size,al[0])]+=1; hs[hashlib.md5(b).hexdigest()].append(r)
    A.save(f'raw/{r:03d}.png')
print(st.most_common(25)); print([v for v in hs.values() if len(v)>1])
