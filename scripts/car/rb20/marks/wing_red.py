# the wing's own Red Bull lettering, traced in photo 20 (pixels)
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter,zoom,grey_closing,grey_opening
from contourpy import contour_generator
from shapely.geometry import Polygon,box
from shapely.ops import unary_union
def trace(x0,y0,x1,y1,k=4,amin=900):
    a=np.asarray(Image.open('../ref/big/20.jpg').convert('RGB').crop((x0,y0,x1,y1))).astype(float); r=a[...,0]-np.maximum(a[...,1],a[...,2]); sat=np.clip((r-45)/50,0,1)
    f=zoom(sat,k,order=1); f=gaussian_filter(f,2.0); n=9*k//4*2+1; d=np.hypot(*np.mgrid[-n//2+1:n//2+1,-n//2+1:n//2+1])<=n/2; f=grey_closing(f,footprint=d); f=grey_opening(f,footprint=d); f=gaussian_filter(f,2.5)
    g=contour_generator(z=f,fill_type='OuterOffset').filled(.5,9); P=[]
    for pts,off in zip(*g):
        R=[pts[off[i]:off[i+1]]/k+[x0+.5-.5/k,y0+.5-.5/k] for i in range(len(off)-1)]; p=Polygon(R[0],R[1:]).buffer(0)
        if p.area>amin: P.append(p.simplify(.25))
    return unary_union(P).buffer(.3)
RED_=trace(160,770,705,1190).intersection(box(160,770,705,1190)); BULL_=trace(1160,778,1695,1190)
cut=Polygon([(1688,1012),(1690,960),(1700,900),(1800,900),(1800,1100),(1688,1100)]); BULL_=BULL_.difference(cut); BULL_=unary_union([p for p in BULL_.geoms if not (p.bounds[1]>1060 and p.bounds[0]>1300)])
if __name__=='__main__':
    from PIL import ImageDraw
    i=Image.open('../ref/big/20.jpg').convert('RGB').crop((150,770,1710,1200)).resize((3120//2,430),1); d=ImageDraw.Draw(i)
    for g in (RED_,BULL_):
        for p in getattr(g,'geoms',[g]):
            for q in [p.exterior]+list(p.interiors): d.line([(x-150,y-770) for x,y in q.coords],fill=(0,255,255),width=1)
    i.save('m3.jpg',quality=92); print([ (round(p.area),[round(v) for v in p.bounds],len(p.interiors)) for g in (RED_,BULL_) for p in getattr(g,'geoms',[g])])
