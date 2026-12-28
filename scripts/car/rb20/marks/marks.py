# every sponsor mark and number as clean outlines: {name: [(paint, geometry)...]} in its own units, x right, y down
import numpy as np, glob, os
from shapely.geometry import Polygon, MultiPolygon, LineString, Point, box
from shapely.ops import unary_union
from shapely import affinity
from fontTools.ttLib import TTFont
import svg
W='C:/Windows/Fonts/'
def poly(*p): return Polygon(p)
def ell(cx,cy,rx,ry,n=96): a=np.linspace(0,2*np.pi,n+1)[:-1]; return Polygon(np.stack([cx+rx*np.cos(a),cy+ry*np.sin(a)],1))
def sup(cx,cy,rx,ry,e=2.4,n=120): a=np.linspace(0,2*np.pi,n+1)[:-1]; c,s=np.cos(a),np.sin(a); return Polygon(np.stack([cx+rx*np.sign(c)*abs(c)**(2/e),cy+ry*np.sign(s)*abs(s)**(2/e)],1))
def rr(x0,y0,x1,y1,r): return box(x0+r,y0+r,x1-r,y1-r).buffer(r,quad_segs=12) if r>0 else box(x0,y0,x1,y1)
def soft(g,r): return g.buffer(r,quad_segs=10).buffer(-2*r,quad_segs=10).buffer(r,quad_segs=10)
def bez(*p,n=14): p=np.array(p,float); t=np.linspace(0,1,n)[:,None]; return (1-t)**3*p[0]+3*(1-t)**2*t*p[1]+3*(1-t)*t*t*p[2]+t**3*p[3]
def stroke(P,w,cap='flat',join='round'): return LineString(P).buffer(w/2,cap_style=cap,join_style=join,quad_segs=12)
def rings(R,even=False):
    g=Polygon()
    if even:
        for q in R: g=g.symmetric_difference(Polygon(q).buffer(0))
        return g
    # nonzero: a ring inside a filled area that runs the other way round is a hole
    R=[Polygon(q) for q in R if len(q)>2]; R=[q for q in R if q.area>0]; seen=[]
    for q in sorted(R,key=lambda q:-q.area):
        p=q.buffer(0); 
        if p.is_empty: continue
        c=p.representative_point(); w=sum((1 if k else -1) for k,h in seen if h.contains(c)); me=1 if q.exterior.is_ccw else -1
        if w==0 or w+me!=0: g=g.union(p)
        else: g=g.difference(p)
        seen.append((q.exterior.is_ccw,p))
    return g
_f={}
def glyph(font,ch,num=0):
    if font not in _f: t=TTFont(W+font,fontNumber=num); _f[font]=(t,t.getGlyphSet(),t.getBestCmap())
    t,G,c=_f[font]; p=svg.Flat(12); g=G[c[ord(ch)]]; g.draw(p); p._end(); return affinity.scale(rings(p.r),1,-1,origin=(0,0)),g.width
def fit(g,x0,y0,x1,y1): a,b,c,d=g.bounds; return affinity.affine_transform(g,[(x1-x0)/(c-a),0,0,(y1-y0)/(d-b),x0-a*(x1-x0)/(c-a),y0-b*(y1-y0)/(d-b)])
def letters(font,L): return unary_union([fit(glyph(font,ch)[0],*b) for ch,*b in L])
def text(font,s,track=0,h=1.0,bold=0,ref='H'):
    x=0; o=[]; k=h/(lambda b:b[3]-b[1])(glyph(font,ref)[0].bounds)
    for ch in s:
        if ch==' ': x+=glyph(font,ch)[1]+track; continue
        g,w=glyph(font,ch); o.append(affinity.translate(g,x,0)); x+=w+track
    g=affinity.scale(unary_union(o),k,k,origin=(0,0)); return g.buffer(bold,quad_segs=8) if bold else g
