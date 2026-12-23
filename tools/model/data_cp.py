# rasterise the carparts polygons once: allowed-class bitmasks at 256 px, upright images only are favoured later
import cv2,glob,numpy as np,os
B=lambda *k:sum(1<<x for x in k)
M={0:B(1,5,6,7),1:B(1,2),2:B(2),3:B(1,2),4:B(4),5:B(4),6:B(1,2),7:B(4),8:B(1,5,6,7),9:B(1,2),10:B(2),11:B(1,2),12:B(4),13:B(4),14:B(1,2),15:B(4),16:B(1,6),17:B(1,7),19:B(1,7),20:B(1,2,5,6),21:B(1,2,5,6),22:B(3)}
S=288
for sp in('train','val'):
    I=[];L=[]
    for f in sorted(glob.glob(f'cp/images/{sp}/*.jpg')):
        im=cv2.resize(cv2.imread(f),(S,S),interpolation=cv2.INTER_AREA); lab=[]
        for l in open(f.replace('images','labels').replace('.jpg','.txt')):
            v=l.split(); p=np.array(v[1:],float).reshape(-1,2)*S
            if int(v[0]) in M and len(p)>2: lab.append((int(v[0]),p.astype(np.int32)))
        if not lab: continue
        h=np.zeros((S,S),np.uint8); cv2.fillConvexPoly(h,cv2.convexHull(np.concatenate([p for _,p in lab])),1)
        h=cv2.dilate(h,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(35,35)))
        t=np.where(h>0,255,1).astype(np.uint8)
        for c,p in sorted(lab,key=lambda q:-cv2.contourArea(q[1])): cv2.fillPoly(t,[p],M[c])
        I.append(im);L.append(t)
    np.savez(f'cp_{sp}.npz',i=np.array(I),l=np.array(L)); print(sp,len(I))
