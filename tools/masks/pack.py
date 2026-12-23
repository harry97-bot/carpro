import cv2,numpy as np,json,os,sys
from PIL import Image
from seg import load
from seg2 import body_white
os.makedirs('www/cars',exist_ok=True)
def sm(x,a,b): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def pack(i,m):
    c,a=load(i); H,W=a.shape; cw=(c*a[...,None]+0.62*(1-a[...,None])).astype(np.float32)
    g=cv2.cvtColor(cw,cv2.COLOR_BGR2GRAY); Y=np.where(g<=.04045,g/12.92,((g+.055)/1.055)**2.4)
    body=(cv2.erode((m>127).astype(np.uint8),np.ones((3,3),np.uint8))>0)&(a>0.9)
    v=Y[body]; lo,md,hi=np.percentile(v,[2,50,98.5])
    s=np.clip(Y/hi,0,1.0)
    mdn=md/hi
    if mdn<0.45: s=s**(np.log(0.60)/np.log(max(mdn,0.02)))       # dark or coloured paint: bring its shading to the range of a white car
    elif mdn>0.80: s=s**(np.log(0.74)/np.log(mdn))
    # light direction: large-scale brightness, ranked so every car uses the whole range of film angles
    w=body.astype(np.float32); b=lambda x,k:cv2.GaussianBlur(x,(0,0),k)
    big=0.55*b(s.astype(np.float32)*w,2.2)/(b(w,2.2)+1e-4)+0.45*b(s.astype(np.float32)*w,7)/(b(w,7)+1e-4)
    ref=np.sort(big[body]); rank=np.searchsorted(ref,big)/len(ref)
    lin=(big-ref[int(.02*len(ref))])/(ref[int(.98*len(ref))]-ref[int(.02*len(ref))]+1e-4)
    t=np.clip(0.6*rank+0.4*np.clip(lin,0,1),0,1).astype(np.float32); t=b(t,1.2)
    # carry the values a little past the mask edge so filtering does not pick up the outside
    def spread(x):
        w2=body.astype(np.float32); y=b(x*w2,2)/(b(w2,2)+1e-5); return np.where(body,x,np.where(b(w2,2)>0.01,y,0.5))
    ms=cv2.GaussianBlur((m>127).astype(np.float32),(0,0),0.7); s=np.where(m>127,s,spread(s.astype(np.float32)))
    P=np.zeros((4*H,W,4),np.uint8); P[...,3]=255
    P[:H,:,:3]=(c[...,::-1]*255).round(); P[:H,:,3]=(a*255).round()
    for k,x in enumerate((ms,np.where(m>127,t,spread(t)),s)): P[(k+1)*H:(k+2)*H,:,:3]=(np.clip(x,0,1)*255).round()[...,None]
    Image.fromarray(P,'RGBA').save(f'www/cars/{i:03d}.webp',quality=86,method=6,exact=False)
    return W,H
