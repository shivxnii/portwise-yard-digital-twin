"""Click-through test of the phone app in headless Chrome with a shaky simulated hand.
Usage: npm run build && npx vite preview --port 4173 --host 127.0.0.1 &  then  python3 tests/ui_e2e.py  (needs: pip install playwright)."""
import asyncio, json, re
from playwright.async_api import async_playwright
INIT = r"""
(() => {
  // synthetic still phone: flat, facing north, 60 Hz; window.__push(dx,dy) makes a smooth push
  let t0 = performance.now(), ax = 0, ay = 0;
  window.__acc = [0,0];
  const emit = () => {
    const [x,y] = window.__acc;
    const ev = new Event('devicemotion'); ev.accelerationIncludingGravity={x:x,y:y,z:9.81}; ev.acceleration={x:x,y:y,z:0}; ev.rotationRate={alpha:0,beta:0,gamma:0}; ev.interval=16;
    window.dispatchEvent(ev);
    const o = new Event('deviceorientation'); o.alpha=0; o.beta=0; o.gamma=0; o.absolute=false; window.dispatchEvent(o);
  };
  setInterval(emit, 16);
  window.__push = (D, deg, T=1.2) => new Promise(res => { const s0 = performance.now(); const ux=Math.sin(deg*Math.PI/180), uy=Math.cos(deg*Math.PI/180);
    const iv = setInterval(() => { const u=(performance.now()-s0)/1000/T; if(u>=1){window.__acc=[0,0];clearInterval(iv);setTimeout(res,1700);return;} const a=(D/(T*T))*(60*u-180*u*u+120*u**3); window.__acc=[a*ux,a*uy]; }, 8); });
})();
""".replace("const [x,y] = window.__acc;", "const nz=(window.__noise||0); const [x0,y0] = window.__acc; const x=x0+(Math.random()-.5)*2*nz, y=y0+(Math.random()-.5)*2*nz;")
S="/tmp/"; fails=[]
def chk(name, ok, extra=""):
    print(("PASS " if ok else "FAIL ")+name, extra)
    if not ok: fails.append(name)
async def area(pg): return json.loads(await pg.evaluate("localStorage.getItem('imu-tracker.area.v1')") or '{"corners":[],"marks":[]}')
async def tap(pg, box, fx, fy): await pg.mouse.click(box["x"]+box["width"]*fx, box["y"]+box["height"]*fy); await pg.wait_for_timeout(250)
async def btn(pg, name): await pg.get_by_role("button", name=name).click(); await pg.wait_for_timeout(250)
async def run(way, noise):
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await b.new_context(ignore_https_errors=True, viewport={"width":390,"height":844}, device_scale_factor=2, is_mobile=True, has_touch=True, user_agent="Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36")
        pg = await ctx.new_page(); await pg.add_init_script(INIT)
        errs=[]; pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: errs.append(m.text) if m.type=="error" else None)
        await pg.goto("https://127.0.0.1:4173/#phone"); await pg.wait_for_timeout(1000)
        await pg.evaluate(f"window.__noise={noise}"); tag=f"[{way}, shake {noise}] "
        await pg.screenshot(path=S+"n1_welcome.png")
        if way=="Direction only": await btn(pg, "Other ways to track"); await btn(pg, re.compile("Direction only"))
        else: await btn(pg, "Start tracking")
        await pg.wait_for_timeout(5200)
        await pg.screenshot(path=S+"n2_ask.png")
        chk(tag+"shows the guided first step 'Mark corner 1 of 4'", await pg.get_by_text("Mark corner 1 of 4").count()==1)
        if way=="Direction only":
            box = await pg.locator("canvas.a-canvas").bounding_box()
            for k,(fx,fy) in enumerate([(.3,.7),(.7,.7),(.7,.3),(.3,.3)]):
                box = await pg.locator('canvas.a-canvas').bounding_box(); await tap(pg,box,fx,fy)  # not in hand mode: moves the dot
                await btn(pg, f"Mark corner {k+1} here")
            chk(tag+"4 corners via tap-to-place-me + Mark here", len((await area(pg))["corners"])==4)
            for i,(fx,fy) in enumerate([(.5,.5),(.4,.6)]):
                box = await pg.locator('canvas.a-canvas').bounding_box(); await tap(pg,box,fx,fy); await btn(pg, f"Save spot M{i+1} here")
            chk(tag+"2 spots saved", len((await area(pg))["marks"])==2)
        else:
            await btn(pg, "Mark corner 1 here")
            chk(tag+"corner 1 saved with the main button", len((await area(pg))["corners"])==1)
            chk(tag+"step now says corner 2 of 4", await pg.get_by_text("Mark corner 2 of 4").count()==1)
            await pg.evaluate("window.__push(0.8,90)"); await btn(pg, "Mark corner 2 here")
            await pg.evaluate("window.__push(0.6,0)"); await btn(pg, "Mark corner 3 here")
            await btn(pg, "Tap map"); box = await pg.locator("canvas.a-canvas").bounding_box(); await tap(pg,box,.25,.30)
            a=await area(pg); chk(tag+"4 corners (3 phone + 1 by hand)", len(a["corners"])==4, str([(round(c["x"]),round(c["y"])) for c in a["corners"]]))
            chk(tag+"hand corner flagged", len(a["corners"])==4 and a["corners"][-1]["acc"]["source"]=="placed by hand")
            await pg.screenshot(path=S+"n4_corners.png")
            for i in (1,2,3):
                await pg.evaluate("window.__push(0.15,%d)"%(90*i)); await btn(pg, f"Save spot M{i} here")
                chk(tag+f"spot M{i} saved", len((await area(pg))["marks"])==i)
            await btn(pg, "Tap map"); await tap(pg,box,.5,.5)
            chk(tag+"spot M4 placed by tapping map", len((await area(pg))["marks"])==4)
        await pg.screenshot(path=S+"n5_measure.png", full_page=False)
        await btn(pg, "More"); await pg.screenshot(path=S+"n6_settings2.png")
        await btn(pg, "Check movement and sensors"); await pg.wait_for_timeout(300)
        if way != "Direction only":
            await pg.evaluate("window.__push(0.3,90,1.0)"); await pg.wait_for_timeout(300)
            txt = await pg.evaluate("document.querySelector('.a-sheet').innerText")
            chk(tag+"Movement check shows the push", "Last push" in txt and "none yet" not in txt, re.sub(r"\s+"," ",txt[txt.find("Movement check"):][:160]))
        await pg.screenshot(path=S+"n7_tools.png")
        chk(tag+"no page errors", not errs, "; ".join(errs[:3]))
        await b.close()
async def main():
    await run("Direction only", 0.35); await run("Motion sensors", 0.35)
asyncio.run(main()); print("FAILED:", fails if fails else "none")
