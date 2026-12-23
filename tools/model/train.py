import torch,time,json,sys,torch.nn.functional as F,numpy as np
from model import *; from data import *
torch.set_num_threads(2); BUD=float(sys.argv[1])*60
al=json.load(open(V+'alias.json')); ids=[i for i in range(1,163) if str(i) not in al]; json.dump(ids,open('ids.json','w'))
net=Net(len(ids),pre='mnv3l_safe.pt'); bits=torch.tensor([[(a>>k)&1 for k in range(8)] for a in range(256)],dtype=torch.float32)
W=torch.tensor([.6,1,1.2,1.3,1.6,2,3,.9])
net.load_state_dict(torch.load('warm.pt'))
net=net.to(memory_format=torch.channels_last)
P=[{'params':net.enc.parameters(),'lr':1.6e-4},{'params':[p for n,p in net.named_parameters() if not n.startswith('enc.')],'lr':1e-3}]
opt=torch.optim.AdamW(P,weight_decay=1e-2); base=[g['lr'] for g in opt.param_groups]; t0=time.time(); n=0; A=[]
net.train(); import data as D
def stream():
    for S,B,upto in((256,14,1.),):
        D.S=S; dl=torch.utils.data.DataLoader(DS(10**7,ids),batch_size=B,num_workers=1,prefetch_factor=5)
        for b in dl:
            yield b
            if (time.time()-t0)/BUD>upto: break
for x,l,k in stream():
    x=x.to(memory_format=torch.channels_last)
    f=(time.time()-t0)/BUD
    if f>=1: break
    m=min(1,(n+1)/80)*(0.5*(1+np.cos(np.pi*f))+.01)
    for g,b in zip(opt.param_groups,base): g['lr']=b*m
    o,e=net(x); p=F.log_softmax(o,1); ok=bits[l].permute(0,3,1,2)                    # classes each pixel may be
    ll=torch.logsumexp(p.masked_fill(ok==0,-30.),1); w=(ok*W[None,:,None,None]).sum(1)/ok.sum(1); w=w*(ok.sum(1)<8); seg=-(ll*w).sum()/(w.sum()+1)
    c=k>=0; idl=o.sum()*0
    if c.any(): idl=F.cross_entropy(F.linear(e[c],F.normalize(net.cls.weight,dim=1))*22,k[c],label_smoothing=.05)
    loss=seg+.35*idl; opt.zero_grad(); loss.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(),5); opt.step(); n+=1; A.append((seg.item(),idl.item()))
    if n%50==0: q=np.mean(A[-50:],0); print(n,round(time.time()-t0),'seg %.3f id %.3f'%tuple(q),flush=True)
    if n%400==0: torch.save(net.state_dict(),'net.pt')
torch.save(net.state_dict(),'net.pt'); print('done',n)
