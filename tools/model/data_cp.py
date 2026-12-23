# rasterise the carparts polygons once: allowed-class bitmasks at 256 px, upright images only are favoured later
import cv2,glob,numpy as np,os
B=lambda *k:sum(1<<x for x in k)
M={0:B(1,5,6,7),1:B(1,2),2:B(2),3:B(1,2),4:B(4),5:B(4),6:B(1,2),7:B(4),8:B(1,5,6,7),9:B(1,2),10:B(2),11:B(1,2),12:B(4),13:B(4),14:B(1,2),15:B(4),16:B(1,6),17:B(1,7),19:B(1,7),20:B(1,2,5,6),21:B(1,2,5,6),22:B(3)}
S=288
for sp in('train','val'):
    I=[];L=[];P=[];Q=[];turned=0
    for f in sorted(glob.glob(f'cp/images/{sp}/*.jpg')):
        im=cv2.resize(cv2.imread(f),(S,S),interpolation=cv2.INTER_AREA); lab=[]
        for l in open(f.replace('images','labels').replace('.jpg','.txt')):
            v=l.split(); p=np.array(v[1:],float).reshape(-1,2)*S
            if int(v[0]) in M and len(p)>2: lab.append((int(v[0]),p.astype(np.int32)))
        if not lab: continue
        # which way is up: windows sit above bumpers and wheels. Turn photos that were rotated by a quarter or half.
        def mid(cs):
            q=[(cv2.contourArea(p),p.mean(0)) for c,p in lab if c in cs]; a=sum(x for x,_ in q); return None if a<30 else sum(x*y for x,y in q)/a
        up,dn=mid({2,3,10,11,1,9}),mid({0,8,22,4,5,7,12,13,15}); known=False
        if up is not None and dn is not None:
            v=dn-up; n=float(np.hypot(*v))
            if n>.08*S and max(abs(v))>1.8*min(abs(v)):
                known=True; k=0 if v[1]>=abs(v[0]) else 2 if -v[1]>=abs(v[0]) else 3 if v[0]>0 else 1
                if k:
                    im=np.rot90(im,k).copy(); e=S-1
                    R={1:lambda p:np.stack([p[:,1],e-p[:,0]],1),2:lambda p:e-p,3:lambda p:np.stack([e-p[:,1],p[:,0]],1)}[k]; lab=[(c,R(p).astype(np.int32)) for c,p in lab]; turned+=1
        h=np.zeros((S,S),np.uint8); cv2.fillConvexPoly(h,cv2.convexHull(np.concatenate([p for _,p in lab])),1)
        if known:                                          # roof may rise above the labelled glass; sides and ground do not
            up_=np.zeros((37,15),np.uint8); cv2.ellipse(up_,(7,18),(7,18),0,0,180,1,-1); up_[14:18]=1; h=cv2.dilate(h,up_[::1])
        else: h=cv2.dilate(h,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(35,35)))
        t=np.where(h>0,255,1).astype(np.uint8)
        for c,p in sorted(lab,key=lambda q:-cv2.contourArea(q[1])): cv2.fillPoly(t,[p],M[c])
        I.append(im);L.append(t); g=[p for c,p in lab if c==8] or [p for c,p in lab if c in(19,20,1)]; g=max(g,key=cv2.contourArea) if g and known else None; Q.append([*cv2.boundingRect(g),8 in [c for c,_ in lab],os.path.basename(f).split('_jpg')[0]] if g is not None else [0,0,0,0,False,'']); b=[p for c,p in lab if c in(0,8)]; q=cv2.minAreaRect(max(b,key=cv2.contourArea)) if b and known else None; P.append([*q[0],*q[1],q[2]] if q else [0]*5)
    np.savez(f'cp_{sp}.npz',i=np.array(I),l=np.array(L),p=np.array(P,np.float32)); import json; json.dump([[*map(int,q[:4]),bool(q[4]),q[5]] for q in Q],open(f'badge_{sp}.json','w')); print(sp,len(I),'turned',turned,'with bumper',sum(x[2]>0 for x in P))
