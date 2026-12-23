import cv2,numpy as np,onnxruntime as ort,sys,os,time,json
from seg import load,wheels
from seg2 import MAN,body_white
os.makedirs('parts',exist_ok=True)
o=ort.SessionOptions(); o.intra_op_num_threads=1; dec=ort.InferenceSession('dec.onnx',o)
MAN=dict(MAN); MAN[28]=MAN[29]=[(270,222,26,31),(462,188,19,29)]
FIX=json.load(open('fix.json')) if os.path.exists('fix.json') else {}
def predictor(i,H,W):
    e=np.load(f'emb/{i}.npy').astype(np.float32); f=1024/max(H,W)
    def pred(pts,lab,box=None):
        P=[[x*f,y*f] for x,y in pts]; L=list(lab)
        if box: P+=[[box[0]*f,box[1]*f],[box[2]*f,box[3]*f]]; L+=[2,3]
        else: P+=[[0,0]]; L+=[-1]
        m,s,_=dec.run(None,{'image_embeddings':e,'point_coords':np.array([P],np.float32),'point_labels':np.array([L],np.float32),'mask_input':np.zeros((1,1,256,256),np.float32),'has_mask_input':np.zeros(1,np.float32),'orig_im_size':np.array([H,W],np.float32)})
        return m.reshape(-1,H,W)[0]>0,float(s.max())
    return pred
def rectness(m):
    p=cv2.findNonZero(m.astype(np.uint8)); (_,(w,h),_)=cv2.minAreaRect(p); return m.sum()/((w+1)*(h+1)),max(w,h),min(w,h)
