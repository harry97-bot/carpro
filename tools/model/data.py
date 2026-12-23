import cv2,numpy as np,torch,json,os
S=256; MEAN=np.array([.485,.456,.406],np.float32); STD=np.array([.229,.224,.225],np.float32); V='/home/claude/viz/'
B=lambda *k:sum(1<<x for x in k)
cv2.setNumThreads(0)
def photometric(im,r):
    im=im.astype(np.float32)/255
    if r.random()<.8: im=im**r.uniform(.65,1.5)
    im=im*r.uniform(.7,1.25)+r.uniform(-.06,.06)
    if r.random()<.6: im=im*r.uniform(.85,1.15,3).astype(np.float32)
    if r.random()<.35: im=cv2.GaussianBlur(im,(0,0),r.uniform(.4,1.6))
    if r.random()<.4: im=im+r.normal(0,r.uniform(.005,.035),im.shape).astype(np.float32)
    return np.clip(im,0,1)
def plate(r):
    # a made-up Korean plate (white, EV blue, taxi yellow, light green) or a bare foreign one; characters are only plate-like
    w,h=(208,44) if r.random()<.7 else (150,76); c=[(238,238,236),(232,205,150),(40,190,245),(150,205,165),(60,60,60),(225,225,225)][int(r.choice(6,p=[.5,.17,.1,.05,.06,.12]))]
    p=np.full((h,w,3),c,np.uint8); k=(30,30,30) if sum(c)>300 else (230,230,230)
    if r.random()<.9:
        if h<60: cv2.putText(p,''.join(r.choice(list('0123456789'),3)),(20,35),0,1.05,k,3,16); cv2.rectangle(p,(88,12),(106,34),k,2); cv2.line(p,(97,12),(97,34),k,2); cv2.putText(p,''.join(r.choice(list('0123456789'),4)),(116,35),0,1.0,k,3,16)
        else: cv2.putText(p,''.join(r.choice(list('0123456789'),2)),(50,26),0,.7,k,2,16); cv2.putText(p,''.join(r.choice(list('0123456789'),4)),(24,66),0,1.25,k,4,16)
    if r.random()<.6: cv2.rectangle(p,(1,1),(w-2,h-2),tuple(int(x*.55) for x in c),2)
    if r.random()<.25: p=cv2.GaussianBlur(p,(0,0),r.uniform(3,9))
    return p
def paste(im,l,quad,r):
    p=plate(r); h,w=p.shape[:2]; M=cv2.getPerspectiveTransform(np.float32([[0,0],[w,0],[w,h],[0,h]]),np.float32(quad)); H,W=l.shape
    m=cv2.warpPerspective(np.full((h,w),255,np.uint8),M,(W,H),flags=cv2.INTER_AREA); q=cv2.warpPerspective(p,M,(W,H),flags=cv2.INTER_AREA).astype(np.float32)*r.uniform(.5,1.05)
    a=(m/255.)[...,None]; im=(im*(1-a)+np.clip(q,0,255)*a).astype(np.uint8); l=l.copy(); l[m>127]=B(5); return im,l
