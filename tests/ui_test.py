import json, subprocess, time, sys, os, shutil, threading, http.server, socketserver, functools
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(ROOT, "site")
OUT = os.path.join(ROOT, "tests", "shots"); os.makedirs(OUT, exist_ok=True)

class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
def serve(dirpath, port):
    h = functools.partial(Q, directory=dirpath)
    socketserver.TCPServer.allow_reuse_address = True
    s = socketserver.TCPServer(("127.0.0.1", port), h)
    threading.Thread(target=s.serve_forever, daemon=True).start(); return s

OVERPASS = {"elements":[
 {"type":"way","tags":{"highway":"secondary","name":"East Animas Road","ref":"CR 250"},
  "geometry":[{"lat":37.2753,"lon":-107.8815},{"lat":37.2753,"lon":-107.8785}]},
 {"type":"way","tags":{"highway":"footway","name":"Riverside Trail"},
  "geometry":[{"lat":37.2752,"lon":-107.8815},{"lat":37.2752,"lon":-107.8785}]},
 {"type":"way","tags":{"highway":"residential"},
  "geometry":[{"lat":37.2753,"lon":-107.8802},{"lat":37.2753,"lon":-107.8800}]}]}

results=[]
import socket
def free_port():
    with socket.socket() as so:
        so.bind(("127.0.0.1",0)); return so.getsockname()[1]
P1, P2 = free_port(), free_port()
def check(name, cond):
    results.append((name,bool(cond))); print(("PASS " if cond else "FAIL ")+name)

def common_routes(ctx, overpass_calls):
    ctx.route("**/tile.openstreetmap.org/**", lambda r: r.abort())
    def op(route):
        overpass_calls.append(route.request.url)
        route.fulfill(status=200, content_type="application/json", body=json.dumps(OVERPASS))
    ctx.route("**/overpass-api.de/**", op)

def run_flow(page, label):
    page.click("#btn-report")
    page.wait_for_selector("#road-line b", timeout=5000)
    road = page.inner_text("#road-line b")
    check(label+": nearest road found, trail skipped", road == "East Animas Road (CR 250)")
    page.screenshot(path=f"{OUT}/{label}-2-place.png")
    page.click("#btn-confirm")
    page.click("button.opt:has-text('Pothole')")
    check(label+": severity screen shows chosen defect", page.inner_text("#sev-defect")=="Pothole")
    check(label+": submit disabled until severity chosen", page.is_disabled("#btn-submit"))
    page.click("button.sev:has-text('Moderate')")
    check(label+": submit enabled after severity", not page.is_disabled("#btn-submit"))
    page.screenshot(path=f"{OUT}/{label}-4-severity.png")
    return road