def seg(i):
    c,a=load(i); c=(c*a[...,None]+0.62*(1-a[...,None])).astype(np.float32); fx=FIX.get(str(i),{})
    g=cv2.cvtColor(c,cv2.COLOR_BGR2GRAY); op=a>0.9; H,W=g.shape; A=op.sum()
    sat=cv2.cvtColor(c,cv2.COLOR_BGR2HSV)[...,1]; ys=np.where(op.any(1))[0]; y0,y1=ys[0],ys[-1]; h=y1-y0
    wh=[(1,)+tuple(w) for w in fx.get('wheels',MAN.get(i,[]))] or wheels(g,op.astype(np.float32)); Wt=body_white(g,op.astype(np.float32))
    wm=np.zeros((H,W),np.uint8)
    for w in wh: cv2.ellipse(wm,(int(w[1]),int(w[2])),(int(w[3]*0.98),int(w[4]*0.98)),0,0,360,1,-1)
    pred=predictor(i,H,W); glass=np.zeros((H,W),np.uint8); dark=glass.copy(); plate=glass.copy(); emb=glass.copy()
    right=i in (71,72)
    ylim=y0+fx.get('belt',0.58)*h
    for y in range(int(y0+0.08*h),int(y0+0.50*h),max(9,int(h*0.055))):
        for x in range(10,W-8,18):
            if not op[y,x] or glass[y,x] or g[y,x]>0.86*Wt: continue
            m,s=pred([(x,y)],[1]); m&=op; ar=m.sum()
            if s<0.80 or ar<0.0015*A or ar>0.24*A: continue
            if g[m].mean()>0.80*Wt or (g[m]>0.88*Wt).mean()>0.30: continue
            yy=np.where(m.any(1))[0]
            if yy[-1]>ylim+0.06*h or np.where(m)[0].mean()>ylim-0.05*h: continue
            glass|=m.astype(np.uint8)
    glass=cv2.morphologyEx(glass,cv2.MORPH_CLOSE,np.ones((5,5),np.uint8))
    n,l,st,_=cv2.connectedComponentsWithStats(glass)
    hull=np.zeros_like(glass)
    for k in range(1,n):
        if st[k,4]<30: continue
        t=np.zeros_like(glass); cv2.fillConvexPoly(t,cv2.convexHull(cv2.findNonZero((l==k).astype(np.uint8))),1); hull|=t
    glass=((hull>0)&((g<0.84*Wt)|(cv2.erode(glass,np.ones((5,5),np.uint8))>0))).astype(np.uint8)
    # lamps, grilles, vents: probe dark spots below the glass, block whole part including bright bits inside it
    fr=(lambda x:x>0.45*W) if right else (lambda x:x<0.62*W)
    for y in range(int(y0+0.28*h),int(y0+0.92*h),9):
        for x in range(4,W-3,11):
            if not op[y,x] or dark[y,x] or glass[y,x] or wm[y,x] or g[y,x]>0.55*Wt: continue
            m,s=pred([(x,y)],[1]); m&=op; ar=m.sum()
            if s<0.80 or ar<0.0004*A or ar>0.12*A: continue
            if g[m].mean()>0.66*Wt or (g[m]>0.9*Wt).mean()>0.40: continue
            mm=cv2.morphologyEx(m.astype(np.uint8),cv2.MORPH_CLOSE,np.ones((5,5),np.uint8)); dark|=mm
    for y in range(int(y0+0.45*h),int(y0+0.93*h),7):
        for x in range(6,W-4,12):
            if not fr(x) or not op[y,x] or plate[y,x] or wm[y,x] or g[y,x]<0.55*Wt: continue
            m,s=pred([(x,y)],[1]); ar=m.sum()
            if s<0.80 or not 0.002*A<ar<0.030*A: continue
            r,rw,rh=rectness(m)
            if r>0.80 and 1.8<rw/rh<6.5 and rh>6 and 26<rw<100: plate|=cv2.dilate(m.astype(np.uint8),np.ones((3,3),np.uint8))
    for ex,ey,rx,ry in fx.get('emblem',[]): cv2.ellipse(emb,(ex,ey),(rx,ry),0,0,360,1,-1)
    block=(wm|glass|dark|plate|emb)>0
    weak=(g>0.46*Wt)&op&(sat<0.24)&~block; strong=g>0.76*Wt
    n,lab,st,ce=cv2.connectedComponentsWithStats(weak.astype(np.uint8),connectivity=4)
    rim=cv2.dilate((a<0.5).astype(np.uint8),np.ones((13,13),np.uint8))>0; keep=np.zeros((H,W),np.uint8)
    for k in range(1,n):
        ar=st[k,4]
        if ar<20: continue
        m=lab==k; low=ce[k][1]>y0+0.45*h; big=ar>0.010*A
        if strong[m].mean()<(0.05 if big and low else 0.25): continue
        if low and ar<0.004*A and not ((rim&m).mean()>0.10 and ar>0.0008*A and ce[k][1]<y0+0.93*h): continue
        keep[m]=1
    keep=cv2.morphologyEx(keep,cv2.MORPH_CLOSE,np.ones((5,5),np.uint8)); keep[block]=0
    edge=(a>0.05)&(a<=0.9)&(g>0.4); keep=np.where(edge&(cv2.dilate(keep,np.ones((5,5),np.uint8))>0),1,keep).astype(np.uint8)
    if 'emblem' not in fx:
        from emblem import emblem
        for ex,ey,rx,ry in emblem(i,keep,Wt,g,a): cv2.ellipse(emb,(ex,ey),(rx,ry),0,0,360,1,-1)
        keep[emb>0]=0
    for p in fx.get('add',[]): cv2.fillPoly(keep,[np.array(p,np.int32)],1)
    for p in fx.get('cut',[]): cv2.fillPoly(keep,[np.array(p,np.int32)],0)
    keep[a<0.05]=0
    # do not let ground reflections under the car count as body
    np.savez_compressed(f'parts/{i}.npz',wheel=wm,glass=glass,dark=dark,plate=plate,emb=emb)
    return keep
if __name__=='__main__':
    t=time.time()
    for i in map(int,sys.argv[1:]): cv2.imwrite(f'mask/{i:03d}.png',seg(i)*255)
    print(len(sys.argv)-1,round(time.time()-t,1))
