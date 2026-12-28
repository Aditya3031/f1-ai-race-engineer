# places every mark: points in the mark's own units -> pixels of a photo -> the same view of the model
import marks as MK
from scipy.interpolate import RBFInterpolator
VIEW={}
def view(n):
    if n not in VIEW:
        c=Cam(n); a=json.load(open(D+f'cam/{n}_cam.json')); d=float(np.linalg.norm(c.C-np.array([.2,0,.5]))); VIEW[n]=(c,d)
    return VIEW[n]
def frame(n):
    c,d=view(n); return [[round(float(v),5) for v in r] for r in (c.C,c.R[0],c.R[1],c.R[2])]+[round(d,4)]
def mmv(n,uv): c,d=view(n); return (np.asarray(uv,float)-[c.u0,c.v0])/c.f*d*1000
def homo(S,T):
    A_=[]
    for (x,y),(u,v) in zip(S,T): A_+=[[x,y,1,0,0,0,-u*x,-u*y,-u],[0,0,0,x,y,1,-v*x,-v*y,-v]]
    H=np.linalg.svd(np.array(A_))[2][-1].reshape(3,3); return H/H[2,2]
def warp(S,T,kind=None):
    S,T=np.array(S,float),np.array(T,float); n=len(S); kind=kind or ('affine' if n==3 else 'homo' if n==4 else 'tps')
    if kind in('affine','tps'):
        K=np.linalg.lstsq(np.c_[S,np.ones(n)],T,rcond=None)[0]; f=lambda q: np.c_[q,np.ones(len(q))]@K
        if kind=='affine': return f
    if kind!='affine':
        c0,k0=S.mean(0),S.std(0).max(); c1,k1=T.mean(0),T.std(0).max(); H=homo((S-c0)/k0,(T-c1)/k1)
        def h(q): p=np.c_[(q-c0)/k0,np.ones(len(q))]@H.T; return p[:,:2]/p[:,2:]*k1+c1
        if kind=='homo': return h
        g=f if n<8 or np.abs(h(S)-T).max()>np.abs(f(S)-T).max()*1.2 else h
        r=RBFInterpolator(S,T-g(S),kernel='thin_plate_spline',smoothing=.02*np.var(S),degree=1); return lambda q: g(q)+r(q)
def apply(g,f,step):
    out=[]
    for p in geoms(g):
        R=[Polygon(f(dense(np.array(r.coords)[:-1],step))).buffer(0) for r in [p.exterior]+list(p.interiors)]; x=R[0]
        for h in R[1:]: x=x.difference(h)
        out.append(x)
    return unary_union(out)
def place(name,art,pts,cam,on,both=True,group='marks',lift=.35,kind=None,flipright=True,simp=.03,only=None,px=False,paints={}):
    """art: name in marks.M or list; pts: ((x,y),(u,v)) pairs; px: art is drawn in pixels of this photo"""
    L=MK.M[art] if isinstance(art,str) else art
    if not px: L=MK.norm(L) if isinstance(art,str) else L
    L=MK.one(L); b=unary_union([g for _,g in L]).bounds; w=b[0]+b[2]; own=-1 if cam=='n48' else 1
    f=(lambda q:q) if px else warp([a for a,_ in pts],[b for _,b in pts],kind)
    if not px and len(pts)>4: print('   ',name,'residual px',np.round(np.abs(f(np.array([a for a,_ in pts],float))-np.array([b for _,b in pts])).max(),1))
    for side in ((1,-1) if both else (own,)):
        for i,(paint,g) in enumerate(L):
            if side!=own and flipright: g=affinity.affine_transform(g,[-1,0,0,1,w,0])
            q=apply(g,lambda p: mmv(cam,f(p)),(b[3]-b[1])/40 if not px else 1.)
            add(f"{name}{' '+str(i+1) if len(L)>1 else ''}{'' if not both else ' L' if side>0 else ' R'}",q,'view',on,paints.get(paint,paint),group,side=side,lift=lift+.05*i,simp=simp,frame=frame(cam))
