import cv2,numpy as np
from seg import load
def emblem(i,keep,Wt,g,a):
    H,W=g.shape; ys=np.where((a>0.9).any(1))[0]; y0,y1=ys[0],ys[-1]; h=y1-y0; right=i in(71,72)
    g8=(np.clip(g,0,1)*255).astype(np.uint8); med=cv2.medianBlur(g8,19).astype(np.float32)/255
    solid=cv2.morphologyEx(keep,cv2.MORPH_CLOSE,np.ones((13,13),np.uint8))
    hc=((np.abs(g-med)>0.055*Wt)&(solid>0)).astype(np.uint8); hc=cv2.morphologyEx(hc,cv2.MORPH_CLOSE,np.ones((3,7),np.uint8))
    n,l,s,c=cv2.connectedComponentsWithStats(hc); out=[]
    for k in range(1,n):
        x,y,w,hh,ar=s[k]; cx,cy=c[k]; fx=(1-cx/W) if right else cx/W
        if not(8<=w<=46 and 4<=hh<=24 and ar>22 and w/hh<6.5): continue
        if not(0.04<fx<0.44 and y0+0.24*h<cy<y0+0.66*h): continue
        p=9; X0,X1,Y0,Y1=max(0,x-p),min(W,x+w+p),max(0,y-p),min(H,y+hh+p); ring=np.ones((Y1-Y0,X1-X0),bool); ring[y-Y0-1 if y-Y0>0 else 0:y+hh-Y0+1,x-X0-1 if x-X0>0 else 0:x+w-X0+1]=0
        kr=keep[Y0:Y1,X0:X1][ring].mean(); smooth=(np.abs(g-med)[Y0:Y1,X0:X1][ring]<0.05*Wt).mean()
        if kr<0.86 or smooth<0.86: continue
        out.append((ar*kr*smooth,int(round(cx)),int(round(cy)),int(w/2+2),int(hh/2+2)))
    out.sort(reverse=True); return [o[1:] for o in out[:1]]
