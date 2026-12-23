import torch,torch.nn as nn,torch.nn.functional as F,timm
CL=['bg','body','glass','wheel','light','plate','emblem','trim']
class Net(nn.Module):
    """MobileNetV3-L encoder, small top-down decoder at 1/4 scale, plus an embedding head that names the car."""
    def __init__(s,nid,w=48,pre=None):
        super().__init__()
        s.enc=timm.create_model('mobilenetv3_large_100',features_only=True,pretrained=False)
        if pre:
            sd=torch.load(pre,map_location='cpu'); m=s.enc.load_state_dict(sd,strict=False); assert len(m.missing_keys)==0,m.missing_keys[:5]
        ch=s.enc.feature_info.channels(); s.lat=nn.ModuleList(nn.Conv2d(c,w,1) for c in ch[1:])
        dw=lambda c:nn.Sequential(nn.Conv2d(c,c,3,1,1,groups=c,bias=False),nn.BatchNorm2d(c),nn.Hardswish(),nn.Conv2d(c,c,1,bias=False),nn.BatchNorm2d(c),nn.Hardswish())
        s.sm=nn.ModuleList(dw(w) for _ in ch[1:]); s.ctx=nn.Sequential(nn.AdaptiveAvgPool2d(1),nn.Conv2d(ch[-1],w,1),nn.Hardswish())
        s.out=nn.Conv2d(w,len(CL),1); s.emb=nn.Linear(ch[-1],128); s.cls=nn.Linear(128,nid,bias=False)
    def forward(s,x):
        f=s.enc(x)[1:]; y=s.lat[-1](f[-1])+s.ctx(f[-1]); y=s.sm[-1](y)
        for k in range(len(f)-2,-1,-1): y=s.sm[k](F.interpolate(y,scale_factor=2.0,mode='bilinear',align_corners=False)+s.lat[k](f[k]))
        return s.out(y),F.normalize(s.emb(f[-1].mean((2,3))),dim=1)
