# Génère des données OSM synthétiques + une "photo" de carte CO en perspective.
import json, math, random
from PIL import Image, ImageDraw
lat0, lon0 = 47.2525, 0.3950
kx = 111320*math.cos(math.radians(lat0)); ky = 110574
def ll(x,y): return (lat0 + y/ky, lon0 + x/kx)
random.seed(1)
els=[]
def way(tags, pts): els.append({"type":"way","id":len(els)+1,"tags":tags,"geometry":[{"lat":ll(x,y)[0],"lon":ll(x,y)[1]} for x,y in pts]})
# forêt et champs
F=[(-2000,-1500),(2000,-1500),(2000,1500),(-2000,1500),(-2000,-1500)]
way({"landuse":"forest"},F)
fields=[[(-1800,-1300),(-900,-1300),(-900,-600),(-1800,-600),(-1800,-1300)],[(500,300),(1500,300),(1500,1200),(500,1200),(500,300)]]
for f in fields: way({"landuse":"farmland"},f)
# chemins : quadrillage tous les 500 m
paths=[]
for x in range(-1500,2000,1000): paths.append([(x,-1500),(x,1500)])
for y in range(-1000,1500,1000): paths.append([(-2000,y),(2000,y)])
for p in paths: way({"highway":"track"},p)
# rivière avec un pont (route x=500 la franchit)
river=[(-2000,250),(2000,250)]
way({"waterway":"river"},river)
way({"building":"yes"},[(100,-300),(300,-300),(300,-150),(100,-150),(100,-300)])
json.dump({"elements":els},open('fixtures/osm.json','w'))
# postes
ZONE=(-1100,-300,550,1150)  # zone interdite (x0,x1,y0,y1)
def inzone(x,y,m=80): return ZONE[0]-m<x<ZONE[1]+m and ZONE[2]-m<y<ZONE[3]+m
ctl=[]
while len(ctl)<29:
    x,y=random.uniform(-1800,1800),random.uniform(-1300,1300)
    if not inzone(x,y) and abs(y+1000)>60: ctl.append((x,y))
start=(0,-1400)
json.dump({"ctl":ctl,"start":start},open('fixtures/truth.json','w'))
# photo : homographie XY -> px (perspective légère)
W,Hh=3000,2200
def H(x,y):
    u=(x+2100)/4200; v=(1500-y)/3000   # 0..1
    # perspective : le haut est plus étroit
    s=1-0.12*(1-v)
    px=W*(0.5+(u-0.5)*s)+40*v; py=Hh*(0.04+0.92*(v*(0.9+0.1*v)))
    return (px,py)
im=Image.new('RGB',(W,Hh),'#ffffff'); d=ImageDraw.Draw(im)
def poly(pts,fill): d.polygon([H(*p) for p in pts],fill=fill)
for f in fields: poly(f,'#ffdd66')
for p in paths: d.line([H(*q) for q in [(p[0][0]+(p[1][0]-p[0][0])*t/50,p[0][1]+(p[1][1]-p[0][1])*t/50) for t in range(51)]],fill='#000000',width=5)
d.line([H(*q) for q in [(-2000+4000*t/50,250) for t in range(51)]],fill='#3399ff',width=10)
poly([(100,-300),(300,-300),(300,-150),(100,-150)],'#333333')
# interdits en violet : zone hachurée + route interdite (sur le chemin y=-1000, de x=-500 à 1500)
for k in range(0,200):
    x=ZONE[0]+(ZONE[1]-ZONE[0])*k/200
    d.line([H(x,ZONE[2]),H(x,ZONE[3])],fill='#c03cb4',width=2) if k%2==0 else None
d.line([H(*q) for q in [(ZONE[0],ZONE[2]),(ZONE[1],ZONE[2]),(ZONE[1],ZONE[3]),(ZONE[0],ZONE[3]),(ZONE[0],ZONE[2])]],fill='#c03cb4',width=4)
d.line([H(-500+2000*t/50,-1000) for t in range(51)],fill='#c03cb4',width=7)
for (x,y) in ctl:
    px,py=H(x,y); d.ellipse([px-18,py-18,px+18,py+18],outline='#d63aff',width=5)
px,py=H(*start); d.polygon([(px,py-25),(px+22,py+14),(px-22,py+14)],outline='#d63aff',width=5)
im.save('fixtures/photo.jpg',quality=90)
# points de calage : croisements de chemins
cal=[(-1500,-1000),(1500,-1000),(1500,1000),(-1500,1000),(500,0)]
json.dump({"cal":[{"px":H(x,y),"ll":ll(x,y)} for x,y in cal],"ctlpx":[H(x,y) for x,y in ctl],"ctlll":[ll(x,y) for x,y in ctl],"startpx":H(*start),"zone":ZONE,"origin":[lat0,lon0]},open('fixtures/pairs.json','w'))
print('ok', len(els))
