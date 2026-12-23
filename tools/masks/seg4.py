import cv2,numpy as np,sys,os,time,json
from seg import load,wheels
from seg2 import body_white
from seg3 import predictor,MAN,rectness
from emblem import emblem
FIX=json.load(open('fix.json')) if os.path.exists('fix.json') else {}
os.makedirs('glass',exist_ok=True); GROW={}
def sam_glass(i,c,g,op,Wt,y0,h):
    f=f'glass/{i}.png'
    if os.path.exists(f): return cv2.imread(f,0)
    if not os.path.exists(f'emb/{i}.npy'): return np.zeros(g.shape,np.uint8)
    H,W=g.shape; A=op.sum(); pred=predictor(i,H,W); G=np.zeros((H,W),np.uint8)
    for y in range(int(y0+0.13*h),int(y0+0.46*h),max(11,int(h*0.075))):
        for x in range(14,W-8,24):
            if not op[y,x] or G[y,x] or g[y,x]>0.84*Wt: continue
            m,s=pred([(x,y)],[1]); m&=op; ar=m.sum()
            if s<0.80 or ar<0.002*A or ar>0.24*A: continue
            if g[m].mean()>0.78*Wt or (g[m]>0.88*Wt).mean()>0.25: continue
            yy=np.where(m)[0]
            if np.percentile(yy,97)>y0+0.60*h or yy.mean()>y0+0.48*h: continue
            G|=m.astype(np.uint8)
    cv2.imwrite(f,G); return G