P=lambda t: [tuple(map(float,w.split(','))) for w in t.split()]
def Q(src,dst): return list(zip(P(src),P(dst)))
SIDE=['Sidepod and shoulder']; TUB=['Survival cell']; NOSE_=['Nose']
# ---- flank, photo 58
place('BYBIT side','bybit',Q("0,.229 3,.229 2.6,1 0,1","1259.5,1046.5 1446,1049.5 1422.5,1100 1259.5,1097.5"),'n58',TUB)
place('ORACLE side','oracle',Q("0,.5 .78,.01 1.565,.5 .9,.999 1.677,.009 1.677,.999 2.844,.999 2.851,.999 4.285,.999 3.57,0 4.174,.5 4.9,.01 4.9,.999 5.468,.009 5.55,1 6.513,.5 7.1,.999 7.694,.8 6.45,.999","1728.5,1141 1770,1098.5 1861.5,1146 1828,1193 1870.5,1102.5 1869.5,1194.5 1965,1196.5 1970,1197 2092,1198 2031,1106.5 2083.5,1157 2135,1112.5 2135,1199 2189.5,1116 2200,1200.5 2279,1160 2340,1203.5 2379.5,1189 2275,1202"),'n58',SIDE)
place('Red Bull side','redbull',Q("0,.045 0,.978 2.01,0 2.01,.978 2.265,.044 2.265,.978 3.026,.42 3.71,0 3.71,.978 3.897,.978 4.027,.978 4.213,.978 4.213,0 .665,.69 1.358,.69","2363.5,1059 2368,1135 2528,1063.5 2530.5,1134 2547.5,1062.5 2547.5,1134.5 2608,1086 2665,1061 2662,1133.5 2678,1134 2686,1134 2702,1134 2707,1060 2419.5,1109 2475,1110"),'n58',SIDE)
place('HONDA side','honda',Q("0,.037 0,.967 1.73,.5 3.292,.037 4.928,.037 5.005,.967 7.3,.037 8.221,.967","2799,1046 2798,1073 2850,1058.5 2896.5,1045.5 2944,1045.5 2945,1074.5 3010,1045 3033,1075"),'n58',SIDE)
place('ROKT','rokt',Q("0,.019 0,.981 .942,.5 2.048,.5 2.135,.019 2.135,.981 4.135,.019 3.607,.981","1929.5,998.5 1928,1029 1960.5,1013.5 1996,1013.5 1999.5,1000.5 1998,1027.5 2065,1005.5 2047,1031.5"),'n58',SIDE)
place('SIEMENS','siemens',Q("0,0 0,1 6.285,0 6.285,1","2133,1255 2132.5,1270.5 2240,1257 2239.5,1273.5"),'n58',SIDE)
place('Small mark','hp',None,'n58',SIDE,px=True)
r_=lambda x,y: (1395+79.1*x+0*y,1352+5.3*x+77*y)
place('RAUCH floor',MK.M['rauch'],[((x,y),r_(x,y)) for x,y in ((-1.28,-.5),(1.28,-.5),(1.28,.5),(-1.28,.5))],'n58',['Floor outer vane'])
place('Castore',MK.M['castore'],Q("-1,-.62 1,-.62 0,.42 -.98,.9 .98,.9","1570,1365 1616,1367 1592,1391 1570.5,1401 1613.5,1404"),'n58',['Floor outer vane'],kind='affine')
place('Mobil 1 endplate','mobil',Q("0,0 0,1 3.37,0 3.37,1 3.638,0 4.762,0 4.762,1 3.638,1","3259,966 3252,1012 3462,970 3456,1018 3481.5,970.5 3546,972 3538,1021 3475,1019"),'n58',['Rear wing endplate'],paints={'White':'White dim','Red':'Red dim'})
pl=[('Grey dim',unary_union([MK.fit(MK.text('ROCKB.TTF','Player',track=-30),3354,1127,3473,1166)]+[MK.sup(x,1176.5,8.5,16.5,2.8).difference(MK.sup(x,1176.5,4.2,11.5,2.8)) for x in (3407,3431)]+[box(3417.5,1189,3420.5,1192),box(3379,1174.5,3388,1177.3),box(3449,1175.5,3458,1178.3)]+[box(3478,y,3514,y+1.8) for y in np.linspace(1131,1157,6)]))]
place('Player 0.0',pl,None,'n58',['Rear wing endplate'],px=True)
place('Esso','esso',Q("0,.5 1.422,.5 .711,0 .711,1","450,1244 576,1250 515,1203 511,1291"),'n58',['Front wing endplate'],kind='affine')
# the far endplate's inner face: same photo, seen past the near one
def inner(name,art,cam,on,group='marks'):
    L=MK.one(MK.M[art] if isinstance(art,str) else art); b=unary_union([g for _,g in L]).bounds
    for side in (1,-1):
        for i,(paint,g) in enumerate(L):
            if side<0: g=affinity.affine_transform(g,[-1,0,0,1,b[0]+b[2],0])
            add(f"{name}{' '+str(i+1) if len(L)>1 else ''} {'R' if side>0 else 'L'}",apply(g,lambda p: mmv(cam,p),1.),'view',on,paint,group,side=side,lift=.35,simp=.03,frame=frame(cam))
