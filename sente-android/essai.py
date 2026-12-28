import json,subprocess,time,urllib.request,websocket
sh=lambda *a:subprocess.run(["adb",*a],capture_output=True,text=True).stdout
pid=sh("shell","pidof","fr.seb.sente").strip();print("pid",pid)
sh("forward","tcp:9222","localabstract:webview_devtools_remote_"+pid)
p=[x for x in json.load(urllib.request.urlopen("http://127.0.0.1:9222/json")) if x["type"]=="page"][0]
w=websocket.create_connection(p["webSocketDebuggerUrl"],timeout=60,suppress_origin=True);n=0
def ev(e):
    global n
    n+=1;w.send(json.dumps(dict(id=n,method="Runtime.evaluate",params=dict(expression=e,awaitPromise=True,returnByValue=True))))
    while 1:
        r=json.loads(w.recv())
        if r.get("id")==n:r=r["result"];return r["result"].get("value",r.get("exceptionDetails",{}).get("exception",{}).get("description"))
def photo(i):open(f"resultats/{i}.png","wb").write(subprocess.run(["adb","exec-out","screencap","-p"],capture_output=True).stdout)
def attend(e,s=90):
    t=time.time()
    while time.time()-t<s:
        if ev(e):return True
        time.sleep(1)
    return False
def pas(la,lo):sh("emu","geo","fix",f"{lo:.6f}",f"{la:.6f}")
print("ua",ev("navigator.userAgent"));print("natif",ev("!!N"),"moi",ev("JSON.stringify(moi)"),"gps",ev("gpsErr"),"webgl",ev("!!M"))
print("sw",ev("!!navigator.serviceWorker?.controller"),"stockage",ev("ecrit('x',1)"))
ev("$('calc').click()");print("boucle",attend("!!T"),ev("T&&JSON.stringify([T.nom,T.cum.at(-1),T.sol])"),ev("$('toast').textContent"))
attend("T.verif!=='cours'",60);print("prives",ev("T.verif"),ev("T.dout.length"),"meteo",ev("$('fmeteo').textContent"));time.sleep(6);photo(2)
ev("$('hors').click()");attend("!$('hors').disabled",120);print("hors",ev("$('toast').textContent"))
ev("(()=>{window.__v=[];const a=avise;avise=(t,x)=>{__v.push(t+' | '+x);a(t,x)}})()")
ev("$('essai').click()");time.sleep(30);photo(3);print("essai",ev("S.prog"),ev("JSON.stringify(__v)"))
print("notif",[l.strip() for l in sh("shell","dumpsys","notification","--noredact").splitlines() if "android.title" in l or "android.text=" in l][:6])
sh("shell","input","keyevent","26");a=ev("S.prog");time.sleep(25);b=ev("S.prog");print("ecran eteint",sh("shell","dumpsys","power").count("mWakefulness=Asleep")+sh("shell","dumpsys","power").count("mWakefulness=Dozing"),"avance",a,"->",b)
sh("shell","input","keyevent","224");sh("shell","wm","dismiss-keyguard");time.sleep(2);ev("$('fin').click()");time.sleep(2);ev("$('fx').click()")
# vraie sortie : on marche, écran éteint
ev("$('libre').click()");time.sleep(1);sh("shell","input","keyevent","26");time.sleep(1);d0=ev("S.pts.length")
for i in range(40):pas(47.2230+i*.0002,.7720);time.sleep(1)
print("marche ecran eteint, points",d0,"->",ev("S.pts.length"),"metres",ev("S.d"),"cache",ev("document.hidden"));print("service",sh("shell","dumpsys","activity","services","fr.seb.sente").count("isForeground=true"))
sh("shell","input","keyevent","224");sh("shell","wm","dismiss-keyguard");time.sleep(3);photo(4);ev("$('fin').click()");ev("$('fin').click()");time.sleep(2);print("fini",ev("T&&JSON.stringify([T.nom,T.cum.at(-1),T.dp])"));photo(5)
ev("$('gpx').click()");time.sleep(4);photo(6);print("gpx",sh("shell","ls","-la","/sdcard/Download"))
