import json,cv2,openpyxl,warnings,concurrent.futures as cf,time
warnings.simplefilter('ignore')
from pack import pack
al=json.load(open('alias.json')); ids=[i for i in range(1,163) if str(i) not in al]
def one(i): return i,pack(i,cv2.imread(f'mask/{i:03d}.png',0))
if __name__=='__main__':
    t=time.time(); size=dict(one(i) for i in ids)
    ws=openpyxl.load_workbook('/mnt/user-data/uploads/1567b806-____________.xlsx').active; out=[]
    for r in ws.iter_rows(min_row=2,values_only=True):
        n=int(r[0]); k=al.get(str(n),n); w,h=size[k]
        out.append({'n':n,'b':r[1],'m':r[2],'y':str(r[3] or ''),'c':r[4],'f':r[5] or '','t':r[6] or 0,'img':f'{k:03d}','w':w,'h':h})
    open('www/cars.js','w').write('// Vehicle list from 나우카_차량모델_리스트.xlsx, one record per line.\nwindow.WRAP_CARS = [\n'+',\n'.join(json.dumps(o,ensure_ascii=False,separators=(',',':')) for o in out)+'\n];\n')
    print(len(out),len(size),time.time()-t)