def shear(g,k): return affinity.affine_transform(g,[1,k,0,1,0,0])
def norm(L):
    """moves a mark so that its box starts at 0,0 and is 1 high"""
    b=unary_union([g for _,g in L]).bounds; k=1/(b[3]-b[1]); return [(p,affinity.affine_transform(g,[k,0,0,k,-b[0]*k,-b[1]*k])) for p,g in L]
M={}
def sv(name,pick=None): return [(c,rings(r,e=='evenodd')) for c,e,r in svg.load(f'../logo/svg/{name}.svg',14)]
# ---------------------------------------------------------------- drawn over photo 20 (pixels)
m=poly((851,595),(862.1,595),(866.5,610.6),(870.9,595),(882.1,595),(882.1,623.9),(874.6,623.9),(875.2,605.5),(870.2,623.9),(862.9,623.9),(857.8,605.5),(858.4,623.9),(851,623.9))
o=ell(894.6,612.9,11.7,11.4); ob=ell(894.6,612.9,4.7,4.4)
b=unary_union([box(907.7,595,915,623.9),ell(920.4,613.1,11.3,11.2).difference(box(900,590,908.6,640))]).difference(ell(919.8,613.2,4.8,4.4))
il=unary_union([box(932.9,595,940.3,601.6),box(932.9,603.3,940.3,623.9),box(942.6,595,950.1,623.9)])
bx=box(957.9,594.9,991,624.1).difference(box(960.4,597.4,988.5,621.6)); one=poly((971.9,598.1),(979,598.1),(979,621.4),(971.7,621.4),(971.7,604.4),(967.8,604.4),(967.8,600.3))
M['mobil_nose']=[('White',unary_union([m,o.difference(ell(894.6,612.9,8.5,8.2)),ell(894.6,612.9,7.9,7.6).difference(ob),b,il,bx,one]))]
# on the rear wing endplate: red o, thin box
M['mobil']=[('White',unary_union([m,b,il,box(957.9,594.9,991,624.1).difference(box(958.9,595.9,990,623.1)),one])),('Red',o.difference(ob))]
R_=unary_union([Polygon([(885.2,529.75),(901.5,529.75)]+[tuple(p) for p in bez((901.5,529.75),(908.5,529.75),(910.4,532.5),(909.9,535.4))]+[tuple(p) for p in bez((909.9,535.4),(909.6,538.2),(908.2,539.7),(905.6,540.3))]+[(910,546.2),(898.6,546.2),(895.2,540.6),(894.2,540.6),(894.2,546.2),(885.2,546.2)])]).difference(rr(894.2,534.2,899.7,536.8,1.0))
E_=box(912.75,529.75,934,546.2).difference(unary_union([box(923.1,534.3,940,536.2),box(923.1,540.1,940,542)])).difference(box(933,529,936,542))
M['pirelli']=[('White',unary_union([box(849.75,516.3,866.1,546.2),unary_union([box(849.75,516.3,984.4,528.9),ell(984.4,522.6,6.4,6.3)]).difference(unary_union([box(865.8,521.3,967.6,523.5),ell(967.6,522.4,1.1,1.1)])),box(870.7,529.75,880.3,546.2),R_,E_,poly((937.7,529.75),(947.9,529.75),(947.9,541.7),(956.7,541.7),(956.7,546.2),(937.7,546.2)),poly((957.9,529.75),(967.9,529.75),(967.9,541.7),(976.7,541.7),(976.7,546.2),(957.9,546.2)),box(977.9,529.75,988.1,546.2)]))]
tri=poly((878.6,454.3),(880.2,454.3),(910.2,503),(889.6,503),(888.6,495),(887.4,486.5),(889.2,478.6),(886.3,480.9),(883.6,482),(882.9,481),(884.4,474.4),(881.2,473.1),(878.9,479.2),(874.6,481.4),(869.9,490.1),(864.9,493.4),(867.6,494.2),(861.6,503),(848.9,503))
wolf=unary_union([tri,poly((874.9,482.4),(877.6,481.9),(878,483.6),(875.9,485.2),(874.9,484.7)),poly((868.4,494.2),(872.9,492.8),(872.4,494.7),(869.6,496))])
tx=letters('ARLRDBD.TTF',[('A',900.1,458.4,918.4,479.5),('R',918.7,458.4,934.7,479.5),('C',935.5,458.2,951.8,479.7),('T',951.2,458.4,966.9,479.5),('I',967.9,458.4,972.9,479.5),('C',974.5,458.2,990.3,479.7),('W',911.8,482.6,939,503.4),('O',938.7,482.4,955,503.6),('L',956.1,482.6,968,503.4),('F',967.9,482.6,982,503.4)])
M['arctic']=[('White',unary_union([wolf,tx]))]
Z=lambda x,y: ((x-95)/12+850,(y-1581)/12+410)
def Zs(*p): return Polygon([Z(*q) for q in p])
z_=soft(Zs((62,1603),(352,1603),(396,1612),(420,1650),(414,1700),(388,1738),(198,1893),(355,1893),(405,1912),(440,1977),(135,1977),(88,1958),(68,1915),(92,1868),(285,1697),(140,1697),(92,1678),(66,1640)),.4)
e=lambda x0,x1,y0,y1,k: sup(*Z((x0+x1)/2,(y0+y1)/2),(x1-x0)/24,(y1-y0)/24,k)
def arch(x0,x1,y0,y1,r): return Polygon([Z(x0,y1)]+[Z(x0+r-r*np.cos(a),y0+r-r*np.sin(a)) for a in np.linspace(0,np.pi/2,16)]+[Z(x1-r+r*np.sin(a),y0+r-r*np.cos(a)) for a in np.linspace(0,np.pi/2,16)]+[Z(x1,y1)])
mm=unary_union([arch(1245,1555,1608,1980,130),arch(1465,1775,1608,1980,130)]).difference(unary_union([arch(1343,1465,1703,1990,60),arch(1555,1682,1703,1990,60)]))
cut=lambda x: Polygon([Z(x-2,1920)]+[Z(x+60-60*np.cos(a),1920+60*np.sin(a)) for a in np.linspace(0,np.pi/2,12)]+[Z(x-2,1985)])
cur=lambda x: Polygon([Z(x+2,1920)]+[Z(x-60+60*np.cos(a),1920+60*np.sin(a)) for a in np.linspace(0,np.pi/2,12)]+[Z(x+2,1985)])
M['zoom']=[('White',unary_union([z_,e(416,813,1600,1980,2.25).difference(e(505,735,1692,1895,2.35)),e(830,1232,1603,1985,2.25).difference(e(918,1140,1698,1898,2.35)),mm.difference(unary_union([cur(1343),cut(1465),cut(1682)]))]))]
# ---------------------------------------------------------------- others
drop=Polygon(np.vstack([bez((0,0),(.20,.30),(.42,.46),(.42,.80)),bez((.42,.80),(.42,1.08),(.22,1.22),(0,1.22)),bez((0,1.22),(-.22,1.22),(-.42,1.08),(-.42,.80)),bez((-.42,.80),(-.42,.46),(-.20,.30),(0,0))]))
wave=stroke(np.vstack([bez((-.015,.10),(-.10,.42),(-.06,.55),(.08,.66)),bez((.08,.66),(.22,.78),(.27,.90),(.27,1.16))]),.125)
sui=unary_union([drop.difference(affinity.translate(affinity.scale(drop,.70,.74,origin=(0,.66)),0,.04)),wave.intersection(drop)])
S=text('GOTHICB.TTF','S',h=.80,bold=.018); u=affinity.translate(text('GOTHICB.TTF','u',h=.80,bold=.018),.505,0); i_=unary_union([box(1.10,-.545,1.225,0),ell(1.163,-.70,.078,.078)])
M['sui']=[('White',unary_union([affinity.translate(sui,.42,0),affinity.translate(unary_union([S,u,i_]),.95,1.12)]))]
tl=poly((-.06,-.5),(-.06,.5),(-.18,.5),(-.80,.06),(-.80,-.06),(-.18,-.5)).buffer(-.06).buffer(.06)
M['inter']=[('White',unary_union([affinity.scale(tl,.82,.82,origin=(0,0)),affinity.scale(tl,-.82,.82,origin=(0,0)),(lambda g: fit(g,-.93,.52,.93,.97))(text('GOTHICB.TTF','inter.mx',track=-30,bold=.012))]))]
M['rokt']=[('White',letters('seguibl.ttf',[('R',0,0,.98,1),('O',.98,-.02,2.13,1.02),('K',2.22,0,3.30,1),('T',3.20,0,4.30,1)]))]
el=lambda s,k=0: ell(0,0,1.28*s+k,.5*s+k,160)
fruit=unary_union([ell(-.80,.035,.165,.175),ell(-.82,-.175,.085,.06).difference(ell(-.80,-.135,.09,.035))])
M['rauch']=[('Rauch yellow',el(1)),('Dark red',el(1,-.045).difference(el(1,-.075))),('Dark red',unary_union([fruit])),('Black ink',fit(text('GOTHICB.TTF','RAUCH',track=-60,bold=.03),-.565,-.155,.94,.175))]
wing=Polygon(np.vstack([bez((-1.0,-.62),(-.62,-.45),(-.22,-.02),(-.02,.42)),bez((-.02,.42),(-.30,.44),(-.66,.36),(-.82,-.05)),bez((-.82,-.05),(-.92,-.28),(-.96,-.44),(-1.0,-.62))]))
sl=stroke(bez((-.97,-.56),(-.70,-.25),(-.36,.10),(-.03,.40)),.055)
w2=unary_union([wing.difference(sl)]); M['castore']=[('Grey mark',unary_union([w2,affinity.scale(w2,-1,1,origin=(0,0)),fit(text('GOTHICB.TTF','CASTORE',track=300,bold=.01),-.98,.68,.98,.90)]))]
pl=fit(text('ROCKB.TTF','Player',track=-30),0,0,1.0,.46); zz=lambda x: sup(x,.72,.095,.17,2.8).difference(sup(x,.72,.045,.115,2.8))
lines=[box(1.03,y,1.62,y+.022) for y in np.linspace(.02,.42,6)]
M['player']=[('Grey dim',unary_union([pl,zz(.42),zz(.66),box(.53,.86,.555,.885),box(.18,.705,.29,.735),box(.80,.705,.91,.735)]+lines))]
M['claro']=[('White',unary_union([stroke([(1.02+.40*np.cos(a),.02+.44*np.sin(a)) for a in np.radians(np.linspace(-38,-322,60))],.16),box(1.47,-.52,1.62,.42),ell(1.98,.13,.29,.31).difference(ell(1.98,.13,.14,.17)),box(2.13,-.18,2.27,.42),box(2.37,-.18,2.51,.42),Polygon(np.vstack([bez((2.51,.08),(2.51,-.06),(2.62,-.08),(2.74,-.05)),[(2.74,-.19)],bez((2.74,-.19),(2.60,-.22),(2.45,-.16),(2.44,.02))])),ell(3.08,.12,.33,.33).difference(ell(3.08,.12,.18,.18)),stroke([(3.08,-.30),(3.08,-.62)],.12),stroke([(3.36,-.22),(3.58,-.47)],.12),stroke([(3.50,.10),(3.82,.10)],.12)]))]
M['one']=[('Bull red',poly((0,.17),(.36,0),(1.0,0),(1.0,1.0),(.38,1.0),(.38,.42),(.10,.42)))]
flag=lambda x,y,w,h: [('Bull red',box(x,y,x+w,y+h/3)),('White',box(x,y+h/3,x+w,y+2*h/3)),('Blue',box(x,y+2*h/3,x+w,y+h))]
nm=fit(text('GOTHICB.TTF','M VERSTAPPEN',track=60,bold=.015),0,0,9.2,1.0); M['name']=[('White',nm)]+flag(9.75,.05,1.5,.9)
E=lambda ch,h: letters('arialbd.ttf',[(ch,-.36*h,-.5*h,.36*h,.5*h)])
def sign(ch): e=E(ch,.62); return [('White',ell(0,0,.5,.5).difference(ell(0,0,.455,.455))),('Bull red',ell(0,0,.535,.535).difference(ell(0,0,.5,.5))),('White',e.buffer(.028,join_style='mitre').difference(e)),('Bull red',e)]
M['e']=sign('E'); M['n']=sign('N')
M['handle']=[('White',text('GOTHICB.TTF','@redbullracing',bold=.01,h=.75))]
M['pzero']=[('Tyre mark',None)]
hd=[box(0,0,.20,1),box(0,.40,.62,.60),box(.42,0,.62,1)]
# the oval of the team on the nose, and Honda RACING
M['one12']=[('Bull red',poly((1708,911),(1716,904.5),(1770,898),(1903,898),(1911,913),(1933,975),(1802,979),(1788,930),(1772,921)))]
def svgmark(name,col): return [(col(c) if callable(col) else col,g) for c,g in sv(name) if not g.is_empty and (col(c) if callable(col) else col)]
def one(L):
    """what is seen of each area under the later ones, areas of the same paint joined"""
    d={}; over=None
    for p,g in reversed(L):
        g=g.buffer(0); s=g if over is None else g.difference(over); over=g if over is None else over.union(g)
        if not s.is_empty: d.setdefault(p,[]).append(s)
    d=dict(reversed(list(d.items())))
    return [(p,unary_union(g)) for p,g in d.items()]
