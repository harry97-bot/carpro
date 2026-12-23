import torch,json,numpy as np,cv2,glob
from model import *; import data as D, onnxruntime as ort
D.S=256; ids=json.load(open('ids.json')); G=np.load('gallery.npy'); so=ort.SessionOptions(); so.intra_op_num_threads=1; s=ort.InferenceSession('/home/claude/viz/www/model/carparts.onnx',so)
norm=lambda im:((im[...,::-1].astype(np.float32)/255-D.MEAN)/D.STD).transpose(2,0,1)[None].copy()
v=np.load('cp_val.npz'); I,U=np.zeros(8),np.zeros(8); sims=[]; body=[]
for im,l in list(zip(v['i'],v['l']))[::2]:
    x=cv2.resize(im,(256,256),interpolation=cv2.INTER_AREA); o,e=s.run(None,{'image':norm(x)}); p=o[0].argmax(0); L=cv2.resize(l,(64,64),interpolation=cv2.INTER_NEAREST); k=L<255
    for c,b in ((2,4),(3,8),(4,16)):
        g=(L==b)&k; q=(p==c)&k&((L&b)==0)|((p==c)&g); I[c]+=((p==c)&g).sum(); U[c]+=(g|q).sum()
    hood=(L==(2|64))|(L==(2|128)); body.append(((p==1)&hood).sum()/max(1,hood.sum()) if hood.sum()>30 else np.nan)
    z=np.sort(G@e[0])[::-1]; sims.append((z[0],np.exp(22*z[0])/np.exp(22*(G@e[0])).sum()))
print('real photos: IoU glass %.2f wheel %.2f light %.2f | hood+trunk found as body %.2f'%(I[2]/U[2],I[3]/U[3],I[4]/U[4],np.nanmean(body)))
sims=np.array(sims); print('unknown cars: top sim pct50/90/97',np.percentile(sims[:,0],[50,90,97]).round(2),'p>.55:',(sims[:,1]>.55).mean().round(2))
ds=D.DS(400,ids,train=False); ok=[];S=[];ib=[0,0]
for n in range(400):
    r=np.random.default_rng(10**6+n); im,l,k=ds.car(r); im=(D.photometric(im,r)*255).astype(np.uint8); o,e=s.run(None,{'image':norm(im)}); q=G@e[0]; j=int(q.argmax()); ok.append(j==k); S.append((q.max(),np.exp(22*q.max())/np.exp(22*q).sum()))
    p=o[0].argmax(0); L=l[2::4,2::4]; ib[0]+=((p==1)&(L==2)).sum(); ib[1]+=((p==1)|(L==2)).sum()
S=np.array(S); ok=np.array(ok); print('workbook cars, new scenes: named right %.3f | sim pct3/10/50'%ok.mean(),np.percentile(S[ok,0],[3,10,50]).round(2),'body IoU %.3f'%(ib[0]/ib[1]))
for t in(): print(t,'accept right %.2f wrong %.3f unknown %.3f'%(((S[:,0]>t)&(S[:,1]>.55)&ok).mean(),((S[:,0]>t)&(S[:,1]>.55)&~ok).mean(),((sims[:,0]>t)&(sims[:,1]>.55)).mean()))

# plates pasted on real photos the network never saw, and spill onto what is known to be background
P=v['p']; R=np.random.default_rng(9); hit=n=0; sp=[]; tb=[]; bp=[]
d2=D.DS.__new__(D.DS); d2.I=v['i']; d2.L=v['l']; d2.P=P; d2.train=False
for q in range(300):
    im,l,_=d2.cp(R); o,_=s.run(None,{'image':norm(im)}); p=o[0].argmax(0); L=l[2::4,2::4]; g=L==D.B(5)
    if g.sum()>=6: n+=1; hit+=((p!=1)&g).sum()/g.sum()>.6; tb.append(((p==5)&g).sum()/g.sum())
    f=(L==D.B(1,6,7)); bp+=[((p==5)&f).sum()/f.sum()] if f.sum()>20 else []
    bg=L==1; sp.append(((p==1)&bg).sum()/max(1,((p==1)&(L!=255)).sum()))
print('bumper away from the plate called plate %.3f'%np.mean(bp)); print('plates kept clear of film %d/%d, named plate %.2f | body cells that are background %.3f'%(hit,n,np.mean(tb),np.mean(sp)))
for a in(.5,.6,.7,.8):
    for t in(.6,.65,.7,.75): print(a,t,'right %.2f wrong %.3f unknown %.3f'%(((S[:,0]>t)&(S[:,1]>a)&ok).mean(),((S[:,0]>t)&(S[:,1]>a)&~ok).mean(),((sims[:,0]>t)&(sims[:,1]>a)).mean()))