inner('A1 endplate','a1','n58',['Front wing endplate'])
place('Hard Rock','hardrock',Q("0,.525 1.68,.596 1.66,.212 .873,0 .873,1 .014,.212","791.5,924.5 912,930 908,902 855,886.5 856,956 796,904"),'n58',['Front tyre deflector*'])
# ---- red lines
rl=Polygon(P("1904.8,999.2 1940,1000.5 1965.5,1000.5 2000.7,998.3 2058,993.5 2119,985.5 2179.8,975.9 2224.6,970.4 2272.6,968.8 2320.5,967.9 2358.9,967.2 2403.7,964.7 2439.8,960.8 2440.4,979.1 2403.7,981 2371.7,979 2333.3,976.8 2272.6,976.8 2224.6,978.4 2179.8,983.2 2119,992.5 2058,999.9 2000.7,1004.7 1965.5,1006.6 1940,1006.6 1904.8,1004.6"))
place('Red line',[('Bull red',MK.soft(rl,.4))],None,'n48',SIDE,px=True,flipright=False,group='paint')
place('Red stripe front',[('Bull red',Polygon(P("1069,1078.5 1249,1077 1238,1092.5 1069,1094")))],None,'n58',TUB,px=True,flipright=False,group='paint')
place('Red stripe rear',[('Bull red',Polygon(P("1455,1097.5 1469,1081.5 1700,1082 1700,1098")))],None,'n58',TUB,px=True,flipright=False,group='paint')
# ---- nose and front wing, photo 20 from above
for n,(x0,y0,x1,y1) in dict(visa=(844.5,266,990,312.5),cdw=(844,325.5,992,400.5),infinitum=(850,556,991,579),hrc=(886,1060,965.5,1083.5)).items():
    L=MK.norm(MK.M[n]); w=unary_union([g for _,g in L]).bounds[2]; NZ=['Nose','Nose tip']; place(n.upper()+' nose',n,[((0,0),(x0,y0)),((w,0),(x1,y0)),((w,1),(x1,y1)),((0,1),(x0,y1))],'n20',NZ,both=False)
for n in ('mobil_nose','pirelli','arctic','zoom'): place(n.split('_')[0]+' nose',n,None,'n20',NOSE_,both=False,px=True)
W12=['Front wing element 1','Front wing element 2']; W34=['Front wing element 3','Front wing element 4','Front wing element 3, fixed','Front wing element 4, fixed']; rb=MK.norm(MK.M['redbull']); cutx=2.14
import wing_red as WR
place('Red wing',[('Bull red',WR.RED_)],None,'n20',W12,both=False,px=True,lift=.3)
place('Bull wing',[('Bull red',WR.BULL_)],None,'n20',W12,both=False,px=True,lift=.3)
bsrc="0,.229 0,1 .656,.229 .90,1 1.04,1 1.394,.229 1.394,1 2.138,0 2.293,0 2.138,.771 2.293,.771 2.431,.229 3,.229 2.645,1 2.785,1"
place('BYBIT wing right','bybit',Q(bsrc,"380,703 355.4,764.8 447,731 441,809.6 457.9,819.5 517.5,775 495,834.3 590,807.5 606,819.8 569,860 585.4,868.3 606.4,849.8 661,884.4 597,917.7 613,927"),'n20',W34,both=False)
place('BYBIT wing left','bybit',Q(bsrc,"1191.4,891 1219.5,939 1244.8,844.2 1295.8,886.5 1311,877.9 1312,797.6 1342.7,856.3 1373.6,736.7 1390,726 1407,800.7 1422.4,789.9 1411.6,742 1470.9,704.3 1469.7,799.4 1487,788.6"),'n20',W34,both=False)
# ---- chassis top, photo 12 from the front
CH=['Survival cell','Chassis intake']
add('Number 1 chassis',apply(Polygon([(1569.8, -79.0), (1556.1, -72.0), (1543.4, -34.1), (1554.3, 54.5), (1588.2, 55.7), (1721.1, 53.8), (1719.5, -33.3), (1615.1, -30.4), (1595.1, -38.8)]),lambda q:q,3.),'top',CH,'Bull red','paint',side=0,lift=.35,simp=.02)  # photo 12, carried onto the chassis top
tg=[(p,g) for p,g in MK.norm(MK.M['tag']) if p!='Black ink']
def ontop(name,L,x0,s,front=True,y0=0,on=CH,group='marks',lift=.35,w=None):
    """flat on the chassis: x0 = the edge nearer the driver (front) or the nose (driver's side), mm; s = mm per unit; front: read from ahead of the car, else from the seat"""
    L=MK.one(L); b=unary_union([g for _,g in L]).bounds; m=(b[0]+b[2])/2
    for i,(paint,g) in enumerate(L):
        g=affinity.affine_transform(g,[0,s,s,0,x0-s*b[1],y0-s*m]) if front else affinity.affine_transform(g,[0,-s,-s,0,x0+s*b[1],y0+s*m])
        add(f"{name}{' '+str(i+1) if len(L)>1 else ''}",apply(g,lambda q:q,3.),'top',on,paint,group,side=0,lift=lift+.05*i,simp=.02)
