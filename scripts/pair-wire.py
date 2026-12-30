#!/usr/bin/env python3
"""One segment from ~fed to ~pel over the blob wire, on the running
kinora-pair set. Needs: fleet up kinora-pair. Exit 0 when the bytes match."""
import hashlib, http.client, json, os, subprocess, sys, tempfile, time
H = os.path.expanduser("~")
K = os.path.dirname(os.path.abspath(__file__)) + "/hoon-test-kit/ship-cookie.sh"
SHIPS = {"fed": 8180, "pel": 8181}

def cookie(ship):
    with tempfile.TemporaryDirectory() as d:
        subprocess.run([K, f"{H}/fleet/piers/{ship}", f"http://localhost:{SHIPS[ship]}", d + "/jar"],
                       check=True, stdout=subprocess.DEVNULL)
        f = open(d + "/jar").read().split()
        i = next(i for i, x in enumerate(f) if x.startswith("urbauth-"))
        return f"{f[i]}={f[i+1]}"

def rq(ship, ck, method, path, body=None):
    c = http.client.HTTPConnection("127.0.0.1", SHIPS[ship], timeout=40)
    h = {"Cookie": ck}
    if isinstance(body, dict):
        body = json.dumps(body); h["Content-Type"] = "application/json"
    c.request(method, path, body, h); r = c.getresponse(); return r.status, r.read()

fed, pel = cookie("fed"), cookie("pel")
data = os.urandom(5 << 20)
s, o = rq("fed", fed, "PUT", "/~_~/blob", data); assert s in (200, 201), (s, o)
root = json.loads(o)["root"]
t = time.time()
s, g = rq("fed", fed, "POST", "/~_~/blob/grant", {"root": root, "peer": "~pel", "ttl": 60}); assert s in (200, 201), (s, g)
g = json.loads(g)
s, p = rq("pel", pel, "POST", "/~_~/blob/pull", {"peer": "~fed", "root": root, "grant_id": g["grant_id"], "ticket": g["ticket"], "len": len(data)})
assert s == 202, (s, p)
s, got = rq("pel", pel, "GET", f"/~_~/blob/pull/{json.loads(p)['id']}/stream?type=video/mp4")
ms = round((time.time() - t) * 1000)
ok = s == 200 and hashlib.sha256(got).digest() == hashlib.sha256(data).digest()
for ship, ck in (("fed", fed), ("pel", pel)): rq(ship, ck, "DELETE", f"/~_~/blob/{root}")
print(f"~fed to ~pel, 5 MiB: {'ok' if ok else 'FAILED'}, {ms} ms")
sys.exit(not ok)
