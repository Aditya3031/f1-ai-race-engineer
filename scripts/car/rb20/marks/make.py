# writes livery.json from the traced art
import json,sys
from px import *
OUT=sys.argv[1]; AREAS=[]
def geoms(g): return [p for p in (g.geoms if hasattr(g,'geoms') else [g]) if p.geom_type=='Polygon' and not p.is_empty]
def add(name,g,space,on,paint,group='paint',side=1,lift=.25,mirror=False,simp=.06,**k):
    g=g.simplify(simp); r=[[(round(x,2),round(y,2)) for x,y in list(q.coords)[:-1]] for p in geoms(g) for q in [p.exterior]+list(p.interiors)]
    assert r,name; AREAS.append(dict(name=name,paint=paint,group=group,space=space,on=on,side=side,lift=lift,mirror=mirror,**k,rings=r))
NOSE=['Nose','Nose tip','Survival cell']; COVER=['Engine cover','Roll hoop cover']
def gap(g,*xs,w=1.7): 
    for x in xs: g=g.difference(box(x-w,-2000,x+w,2000))
    return g
SEAMS=dict(joint=1838.,seam=2478.,cover=-429.)
import nose_art as na
lim=box(1800,0,3200,333)
add('Nose yellow',gap(na.yellow.intersection(lim),2478,1838),'wrap',NOSE,'Yellow',mirror=True)
add('Nose bull',gap(na.red.intersection(lim),2478,1838),'wrap',NOSE,'Bull red',mirror=True)
import cover_art as ca
red,yel=ca.red,ca.yellow; print('cover',red.bounds,yel.bounds)
add('Cover bull',gap(red,-429),'wrap',COVER,'Bull red',mirror=True)
add('Cover yellow',gap(yel,-429).intersection(box(-3000,0,-429,900)),'wrap',['Engine cover'],'Yellow',mirror=True)
MAT={'Roll hoop cover':'Yellow','Nose tip':'Paint'}
import os; SCREWS=[]
if os.path.exists('marks_placed.py'): exec(open('marks_placed.py').read())
json.dump(dict(about='Red Bull RB20, Austria 2024, car 1. Outlines in millimetres; see livery.py',materials=MAT,screws=SCREWS,areas=AREAS),open(OUT,'w'),separators=(',',':')); print(len(AREAS),'areas',os.path.getsize(OUT)//1024,'KB')