ontop('TAG chassis',tg,1165.,200.6)
ontop('ORACLE chassis',MK.norm(MK.M['oracle']),1044.,37.3)
# the big Red Bull mark around the foot of the halo, read from the seat: two bulls before the sun, the name behind them
def bulls():
    b=affinity.affine_transform(ca.red.buffer(0),[-1,0,0,1,0,0]); x0,y0,x1,y1=b.bounds; k=.5/(x1-x0); b=affinity.affine_transform(b,[k,0,0,k,-x0*k+.012,-y0*k]).simplify(.0006); h=(y1-y0)*k
    e=MK.soft(b.buffer(.0105),.004) if hasattr(MK,'soft') else b.buffer(.0105)
    pair=lambda g: unary_union([g,affinity.scale(g,-1,1,origin=(0,0))]); sun=affinity.translate(Point(0,0).buffer(.155,64),0,h*.52)
    return [('Yellow',unary_union([sun,pair(e)])),('Bull red',pair(b))]
from shapely.geometry import Point
BU=bulls(); print('bulls',np.round(unary_union([g for _,g in BU]).bounds,3))
ontop('Bulls chassis',BU,957.,300.,front=False,on=['Survival cell'])
ontop('Red Bull chassis',MK.norm(MK.M['redbull']),832.,71.,front=False,on=['Survival cell'])
place('N sign','n',None if False else [((0,0),(1389,1003)),((1,0),(1437,1003)),((1,1),(1437,1024)),((0,1),(1389,1024))],'n58',['Survival cell'],both=False)
HR=['Headrest']
place('inter.mx',MK.M['inter'],Q("-.656,0 .656,0 -.12,-.41 -.12,.41 -.93,.55 .93,.55 -.93,.97 .93,.97","1855.5,638 1938.5,636 1887,612 1893,660 1846,669 1951,664 1847,685 1953,681"),'n12',HR)
place('Mobil 1 rim','mobil',Q("0,0 0,1 4.762,0 4.762,1","1862,929 1871,937 1784,940.5 1790,949"),'n48',HR+['Survival cell'])
# ---- mirrors, their stays, cockpit deflector, halo
mr=lambda x,y: (1742.2+17.2*x,995.7+22.4*y+.6*x)
place('RAUCH mirror',MK.M['rauch'],[((x,y),mr(x,y)) for x,y in ((-1.28,-.5),(1.28,-.5),(1.28,.5),(-1.28,.5))],'n10',['Mirror housing'])
def far(name,art,pts,cam,on):
    """a mark on the inner face of the far side"""
    f=warp([a for a,_ in pts],[b for _,b in pts]); inner(name,[(p,apply(g,f,.05)) for p,g in MK.one(MK.norm(MK.M[art]) if isinstance(art,str) else art)],cam,on)
far('Sui blade','sui',Q("0,0 1.796,0 1.796,1 0,1","1632,953 1676,954 1675,976 1632,977"),'n10',['Mirror blade'])
place('ORACLE deflector','oracle',Q("0,0 7.69,0 7.69,1 0,1","1601,752 1678,752 1678,764 1601,764"),'n12',['Cockpit deflector'],both=False)
place('Sui halo','sui',Q("0,.66 .689,.66 .344,0 .344,1 1.733,.344 1.70,.918","1880.6,445 1910,446 1893,417 1897,460 1948,431 1946,460"),'n12',['Halo hoop'],kind='affine')
hp=['Halo hoop','Halo pillar','Halo fairing','Sidepod and shoulder']
# the sign bends over the rear edge of the hub: laid on from above and behind
def tilted(name,L,x,z,s,deg,on,lift=.35):
    c,q=np.cos(np.radians(deg)),np.sin(np.radians(deg)); L=MK.one(L); b=unary_union([g for _,g in L]).bounds; t=x*c+z*q
    for i,(paint,g) in enumerate(L): add(f"{name} {i+1}",apply(affinity.affine_transform(g,[-s,0,0,-s,s*(b[0]+b[2])/2,t+s*b[1]]),lambda q:q,2.),'plane',on,paint,'marks',side=0,lift=lift+.05*i,simp=.02,frame=[[float(-2*q),0,float(2*c)],[0,1,0],[float(c),0,float(q)],[float(q),0,float(-c)]])