for n,f,c in (('bybit','Bybit_Logo',lambda c:'Orange' if c=='#F6A500' else 'White'),('cdw','CDW_Logo','White'),('visa','Visa_Inc_logo_2021','White'),('infinitum','Infinitum_logo','White'),('hrc','Honda_Racing_logo_2022','Black ink'),('oracle','Oracle_logo','White'),('siemens','Siemens_logo','White'),('honda','Honda_logo','White'),('redbull','Logo_of_Red_bull','Bull red'),
    ('tag','TAG_Heuer_logo',lambda c:{'#000000':'Black ink','#ffffff':'White','#008c5c':'Tag green','#eb192e':'Tag red'}.get(c)),('esso','Esso_textlogo',lambda c:{'#0E52A5':'White','#FFFFFF':'Paint','#DA0013':'White'}.get(c))): M[n]=svgmark(f,c)
big=lambda g,a: unary_union([p for p in (g.geoms if hasattr(g,'geoms') else [g]) if p.area>a])
hr=sv('Logo_Hard_Rock_Cafe_neutral'); hr=unary_union([g for _,g in hr]); a,b_,c,d=hr.bounds; hr=affinity.affine_transform(hr,[1/(d-b_),0,0,1/(d-b_),-a/(d-b_),-b_/(d-b_)])
hw=(c-a)/(d-b_); ring=ell(.8485,.5,.49,.49); ring=ring.difference(ell(.8485,.5,.43,.43)); name=hr.intersection(box(0,.20,3,.64)).difference(ell(.8485,.5,.47,.47).buffer(.035).boundary.buffer(.0)); 
hc=[p for p in hr.geoms if p.area>.002]; top=lambda p: p.bounds[1]
word=unary_union([p for p in hc if .52<p.bounds[3]<.61 and (abs(top(p)-.212)<.004 or abs(top(p)-.316)<.004)]); arcs=unary_union([p for p in hc if p.bounds[2]-p.bounds[0]>.85]).buffer(.012).buffer(-.012)
M['hardrock']=[('White',unary_union([word,arcs.difference(word.buffer(.018))]))]
q=unary_union(M['cdw'][0][1] if False else [g for _,g in M['cdw']]); a,b_,c,d=q.bounds; M['cdw']=[('White',q.difference(box(c-(c-a)*.055,b_,c,b_+(d-b_)*.4)))]
q=unary_union([g for _,g in M['hrc']]); a,b_,c,d=q.bounds; k=d-b_; M['hrc']=[('Black ink',q.difference(box(a,b_+.335*k,a+.52*(c-a),b_+.385*k)))]
A=poly((428,1062),(437,1060),(450.5,1062),(466,1124.5),(449.5,1126),(446.7,1115),(430,1115.5),(426.5,1128.5),(410,1131),(402.5,1128)).difference(poly((442,1077),(449,1102.3),(433.5,1104))).difference(stroke([(437,1058),(410.5,1133)],1.1)).union(poly((441.2,1082.5),(445.2,1103),(449,1102.3),(442,1077)))
B=poly((480,1051),(483.7,1051.4),(481.8,1102),(479.2,1104.3),(469,1103.3),(468.6,1070),(467.5,1074.5),(462.5,1077.2),(460,1074.5),(460.2,1066.6),(467,1061.5),(472,1053.5)).difference(stroke([(480.3,1048),(478.6,1106)],1.0))
M['a1']=[('White',unary_union([A,B]))]
h1=lambda x0,y0,x1,y1,k: poly((x0+k,y0),(x1+k,y0),(x1,y1),(x0,y1))
M['hp']=[('White',unary_union([h1(2307,1260,2313.5,1277.5,4),h1(2322,1260,2328,1277.5,4),h1(2309.5,1266,2329,1271,1),soft(poly((2331,1261),(2352,1261),(2356,1264.5),(2353.5,1276),(2349.5,1279.5),(2332.5,1279.5),(2334,1274.5),(2345,1274.5),(2348.5,1266),(2329.5,1266)),.8)])),('Grey mark',unary_union([h1(2357,y,2376,y+2.6,.6) for y in (1262.5,1266.7,1270.9,1275.1)]+[poly((2378,1267.4),(2382,1267.4),(2382,1265.6),(2386.5,1268.8),(2382,1272),(2382,1270.2),(2378,1270.2))]))]
if __name__=='__main__':
    from PIL import Image,ImageDraw,ImageFont
    COL={'White':(235,235,235),'Red':(200,20,20),'Bull red':(220,25,25),'Orange':(250,150,20),'Orange deep':(245,150,20),'Dark red':(140,10,25),'Black ink':(0,0,0),'Grey mark':(120,125,130),'Grey dim':(90,90,95),'Grey light':(190,190,195),'Blue':(20,60,170),'Tag green':(0,140,92),'Tag red':(235,25,46),'Paint':(20,25,50)}
    F=ImageFont.truetype(W+'arialbd.ttf',16); K=[k for k in M if M[k][0][1] is not None]; S=Image.new('RGB',(1980,230*((len(K)+4)//5)),(60,68,95)); d=ImageDraw.Draw(S)
    for i,k in enumerate(K):
        X,Y=(i%5)*396,(i//5)*230; d.text((X+4,Y+2),k,fill=(255,255,0),font=F); b=unary_union([g for _,g in M[k]]).bounds; q=min(376/(b[2]-b[0]),195/(b[3]-b[1])); print(k,round((b[2]-b[0])/(b[3]-b[1]),3),end='; ')
        for p,g in M[k]:
            m=Image.new('L',(396*2,230*2)); e=ImageDraw.Draw(m)
            for u in (g.geoms if hasattr(g,'geoms') else [g]):
                if u.geom_type!='Polygon': continue
                f=lambda c:[((x-b[0])*q*2+20,(y-b[1])*q*2+50) for x,y in c]; e.polygon(f(u.exterior.coords),fill=255)
                for h in u.interiors: e.polygon(f(h.coords),fill=0)
            S.paste(COL[p],(X,Y),m.resize((396,230),Image.LANCZOS))
    S.save('m1.jpg',quality=92); print(S.size)
    for k in ('bybit','oracle','redbull','honda','rokt','siemens','hardrock'):
        L=norm(M[k]); print(k,[tuple(np.round(p.bounds,3).tolist()) for _,g in L for p in sorted(g.geoms if hasattr(g,'geoms') else [g],key=lambda p:p.bounds[0]) if p.area>.002])
