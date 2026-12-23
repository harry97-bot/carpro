import cv2,numpy as np,glob,sys,json
def load(i):
    a=cv2.imread(f'raw/{i:03d}.png',cv2.IMREAD_UNCHANGED).astype(np.float32)/255
    return a[...,:3],a[...,3]
def wheels(g,op):
    H,W=g.shape; dark=np.clip((0.36-g)/0.26,0,1)*op; best=[]
    cand=[]
    for ry in range(22,52,2):
        for asp in (0.5,0.6,0.7,0.8,0.9,1.0):
            rx=ry*asp; yy,xx=np.mgrid[-ry:ry+1,-ry:ry+1]; r=np.sqrt((xx/rx)**2+(yy/ry)**2)
            k=((r>0.80)&(r<=0.99)).astype(np.float32); k/=k.sum()
            s=cv2.filter2D(dark,-1,k,borderType=cv2.BORDER_CONSTANT)
            s=s+0.0022*ry
            s[:int(H*0.45)]=0
            for _ in range(3):
                _,m,_,p=cv2.minMaxLoc(s); cand.append((m,p[0],p[1],rx,ry)); cv2.circle(s,p,14,0,-1)
    cand.sort(reverse=True); out=[]
    for c in cand:
        if c[0]<0.80: break
        if any(abs(c[1]-o[1])<(c[3]+o[3])*1.15 for o in out): continue
        # tyre bottom sits near the bottom of the car
        col=np.where(op[:,min(W-1,c[1])]>0.5)[0]
        if len(col)==0 or col[-1]-(c[2]+c[4])>16: continue
        if out and not 0.55<c[4]/out[0][4]<1.6: continue
        out.append(c)
        if len(out)==2: break
    return out
def seg(i,dark_car=False,lo=None,frac=0.25):
    c,a=load(i); g=cv2.cvtColor(c,cv2.COLOR_BGR2GRAY); op=(a>0.9).astype(np.float32); H,W=g.shape
    hsv=cv2.cvtColor(c,cv2.COLOR_BGR2HSV); sat=hsv[...,1]
    wh=wheels(g,op)
    v=g[(op>0)&(g>0.35)]; Wt=np.percentile(v,70) if len(v) else 1
    weak=(g>(lo or 0.50)*Wt)&(op>0)&((sat<0.22)|(g<0.3))
    strong=g>0.78*Wt
    gx=cv2.Sobel(g,cv2.CV_32F,1,0);gy=cv2.Sobel(g,cv2.CV_32F,0,1); e=np.hypot(gx,gy)>0.85
    wm=np.zeros((H,W),np.uint8)
    for s,x,y,rx,ry in wh: cv2.ellipse(wm,(x,y),(int(rx*0.97),int(ry*0.97)),0,0,360,1,-1)
    base=(weak&~e&(wm==0)).astype(np.uint8)
    n,lab,st,ce=cv2.connectedComponentsWithStats(base,connectivity=4)
    keep=np.zeros((H,W),np.uint8); A=op.sum(); info=[]
    for k in range(1,n):
        ar=st[k,4]
        if ar<25: continue
        m=lab==k; sf=strong[m].mean()
        if sf<frac: continue
        if ar<0.004*A and ce[k][1]>H*0.42: continue
        keep[m]=1
    # grow back over the edge pixels that were cut out, but only onto light pixels
    for _ in range(3): keep=np.where(weak&(wm==0)&(cv2.dilate(keep,np.ones((3,3),np.uint8))>0),1,keep).astype(np.uint8)
    keep=cv2.morphologyEx(keep,cv2.MORPH_CLOSE,np.ones((5,5),np.uint8)); keep[wm>0]=0; keep[a<0.5]=0
    return keep,wh
if __name__=='__main__':
    fs=range(1,163)
    for i in fs:
        k,wh=seg(i); cv2.imwrite(f'mask/{i:03d}.png',k*255); 
def preview(ids,out,cols=6,w=310,h=170):
    S=np.full((-(-len(ids)//cols)*h,cols*w,3),110,np.uint8)
    for n,i in enumerate(ids):
        c,a=load(i); m=cv2.imread(f'mask/{i:03d}.png',0).astype(np.float32)[...,None]/255
        t=c*np.array([0.9,0.25,0.75]); o=c*(1-m)+t*m; o=o*a[...,None]+0.62*(1-a[...,None]); o=(o*255).astype(np.uint8)
        f=min(w/o.shape[1],(h-2)/o.shape[0]); o=cv2.resize(o,None,fx=f,fy=f,interpolation=cv2.INTER_AREA)
        y,x=(n//cols)*h,(n%cols)*w; S[y:y+o.shape[0],x:x+o.shape[1]]=o; cv2.putText(S,str(i),(x+3,y+14),0,.45,(0,0,255),1)
    cv2.imwrite(out,S)