tilted('TAG halo',tg,612.,898.5,92.4,32,hp)
place('ORACLE halo','oracle',Q("0,0 0,1 3.84,0 3.84,1 7.69,0 7.69,1","1743.5,732.5 1749,740 1729,738.5 1736,747.5 1717.5,749 1727.5,756.5"),'n48',hp)
place('BYBIT halo','bybit',Q("0,.229 0,1 3,.229 3,1","1816,730.5 1812.5,740.6 1755.5,730.5 1766.7,742"),'n48',hp)
MK.M['handle']=[('White',MK.text('arialbd.ttf','@REDBULLRACING',bold=.012,h=1.))]
place('redbullracing halo','handle',Q("0,0 0,1 10.065,0 10.065,1","1926,738.5 1925.5,745.5 1844,737.7 1844.3,744.7"),'n48',hp)
# ---- joints of the panel on the chassis top, photo 12
for i,t in enumerate(("1622,945 1634,934 1657,928.5 1690,928 1713,928.5","1956,928.5 2016,928.5 2048,936 2064,950","1666,890 1717,871.5 1755,867.5","1874,869.5 1924,881 1979,884")): place(f'Chassis joint {i+1}',[('Seam',MK.stroke(P(t),1.2,cap='round',join='round'))],None,'n12',CH,both=False,px=True,flipright=False,group='paint',lift=.12)
for i,(u,v) in enumerate(((1711,1017),(2019,1006))): place(f'Chassis plug {i+1}',[('Seam',MK.ell(u,v,9,3.6).difference(MK.ell(u,v,8,2.9)))],None,'n12',CH,both=False,px=True,flipright=False,group='paint',lift=.12)
nmr=MK.flag(0,.05,1.4,.9)+[('White',affinity.translate(MK.fit(MK.text('GOTHICB.TTF','M VERSTAPPEN',track=60,bold=.015),0,0,9.2,1.0),2.0,0))]
place('M VERSTAPPEN',nmr,Q("0,0 0,1 11.2,0 11.2,1","1950.4,947.5 1950.8,952 1881,955.5 1881,960"),'n48',['Survival cell','Headrest','Sidepod and shoulder'])
place('Yellow sign',[('Yellow',Polygon(P("1454.5,915.8 1472.5,917.2 1463.5,922.3")))],None,'n48',CH,both=False,px=True,flipright=False)
# head pad: the two bulls before the sun and the name
def bulls2():
    b=[(p,affinity.scale(g,1,-1,origin=(0,0))) for p,g in BU]; return b
pad=[(p,affinity.affine_transform(g,[1.0,0,0,1.0,0,0])) for p,g in BU]; x0,y0,x1,y1=unary_union([g for _,g in pad]).bounds
place('Bulls pad',pad,[((x0,y0),(1560,568)),((x1,y0),(1639,568)),((x1,y1),(1639,606)),((x0,y1),(1560,606))],'n12',['Headrest pad'],both=False)
place('Red Bull pad','redbull',Q("0,0 4.213,0 4.213,1 0,1","1560,614 1639,614 1639,638 1560,638"),'n12',['Headrest pad'],both=False)
# ---- number on the fin
place('Number 1 fin L',[('Bull red',Polygon(P("3050,926.5 3084,910.5 3135,911 3122,973 3118,979 3071,966 3072,957 3066,956 3058,943")))],None,'n10',['Fin','Engine cover'],both=False,px=True,group='paint')
place('Number 1 fin R',[('Bull red',Polygon(P("2932.6,661.5 2866,661.5 2859.8,691.3 2866,731 2905.5,731 2899.3,700 2912,698")))],None,'n48',['Fin','Engine cover'],both=False,px=True,group='paint')
# ---- panel joints and fasteners, photo 48
for i,(t,on) in enumerate((("2081,828 2084,850 2087.7,883",SIDE+['Halo fairing']),("2216.6,814 2224,840 2225.5,856 2223,864 2210,866.5 2085.5,878.3 2010,889.5",SIDE),("2117,929.5 2118.4,941.6 2026,980.7",SIDE),("2224.6,856 2266,873.5 2358.9,915 2380,921 2397,923 2460,923.7 2523,925.9 2639,933.6 2751.8,936.4 2820.4,934.7 2864,929.4",SIDE),("2793,727 2801,730 2808,736 2815,755 2818.6,769.3 2822,814 2820.4,934.7",SIDE),("2765.9,941.7 2771,1010 2790.5,1043.7",SIDE))):
    place(f'Panel joint {i+1}',[('Seam',MK.stroke(P(t),1.1,cap='round'))],None,'n48',on,px=True,flipright=False,group='paint',lift=.12)