class DS(torch.utils.data.Dataset):
    def __init__(s,n,ids,train=True):
        s.n=n; s.train=train; d=np.load('cp_train.npz'); s.I=d['i']; s.L=d['l']; s.P=d['p']; from hand import H; s.H=H; s.hk=[k for k,q in H.items() if not q[2]]; s.bad={k for k,q in H.items() if q[2]}; s.ids=ids; s.cars=[]
        for i in ids:
            im=cv2.imread(f'{V}raw/{i:03d}.png',cv2.IMREAD_UNCHANGED); m=cv2.imread(f'{V}mask/{i:03d}.png',0); p=np.load(f'{V}parts/{i}.npz')
            t=np.full(m.shape,B(2,4,7),np.uint8)            # opaque but not body: lamp, trim or something seen through glass
            t[m>127]=B(1); t[p['glass']>0]=B(2); t[p['wheel']>0]=B(3); t[p['plate']>0]=B(5); t[p['emb']>0]=B(6); t[im[...,3]<230]=B(0)
            q=None
            if (p['plate']>0).sum()>60: q=cv2.boxPoints(cv2.minAreaRect(cv2.findNonZero((p['plate']>0).astype(np.uint8)))); q=q[np.argsort(q[:,0])]; a_=q[:2][np.argsort(q[:2,1])]; b_=q[2:][np.argsort(q[2:,1])]; q=np.float32([a_[0],b_[0],b_[1],a_[1]])
            s.cars.append((im,m,t,q))
    def __len__(s): return s.n
    def bg(s,r):
        im=s.I[r.integers(len(s.I))]
        k=r.random()
        if k<.45: im=cv2.GaussianBlur(im,(0,0),r.uniform(4,14))
        elif k<.7:
            a,b=r.uniform(30,235,3),r.uniform(30,235,3); t=np.linspace(0,1,S)[:,None,None]; im=(a*(1-t)+b*t)*np.ones((S,S,1)); im=im+cv2.resize(r.normal(0,14,(12,12,3)).astype(np.float32),(S,S))
        else:                                              # clutter from the edge of a photo, enlarged
            q=im[:70,:] if r.random()<.5 else im[-70:,:]; im=q
        return cv2.resize(np.clip(im,0,255).astype(np.uint8),(S,S))
    def car(s,r):
        k=int(r.integers(len(s.cars))); im,m,t,pq=s.cars[k]; H,W=m.shape
        if pq is not None and r.random()<.65:
            z,t=paste(im[...,:3],t,pq+r.normal(0,.6,(4,2)),r); im=np.dstack([z,im[...,3]])
        c=im[...,:3].astype(np.float32)/255; a=im[...,3].astype(np.float32)/255
        if r.random()<.78:                                  # repaint the body so colour says nothing about what is body
            col=np.array(r.choice([[0,0,0],[1,1,1]])*.0+r.uniform(0.02,1,3)**r.uniform(.8,2.2),np.float32); mm=cv2.GaussianBlur((m>127).astype(np.float32),(0,0),.6)[...,None]
            g=c.mean(2,keepdims=True); q=col*g**r.uniform(.8,2.0)+max(0,r.normal(0,.12))*g**6; c=c*(1-mm)+np.clip(q,0,1)*mm
        sc=S/W*r.uniform(.55,1.25); src=np.float32([[0,0],[W,0],[W,H],[0,H]]); w,h=W*sc,H*sc*r.uniform(.88,1.15); x=r.uniform(-.12*w,S-w*.88) if w<S*1.3 else 0; y=r.uniform(-.08*h,max(1,S-h*.9))
        d=np.float32([[x,y],[x+w,y],[x+w,y+h],[x,y+h]])+r.normal(0,.035*w,(4,2)).astype(np.float32); M=cv2.getPerspectiveTransform(src,d)
        cc=cv2.warpPerspective(c,M,(S,S),flags=cv2.INTER_AREA if sc<.7 else cv2.INTER_LINEAR); aa=cv2.warpPerspective(a,M,(S,S)); tt=cv2.warpPerspective(t,M,(S,S),flags=cv2.INTER_NEAREST,borderValue=1)
        b=s.bg(r).astype(np.float32)/255; o=(cc*aa[...,None]+b*(1-aa[...,None]))*255; lab=tt.copy()
        return o.astype(np.uint8),lab,k
    def hand(s,k,r=None):
        # photos whose badge and plate were marked by eye: everything else on them is neither
        im,l=s.I[k],s.L[k].copy(); e,p,_=s.H[k]
        if e:
            l=np.where(l!=64,l&~np.uint8(64),l).astype(np.uint8); cv2.ellipse(l,(int(round(e[0]*16)),int(round(e[1]*16))),(int(e[2]*8*1.08),int(e[3]*8*1.08)),0,0,360,64,-1,8,4)
        if p:
            l=np.where(l!=32,l&~np.uint8(32),l).astype(np.uint8); x,y,w,h=p; q=np.array([[x-w/2,y-h/2],[x+w/2,y-h/2],[x+w/2,y+h/2],[x-w/2,y+h/2]])
            if r is not None and r.random()<.6: im,l=paste(im,l,q+r.normal(0,.8,(4,2)),r)
            else: cv2.fillConvexPoly(l,q.astype(np.int32),32)
        l[l==0]=B(7); return im,l
    def cp(s,r):
        k=r.integers(len(s.I)); hd=s.train and hasattr(s,'hk') and r.random()<.42
        if hd: k=s.hk[r.integers(len(s.hk))]
        elif hasattr(s,'bad') and k in s.bad: k=s.hk[0]
        im,l=s.I[k],s.L[k]; h=im.shape[0]; p=s.P[k]
        if hd: im,l=s.hand(k,r)
        elif p[2]>0 and r.random()<.75:
            c=cv2.boxPoints(((p[0],p[1]),(p[2],p[3]),p[4])); e=[c[1]-c[0],c[2]-c[1]]; e.sort(key=lambda v:-abs(v[0])); u,v=e; u=u*np.sign(u[0]); v=v*np.sign(v[1] or 1)
            f=r.uniform(.24,.36); wd=np.linalg.norm(u)*f; t_=v/(np.linalg.norm(v)+1e-6); hh=wd*r.uniform(.22,.52); o=np.array(p[:2])+u*r.normal(0,.04)+v*r.uniform(.05,.27); a_=u*f/2; b_=t_*hh/2
            im,l=paste(im,l,[o-a_-b_,o+a_-b_,o+a_+b_,o-a_+b_],r)
            l[l==B(1,5,6,7)]=B(1,6,7)                      # with its plate known, the rest of the bumper is not plate
        M=cv2.getRotationMatrix2D((h/2,h/2),r.uniform(-12,12),S/h*r.uniform(.75,1.5)); M[:,2]+=S/2-h/2+r.uniform(-30,30,2)
        return cv2.warpAffine(im,M,(S,S)),cv2.warpAffine(l,M,(S,S),flags=cv2.INTER_NEAREST,borderValue=255),-1
    def __getitem__(s,n):
        r=np.random.default_rng(None if s.train else n); im,l,k=s.cp(r) if r.random()<.5 and s.train else s.car(r)
        if r.random()<.5: im,l=im[:,::-1],l[:,::-1]
        im=photometric(im,r); x=((im[...,::-1]-MEAN)/STD).transpose(2,0,1)
        l=l[2::4,2::4]
        return torch.from_numpy(x.astype(np.float32).copy()),torch.from_numpy(l.astype(np.int64).copy()),k
