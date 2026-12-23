import torch,json,numpy as np,cv2,sys
from model import *; import data as D
D.S=256; ids=json.load(open('ids.json')); net=Net(len(ids)); net.load_state_dict(torch.load('net.pt')); net.eval(); torch.set_num_threads(1)
class W(nn.Module):
    def __init__(s,n): super().__init__(); s.n=n
    def forward(s,x): return s.n(x)
OUT='/home/claude/viz/www/model/carparts.onnx'
torch.onnx.export(W(net),(torch.zeros(1,3,256,256),),OUT,input_names=['image'],output_names=['parts','identity'],opset_version=17,dynamo=False)
# gallery: what the network says about each car over many renderings of it, rather than the raw class weights
ds=D.DS(1,ids); r=np.random.default_rng(5); E=np.zeros((len(ids),128))
norm=lambda im:torch.from_numpy(((im[...,::-1].astype(np.float32)/255-D.MEAN)/D.STD).transpose(2,0,1).copy())[None]
with torch.no_grad():
    allc=ds.cars
    for k in range(len(ids)):
        ds.cars=[allc[k]]; X=[]
        for q in range(8):
            im,_,_=ds.car(r); im=(D.photometric(im,r)*255).astype(np.uint8); X.append(norm(im[:,::-1] if q%2 else im))
        E[k]=net(torch.cat(X))[1].numpy().mean(0)
    ds.cars=allc
E/=np.linalg.norm(E,axis=1,keepdims=True); C=torch.nn.functional.normalize(net.cls.weight,dim=1).detach().numpy(); G=E+C; G/=np.linalg.norm(G,axis=1,keepdims=True); np.save('gallery.npy',G)
open('/home/claude/viz/www/ids.js','w').write('// One identity vector per vehicle picture, for naming the car in the camera.\nwindow.WRAP_IDS = '+json.dumps({'scale':22,'p':.6,'sim':.7,'img':[f'{i:03d}' for i in ids],'v':[[int(round(x*400)) for x in g] for g in G]},separators=(',',':'))+';\n')
print('exported')
