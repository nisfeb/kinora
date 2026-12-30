"""Kinora spike: many small HLS segment blobs, one JIT peer-scoped grant each."""
import sys, os, shutil, subprocess, time, json, glob, hashlib, http.client, statistics as st
# LAB is a folder with bench/wire/live_two_ship_e2e.py and the piers base-zod and
# base-bus in piers/. S is where the run goes, and S/run is deleted first.
LAB=os.environ["VERE_LAB"]; S=os.environ["WIRE_CHECK_DIR"]
sys.path.insert(0, f"{LAB}/bench/wire")
import live_two_ship_e2e as e
e.BIN = sys.argv[1]; Z,B=28181,28182
W=f"{S}/run"; shutil.rmtree(W, ignore_errors=True); os.makedirs(W+"/seg")
subprocess.run(["ffmpeg","-v","error","-f","lavfi","-i","testsrc2=s=1920x1080:r=24","-f","lavfi","-i","sine=440",
 "-t","120","-c:v","libx264","-preset","ultrafast","-b:v","8M","-minrate","8M","-maxrate","8M","-bufsize","8M","-g","144","-sc_threshold","0","-pix_fmt","yuv420p",
 "-c:a","aac","-f","hls","-hls_time","6","-hls_playlist_type","vod","-hls_segment_type","fmp4",
 "-hls_segment_filename",W+"/seg/s%03d.m4s",W+"/seg/i.m3u8"],check=True)
segs=sorted(glob.glob(W+"/seg/*.m4s")); print("segments",len(segs),"avg MiB",round(sum(map(os.path.getsize,segs))/len(segs)/2**20,2))
for s in ("zod","bus"): shutil.copytree(f"{LAB}/piers/base-{s}",f"{W}/{s}",symlinks=True)
zc,bc=e.get_ship_code(f"{W}/zod","~zod"),e.get_ship_code(f"{W}/bus","~bus")
zp,zl,_=e.start_pier(f"{W}/zod",Z,"v.log"); bp,bl,_=e.start_pier(f"{W}/bus",B,"v.log")
try:
  ck={Z:e.eyre_login(Z,zc),B:e.eyre_login(B,bc)}
  def rq(p,m,u,b=None,j=False,auth=True):
    c=http.client.HTTPConnection("127.0.0.1",p,timeout=40); h={}
    if auth: h["Cookie"]=ck[p]
    if j: h["Content-Type"]="application/json"; b=json.dumps(b)
    c.request(m,u,b,h); r=c.getresponse(); d=r.read(); c.close(); return r.status,d
  def grant(root,peer="~bus",ttl=60):
    s,d=rq(Z,"POST","/~_~/blob/grant",{"root":root,"peer":peer,"ttl":ttl},True); assert s in(200,201),(s,d); return json.loads(d)
  def pull(g,ln,root):
    s,d=rq(B,"POST","/~_~/blob/pull",{"peer":"~zod","root":root,"grant_id":g["grant_id"],"ticket":g["ticket"],"len":ln},True)
    return s,json.loads(d)
  roots=[]; put=[]
  for f in segs:
    d=open(f,"rb").read(); t=time.time(); s,o=rq(Z,"PUT","/~_~/blob",d); put.append((time.time()-t)*1e3)
    assert s in(200,201),(s,o); roots.append((json.loads(o)["root"],len(d),hashlib.sha256(d).digest()))
  print("PUT ms p50/max",round(st.median(put)),round(max(put)))
  def fetch(i):
    r,l,h=roots[i]; t=time.time(); g=grant(r); a=time.time(); s,p=pull(g,l,r); assert s==202,(s,p)
    s,d=rq(B,"GET",f"/~_~/blob/pull/{p['id']}/stream?type=video/mp4"); ok=s==200 and hashlib.sha256(d).digest()==h
    return (a-t)*1e3,(time.time()-t)*1e3,ok,s
  R=[fetch(i) for i in [0]+[15]+list(range(1,15))]
  print("segment e2e ms first/seek/p50/max",*[round(x) for x in(R[0][1],R[1][1],st.median(r[1] for r in R),max(r[1] for r in R))],"grant p50",round(st.median(r[0] for r in R),1),"all bit-exact",all(r[2] for r in R))
  from concurrent.futures import ThreadPoolExecutor
  t=time.time(); 
  with ThreadPoolExecutor(4) as x: Q=list(x.map(fetch,range(16,20)))
  print("4 parallel prefetch ms",round((time.time()-t)*1e3),all(q[2] for q in Q))
  def outcome(g,r,l):
    s,p=pull(g,l,r)
    if s!=202: return s,p
    for _ in range(80):
      s,d=rq(B,"GET",f"/~_~/blob/pull/{p['id']}"); o=json.loads(d)
      if o.get("state") in("done","failed","cancelled"): return o["state"],o.get("err")
      time.sleep(.5)
    return "still",o.get("state")
  x=os.urandom(2**20*3); s,o=rq(Z,"PUT","/~_~/blob",x); r=json.loads(o)["root"]
  print("wrong-ship grant ->",outcome(grant(r,"~nec"),r,len(x)))
  g=grant(r); print("revoke ->",rq(Z,"DELETE",f"/~_~/blob/grant/{g['grant_id']}")[0],outcome(g,r,len(x)))
  g=grant(r,ttl=1); time.sleep(2); print("expired ->",outcome(g,r,len(x)))
  print("fresh grant ->",outcome(grant(r),r,len(x)))
  print("no cookie grant ->",rq(Z,"POST","/~_~/blob/grant",{"root":r},True,auth=False)[0])
  print("DELETE host/peer ->",rq(Z,"DELETE",f"/~_~/blob/{r}")[0],rq(B,"DELETE",f"/~_~/blob/{r}")[0],"then GET",rq(B,"GET",f"/~_~/blob/{r}")[0])
  n=0
  for i in range(1100):
    s,d=rq(Z,"POST","/~_~/blob/grant",{"root":roots[0][0],"peer":"~bus","ttl":15},True)
    if s not in(200,201): break
    n+=1
  print("live grants before refusal",n,s,d[:80])
  time.sleep(16); print("full table after expiry ->",outcome(grant(roots[0][0]),*roots[0][:2]))
finally:
  e.stop_pier(zp,zl); e.stop_pier(bp,bl)