sc=P("2013.5,892.7 2095,886.3 2113.6,884 2233.5,872 2232.6,808.6 2217.5,818.5 2305.8,898 2296.5,908 2388,925.7 2124.8,944.5 1991,985 2765.9,739.4 2810.9,737.6 2660,813.3 2824,814 2533,889 2516.8,932 2643.4,939.2 2760,944 2818.6,928 2868.6,917.8 2811.6,995.5 2767.6,999 2730,1038.4 2630.4,666.4 2522,647.3 2411,637 2794,692.2")
SCREWS.append(dict(name='Panel screws',on=['Sidepod and shoulder','Engine cover','Roll hoop cover'],side=-1,mirror=True,r=3.4,frame=frame('n48'),at=np.round(mmv('n48',sc),2).tolist()))
# ---- tyres: sidewall marks measured on the wheels of photo 10, angles clockwise from the top of the word P ZERO
RT=294.; dg=np.pi/180
def arc(a,b,r0,r1): t=np.linspace(a,b,max(3,int((b-a)/1.5)))*dg*RT; return Polygon(np.r_[np.c_[t,np.full(len(t),-r1)],np.c_[t[::-1],np.full(len(t),-r0)]])
def let(ch,mid,w,h=43.): g=MK.glyph('verdanaz.ttf',ch)[0]; g=g.buffer((g.bounds[3]-g.bounds[1])*.018,join_style=2); return MK.fit(g,(mid-w/2)*dg*RT,-h/2,(mid+w/2)*dg*RT,h/2)
pz=[('Compound',unary_union([let('P',-32,12.5),let('Z',-12.5,14.5),let('E',3.5,12.5),let('R',17.5,12.5),let('O',30.5,12.)]))]
pir=[('Compound',MK.fit(MK.norm(MK.M['pirelli'])[0][1],166*dg*RT,-15.5,202*dg*RT,15.5))]
ar=[('Compound',unary_union([arc(67,155.5,-10.5,10.5),arc(224.5,303.5,-10.5,10.5)]+[MK.poly(((m-1.6)*dg*RT,0),((m)*dg*RT,-8),((m+1.6)*dg*RT,0),((m)*dg*RT,8)) for m in (63,220)]))]
lab=[('Blue',unary_union([arc(37.5,58.5,-10,-4),arc(70,80,-14,-9)])),('Tyre white',unary_union([arc(42,55,-3.5,1),arc(42,55,2.5,7),arc(42,55,8.5,12)]))]
def tyre(tag,x0,turn):
    for s,wh in ((1,'L'),(-1,'R')):
        for inside in (0,1):
            k=(-1 if s>0 else 1)*(-1 if inside else 1)
            f=lambda p: (lambda t,r: np.stack([x0+k*r*np.sin(t),360+r*np.cos(t)],1))(p[:,0]/RT+turn*dg,RT-p[:,1])
            fr=dict(space='plane',frame=[[0,.40*s,0],[1,0,0],[0,0,1],[0,s,0]]) if inside else dict(space='side',frame=None)
            for nm,L,grp in (('compound arcs',ar,'paint'),('label',lab,'paint'),('P Zero',pz,'marks'),('Pirelli',pir,'marks')):
                for i,(paint,g) in enumerate(L):
                    add(f"{tag} tyre {wh} {nm}{' '+str(i+1) if len(L)>1 else ''}{' inside' if inside else ''}",apply(g,f,2.5),fr['space'],[f'{tag} tyre {wh}'],paint,grp,side=0 if inside else s,lift=.25,simp=.04,frame=fr['frame'])
tyre('Front',1800.,-77.); tyre('Rear',-1800.,25.)
# ---- rear wing: the name runs over flap and main plane (photos 12 and 48), measured on the surface
def lay2(name,L,f,space,on,frame=None,step=.02,group='marks',side=0,lift=.35):
    L=MK.one(L)
    for i,(paint,g) in enumerate(L):
        if not g.is_empty: add(f"{name}{' '+str(i+1) if len(L)>1 else ''}",apply(g,f,step),space,on,paint,group,side=side,lift=lift+.05*i,simp=.02,frame=frame)
