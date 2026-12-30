"""Orientation-mode switch + Settings (dark/light, units, persistence). Usage: preview on :4173, then python3 tests/ui_settings.py"""
import asyncio, re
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
""".replace("const [x,y] = window.__acc;", "const nz=(window.__noise||0); const [x0,y0] = window.__acc; const x=x0+(Math.random()-.5)*2*nz, y=y0+(Math.random()-.5)*2*nz; window.__gyro=window.__gyro||[0,0,0];")
INIT = INIT.replace("ev.rotationRate={alpha:0,beta:0,gamma:0};","ev.rotationRate={alpha:1.2,beta:-0.8,gamma:0.6};")
S="/tmp/"
async def btn(pg,name): await pg.get_by_role("button",name=name).click(); await pg.wait_for_timeout(300)
async def dlg(L,name):
    d = L.get_by_role("dialog"); await (d.get_by_role("button", name=name, exact=True) if name == "Restore defaults" else d.get_by_role("radio", name=name, exact=True).first).click(); await L.wait_for_timeout(300)
async def pos(L):
    t = await L.evaluate("document.body.innerText"); m = re.search(r"X\s+(-?[\d.]+)\s*(m|cm)\s*\n?\s*Y\s+(-?[\d.]+)\s*(m|cm)", t); return (float(m.group(1)), m.group(2), float(m.group(3)), m.group(4)) if m else None
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"]); errs=[]
        lap = await b.new_context(ignore_https_errors=True, viewport={"width":1672,"height":940})
        L = await lap.new_page(); L.on("pageerror", lambda e: errs.append("LAPTOP "+str(e)))
        await L.goto("https://127.0.0.1:4173/"); await L.wait_for_timeout(1200)
        # ---- settings on the homepage
        assert await L.evaluate("document.documentElement.dataset.theme") == "dark"
        await L.get_by_role("button", name="Settings").click(); await L.wait_for_timeout(400); await L.screenshot(path=S+"s1_panel_dark.png")
        await dlg(L, "Light"); assert await L.evaluate("document.documentElement.dataset.theme") == "light"; await L.wait_for_timeout(300); await L.screenshot(path=S+"s2_panel_light.png")
        await L.keyboard.press("Escape"); await L.wait_for_timeout(300); await L.screenshot(path=S+"s3_home_light.png", full_page=True)
        await L.reload(); await L.wait_for_timeout(900)
        assert await L.evaluate("document.documentElement.dataset.theme") == "light", "theme not remembered"
        await L.get_by_role("button", name=re.compile("Switch to dark")).click(); assert await L.evaluate("document.documentElement.dataset.theme") == "dark"
        await L.get_by_role("button", name=re.compile("Switch to light")).click()
        # ---- phone in Orientation mode, dashboard on the laptop
        await L.get_by_role("button", name="Open dashboard").first.click(); await L.wait_for_timeout(900)
        ph = await b.new_context(ignore_https_errors=True, viewport={"width":390,"height":844}, is_mobile=True, has_touch=True, user_agent="Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36")
        P = await ph.new_page(); await P.add_init_script(INIT); P.on("pageerror", lambda e: errs.append("PHONE "+str(e)))
        await P.goto("https://127.0.0.1:4173/#phone"); await P.wait_for_timeout(800); await P.evaluate("window.__noise=0.05")
        await btn(P, "Other ways to track"); await btn(P, re.compile("Direction only")); await P.wait_for_timeout(5200)
        pt = await P.evaluate("document.body.innerText"); assert "Direction only" in pt and "Follow my movement" in pt, pt[:300]
        await P.evaluate("window.__push(0.6,90)"); await L.wait_for_timeout(800)
        lt = await L.evaluate("document.body.innerText"); assert "Direction-only mode." in lt, "dashboard has no orientation warning"
        p0 = await pos(L); print("orientation, after push:", p0); await L.screenshot(path=S+"s4_dash_orient_light.png")
        # orientation is not remembered for next time
        assert await P.evaluate("localStorage.getItem('imu-tracker.way.v1')") in (None, "motion", "camera")
        # ---- switch to following the movement
        await btn(P, "Follow my movement"); await P.wait_for_timeout(5200)
        pt = await P.evaluate("document.body.innerText"); assert "Direction only: the dot stays" not in pt, "still in orientation mode"
        a = await pos(L); await P.evaluate("window.__push(0.5,90)"); await P.wait_for_timeout(300); await L.wait_for_timeout(800); b2 = await pos(L)
        print("motion mode, before/after 0.5 m push east:", a, b2); assert a and b2 and abs(b2[0]-a[0]) > 0.3, "marker did not follow"
        lt = await L.evaluate("document.body.innerText"); assert "Direction-only mode." not in lt
        await L.screenshot(path=S+"s5_dash_motion_light.png")
        # ---- units + dark again
        await L.get_by_role("button", name="Settings").click(); await dlg(L, "Centimetres"); await dlg(L, "Dark"); await dlg(L, "2D"); await L.wait_for_timeout(500)
        await L.keyboard.press("Escape"); await L.wait_for_timeout(500); p3 = await pos(L); print("cm view:", p3); assert p3 and p3[1] == "cm"
        await L.screenshot(path=S+"s6_dash_dark_cm.png")
        await L.get_by_role("button", name="Settings").click(); await dlg(L, "On"); await L.wait_for_timeout(300)   # compact (first On)
        assert await L.evaluate("document.documentElement.dataset.compact") == "1"
        await dlg(L, "Restore defaults"); assert await L.evaluate("document.documentElement.dataset.theme") == "dark" and await L.evaluate("document.documentElement.dataset.compact") == "0"
        print("errors:", errs[:5] or "none"); await b.close()
asyncio.run(main())
