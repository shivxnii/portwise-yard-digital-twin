import { useEffect, useState, useSyncExternalStore } from "react";
import { dashLink } from "../sync/dashLink";
import Ico from "../components/Ico";
import SettingsPanel from "../components/SettingsPanel";
import { settings, useSettings } from "../settings";

/** Isometric picture of a tiled floor with a marker walking a loop. It is an illustration, not live data. */
function FloorArt() {
  const N = 6, P = (u: number, v: number): [number, number] => [310 + (u - v) * 46, 70 + (u + v) * 27];
  const pt = (u: number, v: number) => P(u, v).map((n) => n.toFixed(1)).join(",");
  const tiles = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) tiles.push(<polygon key={i + "-" + j} points={[pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)].join(" ")} className={(i + j) % 2 ? "ta" : "tb"} />);
  const way: [number, number][] = [[1.2, 1.3], [4.6, 1.6], [4.2, 4.5], [2.1, 3.6], [1.6, 4.8], [1.2, 1.3]];
  const d = way.map((w, i) => `${i ? "L" : "M"}${P(w[0], w[1]).map((n) => n.toFixed(1)).join(" ")}`).join(" ");
  const corners: [number, number][] = [[0.6, 0.6], [5.4, 0.6], [5.4, 5.4], [0.6, 5.4]];
  return (
    <svg className="h-art" viewBox="0 0 620 400" role="img" aria-label="Illustration: a marker moving across a tiled floor">
      <defs>
        <radialGradient id="glow"><stop offset="0" stopColor="#d8b4fe" stopOpacity=".95" /><stop offset="1" stopColor="#a855f7" stopOpacity="0" /></radialGradient>
        <linearGradient id="floorEdge" x1="0" x2="1"><stop offset="0" stopColor="#f3dfe0" /><stop offset="1" stopColor="#e6cfe9" /></linearGradient>
      </defs>
      <ellipse cx="310" cy="352" rx="250" ry="34" fill="#12041c" opacity=".55" />
      <polygon points={[pt(0, 0), pt(N, 0), pt(N, N), pt(0, N)].join(" ")} className="fl-edge" transform="translate(0 14)" />
      {tiles}
      <polygon points={[pt(0.6, 0.6), pt(5.4, 0.6), pt(5.4, 5.4), pt(0.6, 5.4)].join(" ")} className="fl-area" />
      {corners.map((c, i) => { const [x, y] = P(c[0], c[1]); return <g key={i}><circle cx={x} cy={y} r="7" className="fl-corner" /><text x={x} y={y - 12} textAnchor="middle" className="fl-lab">C{i + 1}</text></g>; })}
      <path d={d} className="fl-path" />
      <g>
        <circle r="26" fill="url(#glow)"><animateMotion dur="9s" repeatCount="indefinite" path={d} /></circle>
        <circle r="8" className="fl-dot"><animateMotion dur="9s" repeatCount="indefinite" path={d} /></circle>
      </g>
    </svg>
  );
}

const STEPS = [
  { n: "01", t: "Open the phone app", d: "Open the address below on the phone, pick a tracking method and press Start. Sensors alone are enough." },
  { n: "02", t: "Mark your area", d: "Stand in each corner and tap Mark corner. The four corners and their acceleration readings define the boundary." },
  { n: "03", t: "Carry the phone", d: "The marker follows the phone from place to place. Save measurement spots and read them from one origin corner." },
];
const FEATURES = [
  { i: "motion", t: "Sensors only", d: "Accelerometer, gyroscope and compass follow the phone as it is carried. No camera, no beacons, no setup on the floor." },
  { i: "camera", t: "Camera when you want it", d: "Optional camera assist corrects drift from the floor tiles. Switch it on or off at any time." },
  { i: "layers", t: "Map your space", d: "Four corners define the area. Spots are measured along and away from one origin edge, in centimetres." },
  { i: "wifi", t: "Live on your laptop", d: "The dashboard mirrors the phone in real time over your local network. Nothing leaves your own devices." },
];