BY=MK.norm(MK.M['bybit']); cut=lambda L,a,b: [(p,g.intersection(box(-9,a,9,b))) for p,g in L]
FD=np.array([.1180,0,-.1370]); FD/=np.linalg.norm(FD); FN=np.array([-FD[2],0,FD[0]]); FO=np.array([-2.347,0,.976])+FN*.2; flapf=[FO.tolist(),[0,1,0],FD.tolist(),(-FN).tolist()]
lay2('BYBIT rear flap',BY,lambda q: np.stack([(-.447+.2987*q[:,0])*1000,(.0546+.32*(q[:,1]-.229))*1000],1),'plane',['Rear wing flap','Rear wing flap tip'],flapf)
lay2('BYBIT rear main',cut(BY,.56,1.2),lambda q: np.stack([(-2.150-.24*(1-q[:,1]))*1000,(-.447+.2987*q[:,0])*1000],1),'top',['Rear wing main plane'])
dot=lambda y,t: MK.ell(y*1000,t*1000,9.5,9.5,40); FW=['Rear wing flap','Rear wing flap tip']
lay2('Dots flap',[('White',unary_union([dot(s*.455,t) for s in (1,-1) for t in (.0304,.122)]+[dot(-.0705,.012),dot(-.0705,.1175)]))],lambda q:q,'plane',FW,flapf,2.,'paint')
lay2('Dots main',[('White',unary_union([MK.ell(-2262,s*457,9.5,9.5,40) for s in (1,-1)]))],lambda q:q,'top',['Rear wing main plane'],None,2.,'paint')
lay2('ORACLE rear',MK.norm(MK.M['oracle']),lambda q: np.stack([(.408-.1061*q[:,0])*1000,(.966-.1061*q[:,1])*1000],1),'rear',FW)
# ---- inside of the rear wing's end plates: photo 84, the colours also seen in photo 12
E3=np.linalg.solve(np.array([[1889,463,1],[1776,766,1],[1508,610,1]],float),np.array([[-2.4537,.8224],[-2.42,.33],[-2.068,.60]]))
ep=lambda q: np.c_[q,np.ones(len(q))]@E3*1000
def epm(name,L,f=lambda q:q,step=4.,flip=False,lift=.35):
    L=MK.one(L); b=unary_union([g for _,g in L]).bounds
    for s in (1,-1):
        for i,(paint,g) in enumerate(L):
            if flip and s>0: g=affinity.affine_transform(g,[-1,0,0,1,b[0]+b[2],0])
            add(f"{name}{' '+str(i+1) if len(L)>1 else ''} {'L' if s>0 else 'R'}",apply(g,lambda q: ep(f(q)),step),'plane',['Rear wing endplate'],paint,'marks',side=0,lift=(.35 if step>1 else .6)+.05*i,simp=.02,frame=[[0,0,0],[1,0,0],[0,0,1],[0,s,0]])
epm('Organics panel',[('White',Polygon(P("1603.7,622 1863,514 1855.6,518.6 1600,633"))),('Blue',Polygon(P("1734,470 1875,483 1864,511 1604.5,619.5"))),('Bull red',Polygon(P("1600,633 1856,522 1796.8,668")))])
tl=lambda a,b,c: warp([(0,0),(1,0),(0,1)],[a,b,c],'affine')
def word(font,t,**k): g=MK.text(font,t,**k); x0,y0,x1,y1=g.bounds; return affinity.affine_transform(g,[1/(x1-x0),0,0,1/(y1-y0),-x0/(x1-x0),-y0/(y1-y0)])
epm('Organics word',[('White',word('GOTHIC.TTF','ORGANICS',bold=.03))],tl((1686,547),(1845,478),(1694,570)),.02,True)
epm('by Red Bull',[('White',word('arialbd.ttf','by Red Bull'))],tl((1793,531),(1847,506),(1796,541)),.02,True)
epm('simply',[('Pink dim',word('segoescb.ttf','simply'))],tl((1688,575),(1775,590),(1684,593)),.02,True)
epm('COLA',[('White',word('GOTHICB.TTF','COLA'))],tl((1673,606),(1765,618),(1668,642)),.02,True)
wl=[('White',unary_union([affinity.affine_transform(word('arialbi.ttf','WINGS'),[.62,0,0,.30,.16,.22]),affinity.affine_transform(word('arialbi.ttf','LIFE'),[.36,0,0,.30,.25,.58]),MK.stroke([(.02,.40),(.16,.34)],.05),MK.stroke([(.78,.30),(1.0,.40)],.05),MK.stroke([(.74,.44),(.95,.50)],.05),MK.stroke([(.12,.95),(.82,1.06)],.035),MK.ell(.44,.08,.07,.07)])),('Bull red',MK.stroke([(.40,.30),(.36,.86)],.045))]
epm('Wings for Life',wl,tl((1690,686),(1782,692),(1686,730)),.02,True)
# ---- round signs, read from the side: E on the shoulder, seen half in photos 10, 48 and 58
def flat(name,L,x,y,s,left,on,group='marks'):
    k=1 if left else -1
    lay2(name,MK.norm(L) if False else L,lambda q: np.stack([x-k*s*q[:,0],y+k*s*q[:,1]],1),'top',on,None,.02,group)
