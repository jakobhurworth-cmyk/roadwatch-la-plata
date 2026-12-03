import json, base64, time, sys, shutil, threading, http.server, socketserver, functools
from playwright.sync_api import sync_playwright
def b64(o): return base64.urlsafe_b64encode(json.dumps(o).encode()).rstrip(b"=").decode()
jwt = b64({"alg":"HS256","typ":"JWT"})+"."+b64({"sub":"aaaa1111-0000-0000-0000-000000000000","role":"authenticated","exp":int(time.time())+3600})+".sig"
import os, socket, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIVE = os.path.join(tempfile.mkdtemp(), "site-live")
shutil.copytree(os.path.join(ROOT, "site"), LIVE)
open(os.path.join(LIVE, "js", "config.js"), "w").write('window.RW_CONFIG={SUPABASE_URL:"https://fake-project.supabase.co",SUPABASE_ANON_KEY:"fake-anon-key"};')
with socket.socket() as so:
    so.bind(("127.0.0.1",0)); PORT = so.getsockname()[1]
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
socketserver.TCPServer.allow_reuse_address = True
s=socketserver.TCPServer(("127.0.0.1",PORT), functools.partial(Q, directory=LIVE))
threading.Thread(target=s.serve_forever,daemon=True).start()
rows=[
 {"id":"r1","created_at":"2026-12-01T17:00:00Z","lat":37.2753,"lng":-107.8801,"defect":"pothole","severity":"moderate","road_name":"East Animas Road (CR 250)","status":"reported","hidden":False,"report_contacts":{"contact_name":"Jake","contact":"jake@example.com"}},
 {"id":"r2","created_at":"2026-12-02T17:00:00Z","lat":37.3,"lng":-107.9,"defect":"washout","severity":"dangerous","road_name":None,"status":"reported","hidden":False,"report_contacts":None}]
log=[]; res=[]
def check(n,c): res.append(c); print(("PASS " if c else "FAIL ")+n)
cors={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"*","access-control-expose-headers":"*"}
def sb(route):
    r=route.request; u=r.url
    if r.method=="OPTIONS": return route.fulfill(status=204,headers=cors)
    if "/auth/v1/token" in u:
        body=r.post_data_json; log.append(("login",body.get("email")))
        if body.get("password")!="good": return route.fulfill(status=400,content_type="application/json",headers=cors,body=json.dumps({"error":"invalid_grant","error_description":"Invalid login credentials"}))
        return route.fulfill(status=200,content_type="application/json",headers=cors,body=json.dumps({"access_token":jwt,"token_type":"bearer","expires_in":3600,"refresh_token":"rt","user":{"id":"aaaa1111-0000-0000-0000-000000000000","email":"admin@example.com","aud":"authenticated","app_metadata":{},"user_metadata":{},"created_at":"2026-01-01T00:00:00Z"}}))
    if "/auth/v1/logout" in u: return route.fulfill(status=204,headers=cors)
    if "/rest/v1/reports" in u:
        if r.method=="GET": log.append(("select",u)); return route.fulfill(status=200,content_type="application/json",headers=cors,body=json.dumps(rows))
        if r.method=="PATCH": log.append(("patch",r.post_data_json,u)); return route.fulfill(status=200,content_type="application/json",headers=cors,body=json.dumps([{"id":"r1"}]))
        if r.method=="DELETE": log.append(("delete",u)); return route.fulfill(status=200,content_type="application/json",headers=cors,body=json.dumps([{"id":"r2"}]))
    route.fulfill(status=404,headers=cors,body="{}")
with sync_playwright() as p:
    b=p.chromium.launch(); ctx=b.new_context(viewport={"width":1280,"height":800}); ctx.route("https://fake-project.supabase.co/**",sb)
    ctx.grant_permissions(["clipboard-read","clipboard-write"], origin=f"http://127.0.0.1:{PORT}")
    pg=ctx.new_page(); errs=[]; pg.on("pageerror",lambda e:errs.append(str(e)))
    pg.on("dialog", lambda d: d.accept())
    pg.goto(f"http://127.0.0.1:{PORT}/admin.html"); pg.wait_for_selector("#login:not([hidden])")
    check("admin: login form shown when signed out", pg.is_hidden("#panel"))
    pg.fill("#email","admin@example.com"); pg.fill("#password","bad"); pg.click("#login-form button")
    pg.wait_for_function("document.querySelector('#login-msg').textContent.length>0")
    check("admin: wrong password shows error", "Sign in failed" in pg.inner_text("#login-msg"))
    pg.fill("#password","good"); pg.click("#login-form button"); pg.wait_for_selector("#panel:not([hidden])")
    pg.wait_for_selector("#rows tr")
    check("admin: lists both reports", pg.locator("#rows tr").count()==2)
    check("admin: shows private contact", "jake@example.com" in pg.inner_text("#rows"))
    sel=[x for x in log if x[0]=="select"][0][1]
    check("admin: query never asks for ip_hash", "ip_hash" not in sel and "select=*" not in sel)
    pg.screenshot(path=os.path.join(ROOT,"tests","shots","admin.png"))
    pg.wait_for_timeout(300)
    pg.locator("#rows tr").first.locator("select").select_option("fixed")
    t0=time.time()
    while time.time()-t0<8 and not [x for x in log if x[0]=="patch"]: pg.wait_for_timeout(200)
    pat=[x for x in log if x[0]=="patch"]
    check("admin: status change sends patch", pat and pat[0][1]=={"status":"fixed"} and "id=eq.r1" in pat[0][2])
    pg.locator("#rows tr").first.locator("button:has-text('Hide')").click(); pg.wait_for_timeout(1200)
    pat=[x for x in log if x[0]=="patch"]
    check("admin: hide sends hidden=true", pat[-1][1]=={"hidden":True})
    pg.select_option("#f-hidden","visible")
    check("admin: filter hides hidden row", pg.locator("#rows tr").count()==1)
    pg.select_option("#f-hidden","all")
    pg.locator("#rows tr").nth(1).locator("button:has-text('Delete')").click(); pg.wait_for_timeout(1200)
    check("admin: delete sends delete and removes row", any(x[0]=="delete" for x in log) and pg.locator("#rows tr").count()==1)
    pg.click("#btn-csv"); pg.wait_for_timeout(300)
    clip=pg.evaluate("navigator.clipboard.readText()")
    check("admin: CSV copied with header and contact", clip.startswith("created_at,problem") and "jake@example.com" in clip)
    pg.click("#btn-signout"); pg.wait_for_selector("#login:not([hidden])")
    check("admin: sign out returns to login", True)
    check("admin: no JS errors", not errs)
    if errs: print(errs[:3])
    b.close()
s.shutdown(); sys.exit(0 if all(res) else 1)