def seg(i):
    c0,a=load(i); c=(c0*a[...,None]+0.62*(1-a[...,None])).astype(np.float32); fx=FIX.get(str(i),{})
    g=cv2.cvtColor(c,cv2.COLOR_BGR2GRAY); op=a>0.9; H,W=g.shape; A=op.sum()
    sat=cv2.cvtColor(c,cv2.COLOR_BGR2HSV)[...,1]; ys=np.where(op.any(1))[0]; y0,y1=ys[0],ys[-1]; h=y1-y0
    wh=[(1,)+tuple(w) for w in fx.get('wheels',MAN.get(i,[]))] or wheels(g,op.astype(np.float32)); Wt=body_white(g,op.astype(np.float32))
    wm=np.zeros((H,W),np.uint8)
    for w in wh: cv2.ellipse(wm,(int(w[1]),int(w[2])),(int(w[3]*0.98),int(w[4]*0.98)),0,0,360,1,-1)
    gl=sam_glass(i,c,g,op,Wt,y0,h)
    gl=cv2.morphologyEx(gl,cv2.MORPH_CLOSE,np.ones((7,7),np.uint8)); n,l,st,_=cv2.connectedComponentsWithStats(gl); hull=np.zeros_like(gl)
    for k in range(1,n):
        if st[k,4]>=40:
            t=np.zeros_like(gl); cv2.fillConvexPoly(t,cv2.convexHull(cv2.findNonZero((l==k).astype(np.uint8))),1); t[int(y0+0.47*h):]=0; hull|=t
    glass=((hull>0)&(g<0.86*Wt)).astype(np.uint8)
    if not fx.get('poly') and 'hue' not in fx and fx.get('grow',True):
        e0=np.hypot(cv2.Sobel(g,cv2.CV_32F,1,0),cv2.Sobel(g,cv2.CV_32F,0,1))
        yy=np.arange(H)[:,None]; can=op&(g<fx.get('gt',0.76)*Wt)&(yy<y0+fx.get('gy',0.41)*h)&(e0<0.42*Wt); q=((glass>0)|((hull>0)&(g<0.9*Wt))).astype(np.uint8); s0=q.sum()
        for _ in range(60): q=np.where(can&(cv2.dilate(q,np.ones((3,3),np.uint8))>0),1,q).astype(np.uint8)
        q=cv2.morphologyEx(q,cv2.MORPH_CLOSE,np.ones((5,5),np.uint8)); GROW[i]=(int(q.sum()-s0),int(s0))
        if q.sum()-s0<0.45*s0: glass|=q&(g<0.9*Wt).astype(np.uint8); hull|=q
    for p in fx.get('glass',[]): cv2.fillPoly(glass,[np.array(p,np.int32)],1)
    for p in fx.get('unglass',[]): cv2.fillPoly(glass,[np.array(p,np.int32)],0); cv2.fillPoly(hull,[np.array(p,np.int32)],0)
    weak=(g>fx.get('lo',0.50)*Wt)&op&(sat<fx.get('sat',0.24))&(wm==0)&(glass==0); strong=g>0.78*Wt
    e=np.hypot(cv2.Sobel(g,cv2.CV_32F,1,0),cv2.Sobel(g,cv2.CV_32F,0,1))>0.85
    n,lab,st,ce=cv2.connectedComponentsWithStats((weak&~e).astype(np.uint8),connectivity=4)
    rim=cv2.dilate((a<0.5).astype(np.uint8),np.ones((13,13),np.uint8))>0; keep=np.zeros((H,W),np.uint8); plate=np.zeros((H,W),np.uint8)
    for k in range(1,n):
        ar=st[k,4]
        if ar<22: continue
        m=lab==k; cy=ce[k][1]; low=cy>y0+0.42*h; big=ar>0.008*A
        if strong[m].mean()<(0.05 if big and low else 0.25): continue
        if low and 0.0025*A<ar<0.035*A:
            q=cv2.morphologyEx(np.pad(m.astype(np.uint8),9),cv2.MORPH_CLOSE,np.ones((9,9),np.uint8)); r,rw,rh=rectness(q)
            if r>0.82 and 1.9<rw/rh<6.5 and 7<rh<30 and 24<rw<100 and (rim&m).mean()<0.2 and 'pbox' not in fx and (ce[k][0]<0.36*W or i in (71,72)): plate|=cv2.dilate(q[9:-9,9:-9],np.ones((3,3),np.uint8)); continue
        if low and ar<0.004*A and not ((rim&m).mean()>0.12 and ar>0.0007*A and cy<y0+0.92*h): continue
        if not low and ar<0.0012*A and (hull[m]>0).mean()>0.5: continue
        keep[m]=1
    if 'pbox' in fx and os.path.exists(f'emb/{i}.npy'):
        x0,yy0,x1,yy1=fx['pbox']; bx=np.zeros((H,W),np.uint8); bx[yy0-2:yy1+3,x0-2:x1+3]=1
        pm,sc=predictor(i,H,W)([((x0+x1)//2,(yy0+yy1)//2)],[1],box=(x0,yy0,x1,yy1)); inter=(pm&(bx>0)).sum(); full=(x1-x0)*(yy1-yy0)
        plate|=cv2.morphologyEx((pm&(bx>0)).astype(np.uint8),cv2.MORPH_CLOSE,np.ones((9,9),np.uint8)) if inter>0.6*full else (cv2.erode(bx,np.ones((3,3),np.uint8)))
    for p in fx.get('plate',[]): cv2.fillPoly(plate,[np.array(p,np.int32)],1)
    for px,py in fx.get('pick',[]):
        z=lab[max(0,py-6):py+7,max(0,px-6):px+7]; z=z[z>0]
        if len(z): keep[lab==np.bincount(z).argmax()]=1
    ok=weak&(plate==0)
    for _ in range(3): keep=np.where(ok&(cv2.dilate(keep,np.ones((3,3),np.uint8))>0),1,keep).astype(np.uint8)
    keep=cv2.morphologyEx(keep,cv2.MORPH_CLOSE,np.ones((5,5),np.uint8)); keep[(wm>0)|(glass>0)|(plate>0)]=0
    edge=(a>0.05)&(a<=0.9)&(g>0.4); keep=np.where(edge&(cv2.dilate(keep,np.ones((5,5),np.uint8))>0),1,keep).astype(np.uint8)
    if 'hue' in fx:
        hv=cv2.cvtColor((c*255).astype(np.uint8),cv2.COLOR_BGR2HSV); keep=((hv[...,0]>=fx['hue'][0])&(hv[...,0]<=fx['hue'][1])&(hv[...,1]>fx['hue'][2]*255)&op&(wm==0)).astype(np.uint8)
        lit=op&(g>0.58)&(wm==0)&(np.arange(H)[:,None]<y0+0.62*h)&(glass==0) if i==70 else np.zeros((H,W),bool)
        for _ in range(30): keep=np.where(lit&(cv2.dilate(keep,np.ones((3,3),np.uint8))>0),1,keep).astype(np.uint8)
        gi=(glass>0)&(hv[...,1]<fx['hue'][2]*1.6*255); keep[gi]=0
        keep=cv2.morphologyEx(cv2.morphologyEx(keep,cv2.MORPH_CLOSE,np.ones((5,5),np.uint8)),cv2.MORPH_OPEN,np.ones((3,3),np.uint8)); keep[wm>0]=0
    if fx.get('poly'):
        F2=lambda ps,m,v: [cv2.fillPoly(m,[np.array(p,np.int32)],v) for p in ps]
        keep=np.zeros((H,W),np.uint8); F2(fx['body'],keep,1); glass=np.zeros((H,W),np.uint8); F2([p for p in fx['cut'] if cv2.contourArea(np.array(p,np.int32))>450 and np.mean([q[1] for q in p])<0.35*H],glass,1); hull=glass.copy()
        F2(fx['cut'],keep,0); F2(fx['add2'],keep,1); keep[(wm>0)|(plate>0)|(a<0.5)]=0
    em=np.zeros((H,W),np.uint8)
    for ex,ey,rx,ry in (fx['emblem'] if 'emblem' in fx else emblem(i,keep,Wt,g,a)): cv2.ellipse(em,(ex,ey),(rx,ry),0,0,360,1,-1)
    for p in fx.get('add',[]): cv2.fillPoly(keep,[np.array(p,np.int32)],1)
    for p in ([] if fx.get('poly') else fx.get('cut',[])): cv2.fillPoly(keep,[np.array(p,np.int32)],0)
    keep[(em>0)|(a<0.05)]=0
    np.savez_compressed(f'parts/{i}.npz',wheel=wm,glass=glass|((hull>0)&(keep==0)&(g<.9*Wt)).astype(np.uint8),plate=plate,emb=em)
    return keep
if __name__=='__main__':
    t=time.time()
    for i in map(int,sys.argv[1:]): cv2.imwrite(f'mask/{i:03d}.png',seg(i)*255)
    print({k:v for k,v in GROW.items() if v[0]>.3*v[1]}); print(len(sys.argv)-1,round(time.time()-t,1))
