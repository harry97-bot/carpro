import cv2,numpy as np,onnxruntime as ort,sys,os,time
from seg import load,wheels
MAN={28:[(270,221,24,29),(462,187,17,27)],29:[(270,221,24,29),(462,187,17,27)],110:[(218,176,36,46),(438,148,24,37)],118:[(224,168,31,44),(446,130,23,36)],58:[(79,129,37,38),(389,129,37,38)]}
o=ort.SessionOptions(); o.intra_op_num_threads=2
enc=dec=None
def sam(c):
    global enc,dec
    if enc is None: enc=ort.InferenceSession('enc.onnx',o); dec=ort.InferenceSession('dec.onnx',o)
    H,W=c.shape[:2]; f=1024/max(H,W); im=cv2.resize(c[...,::-1]*255,(round(W*f),round(H*f)),interpolation=cv2.INTER_CUBIC)
    im=(im-np.array([123.675,116.28,103.53]))/np.array([58.395,57.12,57.375]); x=np.zeros((1024,1024,3),np.float32); x[:im.shape[0],:im.shape[1]]=im
    e=enc.run(None,{'x':x.transpose(2,0,1)[None]})[0]
    def pred(pts,lab):
        p=np.concatenate([np.array(pts,np.float32)*f,[[0,0]]]).astype(np.float32)[None]; l=np.array(list(lab)+[-1],np.float32)[None]
        m,s,_=dec.run(None,{'image_embeddings':e,'point_coords':p,'point_labels':l,'mask_input':np.zeros((1,1,256,256),np.float32),'has_mask_input':np.zeros(1,np.float32),'orig_im_size':np.array([H,W],np.float32)})
        return m[0]>0,s[0]
    return pred
def body_white(g,op):
    v=g[(op>0)&(g>0.35)]; return np.percentile(v,70)
def seg(i):
    c,a=load(i); c=c*a[...,None]+0.62*(1-a[...,None]); c=c.astype(np.float32)
    g=cv2.cvtColor(c,cv2.COLOR_BGR2GRAY); op=(a>0.9).astype(np.float32); H,W=g.shape; A=op.sum()
    sat=cv2.cvtColor(c,cv2.COLOR_BGR2HSV)[...,1]; ys=np.where(op.any(1))[0]; y0,y1=ys[0],ys[-1]; h=y1-y0
    wh=[(1,)+w for w in MAN[i]] if i in MAN else wheels(g,op); Wt=body_white(g,op)
    wm=np.zeros((H,W),np.uint8)
    for w in wh: cv2.ellipse(wm,(w[1],w[2]),(int(w[3]*0.97),int(w[4]*0.97)),0,0,360,1,-1)
    # glass via SAM: probe the upper half on a grid, keep segments that are darker than the paint
    pred=sam(c); glass=np.zeros((H,W),np.uint8)
    for y in range(int(y0+0.10*h),int(y0+0.50*h),max(10,int(h*0.065))):
        for x in range(14,W-10,22):
            if op[y,x]==0 or glass[y,x] or g[y,x]>0.80*Wt: continue
            m,s=pred([(x,y)],[1]); m=m[int(np.argmax(s))] if m.ndim==3 else m; m=m&(op>0); ar=m.sum()
            if s.max()<0.86 or ar<0.002*A or ar>0.22*A: continue
            if g[m].mean()>0.66*Wt or (g[m]>0.80*Wt).mean()>0.22: continue
            yy=np.where(m.any(1))[0]
            if yy[-1]>y0+0.62*h: continue
            glass|=m.astype(np.uint8)
    glass=cv2.morphologyEx(glass,cv2.MORPH_CLOSE,np.ones((3,3),np.uint8))
    block=(wm>0)|(glass>0)
    weak=(g>0.48*Wt)&(op>0)&(sat<0.24)&~block; strong=g>0.76*Wt
    e=np.hypot(cv2.Sobel(g,cv2.CV_32F,1,0),cv2.Sobel(g,cv2.CV_32F,0,1))>0.85
    n,lab,st,ce=cv2.connectedComponentsWithStats((weak&~e).astype(np.uint8),connectivity=4)
    rim=cv2.dilate((a<0.5).astype(np.uint8),np.ones((13,13),np.uint8))>0
    keep=np.zeros((H,W),np.uint8)
    for k in range(1,n):
        x,y,w,hh,ar=st[k]
        if ar<20: continue
        m=lab==k; low=ce[k][1]>y0+0.45*h; big=ar>0.010*A
        if strong[m].mean()<(0.06 if big and low else 0.25): continue
        # number plate: a small, very rectangular light patch low on the front
        q=cv2.morphologyEx(np.pad(m.astype(np.uint8),6),cv2.MORPH_CLOSE,np.ones((7,7),np.uint8)); pts=cv2.findNonZero(q); (_,(rw,rh),_)=cv2.minAreaRect(pts); rw,rh=max(rw,rh),max(1,min(rw,rh))
        if low and 0.002*A<ar<0.03*A and q.sum()/(rw*rh)>0.80 and 1.7<rw/rh<6.5 and rh>7 and not (rim&m).any(): continue
        if low and ar<0.004*A and not ((rim&m).mean()>0.12 and ar>0.0009*A): continue
        keep[m]=1
    k0=keep.copy(); pl=~k0.astype(bool)&(lab>0)
    for _ in range(3): keep=np.where(weak&~pl&(cv2.dilate(keep,np.ones((3,3),np.uint8))>0),1,keep).astype(np.uint8)
    # antialiased silhouette pixels belong to the panel next to them
    edge=(a>0.05)&(a<=0.9)&(g>0.4)
    keep=np.where(edge&(cv2.dilate(keep,np.ones((5,5),np.uint8))>0),1,keep).astype(np.uint8)
    keep=cv2.morphologyEx(keep,cv2.MORPH_CLOSE,np.ones((3,3),np.uint8)); keep[block]=0
    return keep
if __name__=='__main__':
    t=time.time()
    for i in map(int,sys.argv[1:]): cv2.imwrite(f'mask/{i:03d}.png',seg(i)*255); print(i,round(time.time()-t,1),flush=True)
