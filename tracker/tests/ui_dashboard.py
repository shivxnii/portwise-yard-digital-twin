"""Phone and laptop together in headless Chrome: the phone starts, marks corners and spots, the laptop monitor must show them.
Usage: npm run build && npx vite preview --port 4173 --host 127.0.0.1 &  then  python3 tests/ui_dashboard.py  (screenshots go to /tmp)."""
import asyncio, re, json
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
async def btn(pg,name): await pg.get_by_role("button",name=name).click(); await pg.wait_for_timeout(250)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        lap = await b.new_context(ignore_https_errors=True, viewport={"width":1672,"height":940})
        L = await lap.new_page(); errs=[]; L.on("pageerror", lambda e: errs.append("LAPTOP "+str(e))); L.on("console", lambda m: errs.append("LAPTOP "+m.text) if m.type=="error" else None)
        await L.goto("https://127.0.0.1:4173/"); await L.wait_for_timeout(1500)   # laptop root = homepage
        assert "Motion Intelligence for Indoor Spaces" in await L.evaluate("document.body.innerText"), "homepage missing"
        await L.screenshot(path=S+"h0_home.png")
        await L.get_by_role("button", name="Open dashboard").first.click(); await L.wait_for_timeout(1000)
        assert "Live Overview" in await L.evaluate("document.body.innerText"), "Open dashboard did not lead to the dashboard"
        await L.screenshot(path=S+"m0_wait.png")
        ph = await b.new_context(ignore_https_errors=True, viewport={"width":390,"height":844}, is_mobile=True, has_touch=True, user_agent="Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36")
        P = await ph.new_page(); await P.add_init_script(INIT); P.on("pageerror", lambda e: errs.append("PHONE "+str(e)))
        await P.goto("https://127.0.0.1:4173/#phone"); await P.wait_for_timeout(800); await P.evaluate("window.__noise=0.05")
        await btn(P, "Start tracking"); await P.wait_for_timeout(5200)
        await btn(P, "Mark corner 1 here")
        await P.evaluate("window.__push(0.8,90)"); await btn(P, "Mark corner 2 here")
        await P.evaluate("window.__push(0.6,0)"); await btn(P, "Mark corner 3 here")
        await P.evaluate("window.__push(0.8,270)"); await btn(P, "Mark corner 4 here")
        await P.evaluate("window.__push(0.3,90)"); await btn(P, "Save spot M1 here")
        await P.evaluate("window.__push(0.2,0)"); await btn(P, "Save spot M2 here")
        # keep moving while the laptop is captured
        mv = asyncio.create_task(P.evaluate("window.__push(0.25,180,2.5)"))
        await L.wait_for_timeout(1200)
        await L.screenshot(path=S+"m1_dash.png")
        await mv
        await L.wait_for_timeout(800); await L.screenshot(path=S+"m1b_dash.png", full_page=True)
        txt = await L.evaluate("document.body.innerText")
        print("laptop shows:", [k for k in ["Phone connected","Moving","Still","m²","Spot M2 saved","Corner 4 saved","Session started","Boundaries: 4 of 4 corners","Movement Analytics","Last 10 min"] if k in txt])
        await L.get_by_role("button", name="2D").click(); await L.wait_for_timeout(500); await L.screenshot(path=S+"m2_2d.png")
        for name,fn in [("Sensors","m3_sensors"),("Analytics","m7_stats"),("Area","m4_area"),("Camera","m5_cam"),("Live Map","m6_map")]:
            await L.get_by_role("button", name=name).click(); await L.wait_for_timeout(700); await L.screenshot(path=S+fn+".png")
        # back to the homepage from the dashboard sidebar
        await L.get_by_role("button", name="Homepage").click(); await L.wait_for_timeout(600)
        assert "Three steps from phone to map" in await L.evaluate("document.body.innerText"), "Homepage link failed"
        print("errors:", errs[:5] or "none")
        await b.close()
asyncio.run(main())
