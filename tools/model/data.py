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
class DS(torch.utils.data.Dataset):
    def __init__(s,n,ids,train=True):
        s.n=n; s.train=train; d=np.load('cp_train.npz'); s.I=d['i']; s.L=d['l']; s.ids=ids; s.cars=[]
        for i in ids:
            im=cv2.imread(f'{V}raw/{i:03d}.png',cv2.IMREAD_UNCHANGED); m=cv2.imread(f'{V}mask/{i:03d}.png',0); p=np.load(f'{V}parts/{i}.npz')
            t=np.full(m.shape,B(2,4,7),np.uint8)            # opaque but not body: lamp, trim or something seen through glass
            t[m>127]=B(1); t[p['glass']>0]=B(2); t[p['wheel']>0]=B(3); t[p['plate']>0]=B(5); t[p['emb']>0]=B(6); t[im[...,3]<230]=B(0)
            s.cars.append((im,m,t))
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
        k=int(r.integers(len(s.cars))); im,m,t=s.cars[k]; H,W=m.shape; c=im[...,:3].astype(np.float32)/255; a=im[...,3].astype(np.float32)/255
        if r.random()<.78:                                  # repaint the body so colour says nothing about what is body
            col=np.array(r.choice([[0,0,0],[1,1,1]])*.0+r.uniform(0.02,1,3)**r.uniform(.8,2.2),np.float32); mm=cv2.GaussianBlur((m>127).astype(np.float32),(0,0),.6)[...,None]
            g=c.mean(2,keepdims=True); q=col*g**r.uniform(.8,2.0)+max(0,r.normal(0,.12))*g**6; c=c*(1-mm)+np.clip(q,0,1)*mm
        sc=S/W*r.uniform(.55,1.25); src=np.float32([[0,0],[W,0],[W,H],[0,H]]); w,h=W*sc,H*sc*r.uniform(.88,1.15); x=r.uniform(-.12*w,S-w*.88) if w<S*1.3 else 0; y=r.uniform(-.08*h,max(1,S-h*.9))
        d=np.float32([[x,y],[x+w,y],[x+w,y+h],[x,y+h]])+r.normal(0,.035*w,(4,2)).astype(np.float32); M=cv2.getPerspectiveTransform(src,d)
        cc=cv2.warpPerspective(c,M,(S,S),flags=cv2.INTER_AREA if sc<.7 else cv2.INTER_LINEAR); aa=cv2.warpPerspective(a,M,(S,S)); tt=cv2.warpPerspective(t,M,(S,S),flags=cv2.INTER_NEAREST,borderValue=1)
        b=s.bg(r).astype(np.float32)/255; o=(cc*aa[...,None]+b*(1-aa[...,None]))*255; lab=tt.copy()
        return o.astype(np.uint8),lab,k
    def cp(s,r):
        k=r.integers(len(s.I)); im,l=s.I[k],s.L[k]; h=im.shape[0]
        M=cv2.getRotationMatrix2D((h/2,h/2),r.uniform(-12,12),S/h*r.uniform(.75,1.5)); M[:,2]+=S/2-h/2+r.uniform(-30,30,2)
        return cv2.warpAffine(im,M,(S,S)),cv2.warpAffine(l,M,(S,S),flags=cv2.INTER_NEAREST,borderValue=255),-1
    def __getitem__(s,n):
        r=np.random.default_rng(None if s.train else n); im,l,k=s.cp(r) if r.random()<.42 and s.train else s.car(r)
        if r.random()<.5: im,l=im[:,::-1],l[:,::-1]
        im=photometric(im,r); x=((im[...,::-1]-MEAN)/STD).transpose(2,0,1)
        l=l[2::4,2::4]
        return torch.from_numpy(x.astype(np.float32).copy()),torch.from_numpy(l.astype(np.int64).copy()),k