eg=MK.M['e']; b=unary_union([g for _,g in eg]).bounds; ew=b[2]-b[0]; EC=((b[0]+b[2])/2,(b[1]+b[3])/2)
for k,s in (('L',1),('R',-1)): flat('E sign '+k,[(p,affinity.translate(g,-EC[0],-EC[1])) for p,g in eg],-437.,s*279.5,116./ew,s>0,['Sidepod and shoulder','Engine cover'])
pj=[('White',affinity.scale(MK.text('arialbd.ttf','PEPE JEANS',track=30),1,1,origin=(0,0)))]; b=pj[0][1].bounds; ps=203./(b[2]-b[0])
for k,s in (('L',1),('R',-1)): ontop('PEPE JEANS '+k,pj,647.,ps,front=False,y0=s*548.5,on=SIDE)
# ---- the team's oval on the nose, photo 20
ov=[('White',MK.ell(924.9,1122.3,30.4,8.6)),('Navy',MK.ell(924.9,1122.3,28.9,7.3))]
fitw=lambda font,t,x0,y0,x1,y1,**k: MK.fit(MK.text(font,t,**k),x0,y0,x1,y1)
rb=MK.norm(MK.M['redbull']); ov+=[('Bull red',MK.fit(rb[0][1],905.6,1117.6,927.3,1122.6))]
bb=[(p,g) for p,g in BU]; x0,y0,x1,y1=unary_union([g for _,g in bb]).bounds; ov+=[(p,affinity.affine_transform(g,[15.6/(x1-x0),0,0,5.4/(y1-y0),928.6-x0*15.6/(x1-x0),1117.3-y0*5.4/(y1-y0)])) for p,g in bb]
ov+=[('White',fitw('GOTHICB.TTF','RACING',905.8,1123.7,945.2,1126.4,track=260)),('White dim',fitw('arialbd.ttf','FORMULA ONE TEAM',906.2,1127.3,944.8,1128.6,track=60))]
place('Racing oval',ov,None,'n20',['Nose','Nose tip'],both=False,px=True,flipright=False)
# ---- the panel with the cooling louvres is bare carbon
add('Louvre panel',Polygon([(-497,660),(-764,660),(-764,740),(-497,740)]).buffer(-6).buffer(6),'side',SIDE,'Carbon satin','paint',side=1,lift=.12,mirror=True)
MAT.update({'Nose tip':'Carbon wing','Airbox mouth':'Yellow','Airbox underside':'Yellow','Roll hoop strut':'Yellow','Rear deck':'Yellow'})

# ---- nose tip: four round fixing recesses, photo 12
for i,(x,y,z) in enumerate(((3005,51.5,235.4),(3132,56.5,169.4))):
    for s in (1,-1): add(f"Nose tip recess {i+1} {'L' if s>0 else 'R'}",MK.ell(s*y,x*.7660-z*.6428,7.6,7.6),'plane',['Nose tip','Nose'],'Black ink','paint',side=0,lift=.15,simp=.02,frame=[[1.607,0,1.915],[0,1,0],[.7660,0,-.6428],[-.6428,0,-.7660]])
# ---- blank panel behind the louvres and the fasteners of both, photo 48
add('Blank panel joint',Polygon([(-765,635),(-953,635),(-953,728),(-765,728)]).buffer(-8).buffer(8).exterior.buffer(.6),'side',SIDE,'Seam','paint',side=1,lift=.12,mirror=True)
SCREWS.append(dict(name='Louvre screws',on=['Sidepod and shoulder'],side=1,mirror=True,r=3.4,frame=[[-.7,50.,.69],[-1,0,0],[0,0,-1],[0,-1,0],49.45],at=[[-(x+700.),-(z-690.)] for x,z in ((-491,741),(-626,747),(-737,747),(-501,652),(-625,650),(-763,631),(-912,714))]))

# ---- the paint ends below the names: lower sidepod, tail and chassis side are bare carbon; edge traced on photos 10 and 48
# (the piece of the chassis edge behind the front tyre is hidden in every photo and simply continued)
place('Bare carbon pod',[('Carbon satin',Polygon(P("1841,1186 1936,1216 2023,1234 2110,1241 2232,1244 2514,1247 2546,1238 2579,1216 2618,1173 2692,1192 2722,1171 2753,1162 2805,1159 2883,1163 2961,1190 3100,1215 3100,1500 1470,1500 1470,1103 1702,1099 1763,1142")).buffer(-5).buffer(10).buffer(-5))],None,'n10',['Sidepod and shoulder','Engine cover'],px=True,flipright=False,group='paint',lift=.10)
place('Bare carbon chassis',[('Carbon satin',Polygon(P("1839,1080 1736,1080 1578,1080 1421,1092 1239,1118 1079,1160 999,1190 999,1500 1839,1500")))],None,'n48',['Survival cell'],px=True,flipright=False,group='paint',lift=.10)