with sync_playwright() as p:
    br = p.chromium.launch()
    # ---------------- DEMO MODE ----------------
    s1 = serve(SITE, P1)
    ctx = br.new_context(viewport={"width":390,"height":844}); calls=[]; common_routes(ctx, calls)
    page = ctx.new_page(); errs=[]
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.on("console", lambda m: errs.append(m.text) if m.type=="error" and "ERR_FAILED" not in m.text and "net::" not in m.text else None)
    page.goto(f"http://127.0.0.1:{P1}/index.html"); page.wait_for_selector(".leaflet-container")
    check("demo: banner says demo mode", "Demo mode" in page.inner_text("#banner"))
    check("demo: starts with 0 reports", "0 reports" in page.inner_text("#count"))
    page.screenshot(path=f"{OUT}/demo-1-home.png")
    run_flow(page, "demo")
    # invalid contact blocks submit
    page.click("#contact-details summary"); page.fill("#c-contact", "not a contact")
    page.click("#btn-submit")
    check("demo: bad contact rejected with message", "valid email" in page.inner_text("#submit-msg"))
    page.fill("#c-contact", "jake@example.com"); page.fill("#c-name","Jake")
    page.click("#btn-submit"); page.wait_for_selector("#screen-done:not([hidden])")
    check("demo: done screen lists defect/severity/road",
          page.inner_text("#d-defect")=="Pothole" and page.inner_text("#d-sev")=="Moderate" and "CR 250" in page.inner_text("#d-road"))
    check("demo: done screen says contact stays private", "contact info stays private" in page.inner_text("#done-lead"))
    page.screenshot(path=f"{OUT}/demo-5-done.png")
    page.click("#btn-home")
    check("demo: pin now on map", page.locator(".rw-pin").count()==1)
    check("demo: count updated", "1 report on the map" in page.inner_text("#count"))
    stored = json.loads(page.evaluate("localStorage.getItem('rw_demo_reports_v1')"))
    check("demo: stored row has no contact info", len(stored)==1 and "contact" not in stored[0] and "contact_name" not in stored[0])
    check("demo: stored defect/severity/road", stored[0]["defect"]=="pothole" and stored[0]["severity"]=="moderate" and stored[0]["road_name"]=="East Animas Road (CR 250)")
    page.locator(".rw-pin").first.click(); page.wait_for_selector(".rw-pop")
    pop = page.inner_text(".rw-pop")
    check("demo: popup shows defect, severity, status, road", all(x in pop for x in ["Pothole","Moderate","Reported","CR 250"]))
    page.screenshot(path=f"{OUT}/demo-6-popup.png")
    # persistence
    page.reload(); page.wait_for_selector(".leaflet-container")
    page.wait_for_function("document.querySelectorAll('.rw-pin').length>=1")
    check("demo: pin survives reload", page.locator(".rw-pin").count()==1)
    # throttle: immediate second submit blocked
    page.click("#btn-report"); page.click("#btn-confirm"); page.click("button.opt:has-text('Cracking')")
    page.click("button.sev:has-text('Minor')"); page.click("#btn-submit")
    check("demo: quick repeat submit is throttled", "wait a few seconds" in page.inner_text("#submit-msg"))
    # honeypot: bot fills hidden field => no row stored
    page.evaluate("localStorage.removeItem('rw_submits')")
    page.evaluate("document.querySelector('#hp-website').value='spam'")
    before = len(json.loads(page.evaluate("localStorage.getItem('rw_demo_reports_v1')")))
    page.click("#btn-submit")
    after = len(json.loads(page.evaluate("localStorage.getItem('rw_demo_reports_v1')")))
    check("demo: honeypot submission stores nothing", before==after)
    # out of bounds: drag the map far away
    page.goto(f"http://127.0.0.1:{P1}/index.html"); page.wait_for_selector(".leaflet-container"); page.click("#btn-report")
    box = page.locator("#map").bounding_box()
    for _ in range(6):
        page.mouse.move(box["x"]+40, box["y"]+300); page.mouse.down()
        page.mouse.move(box["x"]+360, box["y"]+300, steps=8); page.mouse.up()
    page.wait_for_timeout(1200)
    msg = page.inner_text("#place-msg"); dis = page.is_disabled("#btn-confirm")
    check("demo: pin outside county blocks confirm", dis and "outside La Plata County" in msg)
    page.screenshot(path=f"{OUT}/demo-7-outside.png")
    check("demo: no JS errors", not errs)
    if errs: print("   errors:", errs[:3])
    ctx.close(); s1.shutdown()

    # ---------------- LIVE MODE (mocked Supabase) ----------------
    import tempfile
    live = os.path.join(tempfile.mkdtemp(), "site-live")
    shutil.rmtree(live, ignore_errors=True); shutil.copytree(SITE, live)
    open(live+"/js/config.js","w").write('window.RW_CONFIG={SUPABASE_URL:"https://fake-project.supabase.co",SUPABASE_ANON_KEY:"fake-anon-key"};')
    s2 = serve(live, P2)
    ctx = br.new_context(viewport={"width":390,"height":844}); calls=[]; common_routes(ctx, calls)
    seen = {"list":0,"submit":None,"headers":None}
    existing=[{"id":"11111111-1111-1111-1111-111111111111","created_at":"2026-11-20T18:00:00Z","lat":37.2753,"lng":-107.8801,"defect":"washout","severity":"dangerous","road_name":"East Animas Road (CR 250)","status":"reviewed"}]
    def sb(route):
        req=route.request; url=req.url
        cors={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"*"}
        if req.method=="OPTIONS": return route.fulfill(status=204, headers=cors)
        if url.endswith("/rpc/public_reports"):
            seen["list"]+=1; return route.fulfill(status=200, content_type="application/json", headers=cors, body=json.dumps(existing))
        if url.endswith("/rpc/submit_report"):
            seen["submit"]=req.post_data_json; seen["headers"]=req.headers
            return route.fulfill(status=200, content_type="application/json", headers=cors, body=json.dumps("22222222-2222-2222-2222-222222222222"))
        route.fulfill(status=404, headers=cors, body="{}")
    ctx.route("https://fake-project.supabase.co/**", sb)
    page = ctx.new_page(); errs=[]
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(f"http://127.0.0.1:{P2}/index.html"); page.wait_for_selector(".leaflet-container")
    page.wait_for_function("document.querySelectorAll('.rw-pin').length>=1")
    check("live: no demo banner", page.is_hidden("#banner"))
    check("live: existing public pin loaded from public_reports()", page.locator(".rw-pin").count()==1 and seen["list"]==1)
    page.locator(".rw-pin").first.click(); page.wait_for_selector(".rw-pop")
    check("live: existing pin popup shows status Under review", "Under review" in page.inner_text(".rw-pop"))
    page.keyboard.press("Escape")
    run_flow(page, "live")
    page.click("#contact-details summary"); page.fill("#c-name","Jake H"); page.fill("#c-contact","(970) 555-0100")
    page.click("#btn-submit"); page.wait_for_selector("#screen-done:not([hidden])")
    sub = seen["submit"]
    check("live: submit_report called with expected fields",
          sub and sub["p_defect"]=="pothole" and sub["p_severity"]=="moderate" and sub["p_road_name"]=="East Animas Road (CR 250)"
          and abs(sub["p_lat"]-37.2753)<0.01 and abs(sub["p_lng"]+107.88)<0.05)
    check("live: contact sent to server privately", sub and sub["p_contact"]=="(970) 555-0100" and sub["p_contact_name"]=="Jake H")
    page.click("#btn-home")
    check("live: new pin added next to existing one", page.locator(".rw-pin").count()==2)
    check("live: no JS errors", not errs)
    if errs: print("   errors:", errs[:3])

    # server rate-limit message path
    ctx2 = br.new_context(viewport={"width":390,"height":844}); c2=[]; common_routes(ctx2, c2)
    def sb2(route):
        req=route.request; url=req.url
        cors={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"*"}
        if req.method=="OPTIONS": return route.fulfill(status=204, headers=cors)
        if url.endswith("/rpc/public_reports"): return route.fulfill(status=200, content_type="application/json", headers=cors, body="[]")
        if url.endswith("/rpc/submit_report"): return route.fulfill(status=400, content_type="application/json", headers=cors, body=json.dumps({"code":"P0001","message":"rate_limit","details":None,"hint":None}))
        route.fulfill(status=404, headers=cors, body="{}")
    ctx2.route("https://fake-project.supabase.co/**", sb2)
    pg = ctx2.new_page(); pg.goto(f"http://127.0.0.1:{P2}/index.html"); pg.wait_for_selector(".leaflet-container")
    pg.click("#btn-report"); pg.click("#btn-confirm"); pg.click("button.opt:has-text('Pothole')"); pg.click("button.sev:has-text('Minor')"); pg.click("#btn-submit")
    pg.wait_for_function("document.querySelector('#submit-msg').textContent.length>0")
    check("live: server rate limit shows friendly message", "Too many reports" in pg.inner_text("#submit-msg"))
    check("live: stays on severity screen after failure", pg.is_visible("#screen-severity") and not pg.is_disabled("#btn-submit"))
    # load failure banner
    ctx3 = br.new_context(viewport={"width":390,"height":844}); c3=[]; common_routes(ctx3, c3)
    ctx3.route("https://fake-project.supabase.co/**", lambda r: r.abort())
    p3 = ctx3.new_page(); p3.goto(f"http://127.0.0.1:{P2}/index.html"); p3.wait_for_selector(".leaflet-container")
    p3.wait_for_function("!document.querySelector('#banner').hidden")
    check("live: unreachable backend shows load-failure banner", "Couldn't load" in p3.inner_text("#banner"))
    s2.shutdown(); br.close()

bad=[n for n,c in results if not c]
print(f"\n{len(results)-len(bad)} passed, {len(bad)} failed")
sys.exit(1 if bad else 0)