export default function Home() {
  useEffect(() => { dashLink.start(); }, []);
  const [link, setLink] = useState("");
  useEffect(() => { void fetch("/api/phones/link").then((r) => r.json()).then((r) => setLink(r.links?.[0]?.trackerUrl ?? "")).catch(() => undefined); }, []);
  const d = useSyncExternalStore(dashLink.subscribe, dashLink.getSnapshot);
  const [, tick] = useState(0), [copied, setCopied] = useState(false), [setOpen, setSetOpen] = useState(false), st = useSettings(), light = document.documentElement.dataset.theme === "light";
  useEffect(() => { const id = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(id); }, []);
  const s = d.state, age = d.stateAt ? Date.now() - d.stateAt : null, phoneOk = !!s && age !== null && age < 3000;
  const url = link || "Open the Phone tab in Portwise Yard for the address";
  const open = () => { window.location.hash = "dashboard"; };
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const copy = () => { void navigator.clipboard?.writeText(url).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }).catch(() => undefined); };

  return (
    <div className="h-page">
      <header className="h-nav">
        <div className="h-brand"><span><Ico n="pin" /></span><b>Indoor Tracker</b></div>
        <nav aria-label="Sections"><button onClick={() => go("how")}>How it works</button><button onClick={() => go("features")}>Features</button><button onClick={() => go("connect")}>Phone app</button></nav>
        <div className="h-nav-r">
          <button className="h-icon" onClick={() => settings.set({ theme: light ? "dark" : "light" })} aria-label={light ? "Switch to dark theme" : "Switch to light theme"} title={st.theme === "auto" ? "Theme: auto" : light ? "Light theme" : "Dark theme"}><Ico n={light ? "moon" : "sun"} /></button>
          <button className="h-icon" onClick={() => setSetOpen(true)} aria-label="Settings" title="Settings"><Ico n="gear" /></button>
          <button className="h-cta sm" onClick={open}>Open dashboard<Ico n="arrow" /></button>
        </div>
      </header>

      <section className="h-hero">
        <div className="h-hero-l">
          <span className="h-eyebrow">Motion Intelligence for Indoor Spaces</span>
          <h1>Know where the phone is, <em>indoors</em>.</h1>
          <p>Track a phone across a tiled floor using nothing but its motion sensors. Register your corners, measure from one edge, and watch every move live on your laptop.</p>
          <div className="h-hero-btns">
            <button className="h-cta" onClick={open}>Open dashboard<Ico n="arrow" /></button>
            <button className="h-ghost" onClick={() => go("connect")}><Ico n="phone" />Connect the phone</button>
          </div>
          <div className={"h-live" + (phoneOk ? " on" : "")} role="status">
            <i />
            <span>{phoneOk ? `Phone connected${s?.device ? " · " + s.device : ""}` : d.phones.length ? "Phone found, waiting for data" : d.ws === "open" ? "Waiting for a phone to connect" : "Starting the link…"}</span>
          </div>
          <ul className="h-tags"><li>Track</li><li>Analyze</li><li>Validate</li></ul>
        </div>
        <div className="h-hero-r"><FloorArt /><p className="h-cap">Illustration</p></div>
      </section>

      <section id="how" className="h-sec">
        <span className="h-eyebrow dark">How it works</span><h2>Three steps from phone to map</h2>
        <div className="h-steps">{STEPS.map((x) => <div className="h-step" key={x.n}><b>{x.n}</b><h3>{x.t}</h3><p>{x.d}</p></div>)}</div>
      </section>

      <section id="features" className="h-sec">
        <span className="h-eyebrow dark">What you get</span><h2>Built for real rooms, not demos</h2>
        <div className="h-feats">{FEATURES.map((x) => <div className="h-feat" key={x.t}><span><Ico n={x.i} /></span><h3>{x.t}</h3><p>{x.d}</p></div>)}</div>
      </section>

      <section id="connect" className="h-sec h-connect">
        <div>
          <span className="h-eyebrow dark">Phone app</span><h2>Open this on the phone</h2>
          <p>Both devices need to be on the same Wi-Fi. Type the address in the phone's browser, allow motion access when asked, and the dashboard fills in by itself.</p>
          <div className="h-url"><code>{url}</code><button onClick={copy} aria-label="Copy address"><Ico n={copied ? "check" : "copy"} />{copied ? "Copied" : "Copy"}</button></div>
        </div>
        <div className="h-final"><h3>Ready when you are</h3><p>Open the dashboard first, then start the phone.</p><button className="h-cta" onClick={open}>Open dashboard<Ico n="arrow" /></button></div>
      </section>

      <SettingsPanel open={setOpen} onClose={() => setSetOpen(false)} />
      <footer className="h-foot"><b>Indoor Tracker</b><span>Motion Intelligence for Indoor Spaces</span></footer>
    </div>
  );
}
