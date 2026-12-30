import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { dashLink } from "../sync/dashLink";
import Floor3D from "../components/Floor3D";
import RemoteVideo from "../components/RemoteVideo";
import AreaMap from "../components/AreaMap";
import Ico from "../components/Ico";
import SettingsPanel from "../components/SettingsPanel";
import { fmtLen, settings, useSettings } from "../settings";
import { deltaInfo } from "../tracking/derive";
import { polyArea } from "../tracking/area";
import { AreaView, CameraView, MapView, SensorView } from "./DashViews";
import type { RemoteState } from "../sync/protocol";

type View = "dash" | "map" | "cam" | "sensors" | "stats" | "area";
const NAV: { id: View; label: string; icon: string }[] = [
  { id: "dash", label: "Dashboard", icon: "home" }, { id: "map", label: "Live Map", icon: "map" }, { id: "cam", label: "Camera", icon: "camera" },
  { id: "sensors", label: "Sensors", icon: "motion" }, { id: "stats", label: "Analytics", icon: "chart" }, { id: "area", label: "Area", icon: "layers" },
];
const KEEP = 90, WINDOW_MS = 10 * 60000, mag = (v?: (number | null)[]) => (v && v.every((x) => x !== null) ? Math.hypot(...(v as number[])) : null);
const xyz = (v?: (number | null)[]) => (v ? v.map((x) => (x === null ? "–" : x.toFixed(2))).join(", ") : "–");
const clock = (t: number, sec = true) => new Date(t).toLocaleTimeString([], sec ? { hour: "2-digit", minute: "2-digit", second: "2-digit" } : { hour: "2-digit", minute: "2-digit" });
const ago = (ms: number) => (ms < 2500 ? "Just now" : ms < 60000 ? `${Math.round(ms / 1000)} s ago` : `${Math.round(ms / 60000)} min ago`);
interface Pt { t: number; v: number }

function Spark({ data, color, h = 38 }: { data: number[]; color: string; h?: number }) {
  if (data.length < 2) return <svg className="m-spark" viewBox="0 0 100 38" preserveAspectRatio="none"><line x1="0" y1="30" x2="100" y2="30" stroke={color} strokeOpacity=".4" strokeDasharray="3 3" /></svg>;
  const lo = Math.min(...data), hi = Math.max(...data), span = Math.max(hi - lo, 1e-6), pts = data.map((v, i) => `${((i / (data.length - 1)) * 100).toFixed(1)},${(h - 4 - ((v - lo) / span) * (h - 10)).toFixed(1)}`).join(" ");
  return <svg className="m-spark" viewBox={`0 0 100 ${h}`} preserveAspectRatio="none"><polyline points={`0,${h} ${pts} 100,${h}`} fill={color} fillOpacity=".16" stroke="none" /><polyline points={pts} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" /></svg>;
}

/** Movement Analytics: speed (m/s) over the last `mins` minutes, averaged in 60 time slots. Slots without data are left empty. */
function Chart({ series, mins, h = 210 }: { series: Pt[]; mins: number; h?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const now = Date.now(), span = mins * 60000, t0 = now - span, bins = 60, bw = span / bins;
  const sum = new Array<number>(bins).fill(0), cnt = new Array<number>(bins).fill(0);
  for (const p of series) { if (p.t < t0) continue; const i = Math.min(bins - 1, Math.floor((p.t - t0) / bw)); sum[i] += p.v; cnt[i]++; }
  const vals = sum.map((s, i) => (cnt[i] ? s / cnt[i] : null)), peak = Math.max(0, ...vals.map((v) => v ?? 0)), top = Math.max(0.5, Math.ceil((peak * 1.2) / 0.25) * 0.25);
  const W = 680, padL = 44, padR = 10, padT = 22, padB = 26, x = (i: number) => padL + ((i + 0.5) / bins) * (W - padL - padR), y = (v: number) => padT + (1 - Math.min(v, top) / top) * (h - padT - padB), base = h - padB;
  const runs: number[][] = []; let cur: number[] = [];
  vals.forEach((v, i) => { if (v === null) { if (cur.length) runs.push(cur); cur = []; } else cur.push(i); }); if (cur.length) runs.push(cur);
  const line = (r: number[]) => r.map((i, k) => `${k ? "L" : "M"}${x(i).toFixed(1)} ${y(vals[i] as number).toFixed(1)}`).join(" ");
  const area = (r: number[]) => `${line(r)} L${x(r[r.length - 1]).toFixed(1)} ${base} L${x(r[0]).toFixed(1)} ${base} Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({ f, label: clock(t0 + f * span, mins <= 1) })), ys = [0, 0.5, 1].map((f) => ({ f, v: top * f }));
  const move = (e: React.MouseEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W, i = Math.round(((px - padL) / (W - padL - padR)) * bins - 0.5); setHover(i >= 0 && i < bins ? i : null); };
  const hv = hover !== null ? vals[hover] : null;
  return (
    <svg className="m-chart" viewBox={`0 0 ${W} ${h}`} role="img" aria-label={`Speed over the last ${mins} minutes`} onMouseMove={move} onMouseLeave={() => setHover(null)}>
      <defs><linearGradient id="chFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c4a1ff" stopOpacity=".55" /><stop offset="1" stopColor="#c4a1ff" stopOpacity="0" /></linearGradient></defs>
      {ys.map((g) => <g key={g.f}><line x1={padL} x2={W - padR} y1={y(g.v)} y2={y(g.v)} className="gl" /><text x={padL - 8} y={y(g.v) + 4} textAnchor="end" className="ax">{g.v.toFixed(2)}</text></g>)}
      {ticks.map((t) => <text key={t.f} x={padL + t.f * (W - padL - padR)} y={h - 6} textAnchor={t.f === 0 ? "start" : t.f === 1 ? "end" : "middle"} className="ax">{t.label}</text>)}
      <text x={6} y={11} className="ax u">m/s</text>
      {runs.map((r, k) => r.length > 1 ? <g key={k}><path d={area(r)} fill="url(#chFill)" /><path d={line(r)} className="ln" /></g> : <circle key={k} cx={x(r[0])} cy={y(vals[r[0]] as number)} r="3" className="dt" />)}
      {hover !== null && hv !== null && <g><line x1={x(hover)} x2={x(hover)} y1={padT} y2={base} className="cur" /><circle cx={x(hover)} cy={y(hv)} r="4.5" className="dt" /><text x={Math.min(Math.max(x(hover), padL + 40), W - 50)} y={padT + 12} textAnchor="middle" className="tip">{hv.toFixed(2)} m/s · {clock(t0 + (hover + 0.5) * bw, mins <= 1)}</text></g>}
      {peak === 0 && <text x={W / 2} y={h / 2} textAnchor="middle" className="ax mid">No movement recorded in this window yet</text>}
    </svg>
  );
}

interface Ev { t: number; text: string; tone: "ok" | "info" | "warn" }
/** Everything the dashboard shows over time. It is built only from the states the phone sends: nothing is made up. */
function useSession(s: RemoteState | null, states: number, phoneOk: boolean) {
  const h = useRef({ speed: [] as number[], series: [] as Pt[], acc: [] as number[], gyro: [] as number[], cmp: [] as number[], events: [] as Ev[], last: null as null | { ts: number; x: number; y: number; moving: boolean; corners: number; marks: number; status: string; phone: boolean }, dist: 0, activeMs: 0, evAt: 0 });
  const [, bump] = useState(0);
  useEffect(() => {
    const H = h.current, now = Date.now(), ev = (text: string, tone: Ev["tone"] = "info") => { H.events.unshift({ t: now, text, tone }); H.events.length = Math.min(H.events.length, 30); };
    if (H.last && H.last.phone !== phoneOk) ev(phoneOk ? "Phone connected" : "Phone stopped sending data", phoneOk ? "ok" : "warn");
    if (!s) { if (H.last) H.last.phone = phoneOk; bump((n) => n + 1); return; }
    const p = s.pos, L = H.last, moving = !!s.view.moving, corners = s.area?.corners.length ?? 0, marks = s.area?.marks.length ?? 0;
    let v = 0;
    if (L && p && s.ts > L.ts) {
      const d = Math.hypot(p.x - L.x, p.y - L.y), dt = (s.ts - L.ts) / 1000; v = d / dt / 1000; if (!moving || v > 3) v = 0;                  // the marker snaps to its refined end point when a move ends: that jump is not speed
      if (d < 600) H.dist += d;                                        // ignore a stop-correction jump bigger than 60 cm
      if (moving) H.activeMs += s.ts - L.ts;
      { H.series.push({ t: now, v }); while (H.series.length && H.series[0].t < now - WINDOW_MS) H.series.shift(); if (H.series.length > 9000) H.series.splice(0, H.series.length - 9000); }
    }
    const push = (a: number[], x: number | null) => { if (x !== null) { a.push(x); if (a.length > KEEP) a.shift(); } };
    push(H.speed, v); push(H.acc, mag(s.sensors.acc?.v)); push(H.gyro, mag(s.sensors.gyro?.v)); push(H.cmp, mag(s.sensors.cmp?.v));
    if (!L) ev("Session started", "ok");
    else {
      if (L.status !== s.view.status) ev(s.view.status === "tracking" ? "Tracking started" : s.view.status === "paused" ? "Orientation mode (position set by hand)" : `Tracking ${s.view.status}`, "ok");
      if (L.moving !== moving && s.view.status === "tracking") ev(moving ? "Movement detected" : "Phone is still");
      if (corners > L.corners) ev(corners === 4 ? `Corner 4 saved: area ${(polyArea(s.area!.corners) / 1e6).toFixed(2)} m²` : `Corner ${corners} saved`, "ok");
      if (corners < L.corners) ev("Corner removed", "warn");
      if (marks > L.marks) ev(`Spot M${marks} saved`, "ok");
      if (moving && p && now - H.evAt > 4000) { H.evAt = now; ev(`Position updated: (${(p.x / 1000).toFixed(2)}, ${(p.y / 1000).toFixed(2)}) m`); }
    }
    H.last = { ts: s.ts, x: p?.x ?? 0, y: p?.y ?? 0, moving, corners, marks, status: s.view.status, phone: phoneOk };
    bump((n) => n + 1);
  }, [states, phoneOk]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...h.current, clear: () => { Object.assign(h.current, { speed: [], series: [], acc: [], gyro: [], cmp: [], events: [], dist: 0, activeMs: 0 }); bump((n) => n + 1); } };
}

function Compass({ heading }: { heading: number | null }) {
  return <svg className="m-compass" viewBox="0 0 60 60"><circle cx="30" cy="30" r="27" fill="rgba(20,8,32,.72)" stroke="rgba(216,180,254,.4)" /><text x="30" y="12" textAnchor="middle" fontSize="9" fontWeight="700" fill="#f1dcff">N</text>
    <g transform={`rotate(${heading ?? 0} 30 30)`} opacity={heading === null ? 0.3 : 1}><path d="M30 15l6 15H24z" fill="#fb7185" /><path d="M30 45l6-15H24z" fill="#e9d5ff" /></g></svg>;
}

const RANGES = [{ m: 1, label: "Last 1 min" }, { m: 5, label: "Last 5 min" }, { m: 10, label: "Last 10 min" }];
const mins2 = (n: number) => `${Math.floor(n / 60)}m ${String(Math.floor(n % 60)).padStart(2, "0")}s`;

export default function Dashboard() {
  useEffect(() => { dashLink.start(); }, []);
  const [, tick] = useState(0);
  useEffect(() => { const id = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(id); }, []);
  const d = useSyncExternalStore(dashLink.subscribe, dashLink.getSnapshot);
  const st = useSettings(), light = document.documentElement.dataset.theme === "light", [setOpen, setSetOpen] = useState(false);
  const [view, setView] = useState<View>("dash"), [mapMode, setMapMode] = useState<"3d" | "2d">(st.map), [big, setBig] = useState(false), [zoom, setZoom] = useState(1), [range, setRange] = useState<number>(st.range);
  useEffect(() => setMapMode(st.map), [st.map]);   // a change in Settings applies at once
  useEffect(() => setRange(st.range), [st.range]);
  const s = d.state, age = d.stateAt ? Date.now() - d.stateAt : null, phoneOk = !!s && age !== null && age < 3000, on = phoneOk && s?.view.status === "tracking", orient = phoneOk && s?.view.status === "paused";
  const H = useSession(s, d.states, phoneOk), del = s ? deltaInfo(s.start, s.pos, s.view.trail) : null;
  const a = s?.area, n = a?.corners.length ?? 0, moving = !!s?.view.moving;
  const dist = Math.max(H.dist, del?.path ?? 0) / 1000, activeS = H.activeMs / 1000, avg = activeS > 2 ? dist / activeS : 0, curSpeed = H.speed[H.speed.length - 1] ?? 0;
  const winPts = H.series.filter((p) => p.t >= Date.now() - range * 60000), peak = winPts.reduce((m, p) => Math.max(m, p.v), 0);
  const status = !phoneOk ? { t: "Waiting", c: "idle" } : orient ? { t: "Direction only", c: "go" } : !on ? { t: "Not tracking", c: "idle" } : moving ? { t: "Moving", c: "go" } : { t: "Still", c: "go" };
  const bars = age === null ? 0 : age < 1200 ? 4 : age < 2000 ? 3 : age < 3000 ? 2 : age < 8000 ? 1 : 0;
  const exportSession = () => {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), sessionId: d.sid, mode: s?.modeLabel, position_mm: s?.pos, area: s?.area, trail_mm: s?.view.trail, speed_m_per_s: H.series.map((p) => ({ time: new Date(p.t).toISOString(), v: +p.v.toFixed(3) })), events: H.events }, null, 2)], { type: "application/json" });
    const u = URL.createObjectURL(blob), el = document.createElement("a"); el.href = u; el.download = `tracker-session-${Date.now()}.json`; el.click(); URL.revokeObjectURL(u);
  };
  const fs = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.(); };
  const area = useMemo(() => (a ? a : { corners: [], origin: 0, marks: [], closed: null }), [a]);
  const home = () => { window.location.hash = "home"; };

  const rangeSel = <select className="m-range" value={range} onChange={(e) => setRange(Number(e.target.value))} aria-label="Time range">{RANGES.map((r) => <option key={r.m} value={r.m}>{r.label}</option>)}</select>;
  const events = (cnt: number) => <ul className="m-events">{H.events.length ? H.events.slice(0, cnt).map((e, i) => <li key={e.t + "-" + i} className={e.tone}><i /><span>{e.text}</span><small>{ago(Date.now() - e.t)}</small></li>) : <li className="info"><i /><span>Nothing yet. Start tracking on the phone.</span></li>}</ul>;

  const mapCard = (
    <div className="m-card m-map">
      <div className="m-card-head"><h3 className="m-title"><Ico n="map" />Live {mapMode === "3d" ? "3D" : "2D"} Map</h3>
        <div className="m-seg" role="tablist"><button className={mapMode === "2d" ? "on" : ""} onClick={() => setMapMode("2d")}>2D</button><button className={mapMode === "3d" ? "on" : ""} onClick={() => setMapMode("3d")}>3D</button></div></div>
      {orient && <div className="m-warn"><Ico n="orient" /><span><b>Direction-only mode.</b> The phone only reports its direction here; the dot moves when you tap the map on the phone. For live movement, tap <b>Follow my movement</b> on the phone.</span></div>}
      <div className="m-map-body">
        <div className="m-zoom" style={{ transform: `scale(${zoom})` }}>
          {s ? (mapMode === "3d" ? <Floor3D t={s.view} area={s.area} onPick={() => {}} /> : <AreaMap area={area} pos={s.pos} heading={on || orient ? s.heading : null} include={[{ x: 0, y: 0 }, { x: 1200, y: 1200 }]} />) : <p className="note">Waiting for the phone…</p>}
        </div>
        <Compass heading={s?.heading ?? null} />
        <div className="m-mapctl"><button onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.3).toFixed(1)))} aria-label="Zoom in"><Ico n="plus" /></button><button onClick={() => setZoom((z) => Math.max(1, +(z - 0.3).toFixed(1)))} aria-label="Zoom out"><Ico n="minus" /></button><button onClick={() => setZoom(1)} aria-label="Reset view"><Ico n="target" /></button></div>
        <ul className="m-legend"><li><i className="you" />Your position</li><li><i className="path" />Movement path</li><li><i className="bd" />Boundary</li></ul>
      </div>
    </div>
  );

  const analytics = (h: number) => (
    <div className="m-card m-an">
      <div className="m-card-head"><h3 className="m-title"><Ico n="chart" />Movement Analytics</h3>{rangeSel}</div>
      <Chart series={H.series} mins={range} h={h} />
    </div>
  );

  return (
    <div className="m-shell">
      <aside className="m-side">
        <div className="m-logo"><span><Ico n="pin" /></span><div><b>Indoor Tracker</b><small>Motion Intelligence for Indoor Spaces</small></div></div>
        <nav aria-label="Pages">{NAV.map((x) => <button key={x.id} className={view === x.id ? "on" : ""} onClick={() => setView(x.id)}><Ico n={x.icon} />{x.label}</button>)}</nav>
        <button className="m-homelink" onClick={home}><Ico n="arrow" />Homepage</button>
        <div className={"m-conn" + (phoneOk ? " on" : "")}>
          <Ico n="wifi" />
          <b>{phoneOk ? "Phone connected" : d.phones.length ? "Phone has no data" : d.ws === "open" ? "Waiting for phone" : "Server not reachable"}</b>
          <small>{phoneOk ? `${s?.device ?? "Phone"} · ${s?.modeLabel ?? ""}` : "Open the app on the phone and pick a tracking method. This page updates by itself."}</small>
          {d.phones.length > 1 && <select value={d.sid ?? ""} onChange={(e) => dashLink.select(e.target.value)}>{d.phones.map((p) => <option key={p.sid} value={p.sid}>{p.sid.slice(0, 8)} {/Android/i.test(p.info.ua ?? "") ? "Android" : "browser"}</option>)}</select>}
        </div>
      </aside>

      <div className="m-body">
        <header className="m-top">
          <div><span className="m-eyebrow">Indoor Tracking Dashboard</span><h1>Live Overview</h1></div>
          <div className="m-top-r">
            <span className={"m-live" + (phoneOk ? " on" : "")}><i />{phoneOk ? "Live" : "Offline"}</span>
            <span className="m-meta">Session {d.sid ? "#" + d.sid.slice(0, 6).toUpperCase() : "–"}</span>
            <span className="m-meta"><Ico n="clock" />{clock(Date.now())}</span>
            <button className="m-icon" onClick={() => settings.set({ theme: light ? "dark" : "light" })} aria-label={light ? "Switch to dark theme" : "Switch to light theme"} title="Dark / light"><Ico n={light ? "moon" : "sun"} /></button>
            <button className="m-icon" onClick={() => setSetOpen(true)} aria-label="Settings" title="Settings"><Ico n="gear" /></button>
            <button className="m-icon" onClick={fs} aria-label="Fullscreen"><Ico n="expand" /></button>
          </div>
        </header>

        {view === "dash" && (<>
          <div className="m-stats">
            <div className="m-stat"><span className="ic"><Ico n="pin" /></span><div><small>Live Position</small><b className="big">X {s?.pos ? fmtLen(s.pos.x, st.units) : "–"}</b><b className="big">Y {s?.pos ? fmtLen(s.pos.y, st.units) : "–"}</b></div></div>
            <div className="m-stat"><span className="ic"><Ico n="walk" /></span><div><small>Tracking Status</small><b className="big">{status.t}</b><small>{curSpeed.toFixed(2)} m/s</small></div><Spark data={H.speed} color="#7c3aed" /></div>
            <div className="m-stat"><span className="ic"><Ico n="layers" /></span><div><small>Floor Area</small><b className="big">{n === 4 ? (polyArea(a!.corners) / 1e6).toFixed(2) + " m²" : "Not set"}</b><small>Boundaries: {n} of 4 corners</small></div></div>
            <div className="m-stat"><span className="ic"><Ico n="wifi" /></span><div><small>Data Received</small><b className="big">{d.states.toLocaleString()}</b><small>{age === null ? "No data yet" : "Last update " + ago(age).toLowerCase()}</small></div><span className="m-bars" aria-label={`Signal ${bars} of 4`}>{[1, 2, 3, 4].map((b) => <i key={b} className={b <= bars ? "on" : ""} style={{ height: 6 + b * 5 }} />)}</span></div>
          </div>

          <div className="m-mid">
            {mapCard}
            <div className="m-col">
              <div className="m-card">
                <div className="m-card-head"><h3 className="m-title"><Ico n="camera" />Camera Feed</h3><span className={"m-badge" + (d.frameAt > 0 && Date.now() - d.frameAt < 3000 ? " on" : "")}>{d.frameAt > 0 && Date.now() - d.frameAt < 3000 ? "Live" : "No camera"}</span></div>
                <div className="m-cam"><RemoteVideo url={d.frameUrl} state={s} live={phoneOk} /><button onClick={() => setBig(true)}><Ico n="expand" />View full screen</button></div>
              </div>
              <div className="m-card">
                <div className="m-card-head"><h3 className="m-title"><Ico n="motion" />Sensor Overview</h3><span className={"m-badge" + (s?.sensorsRunning ? " on" : "")}>{s?.sensorsRunning ? "Online" : "Off"}</span></div>
                <div className="m-sens3">
                  {([["Accelerometer", "acc", H.acc, "#38bdf8"], ["Gyroscope", "gyro", H.gyro, "#6ee7a8"], ["Magnetometer", "cmp", H.cmp, "#d8b4fe"]] as const).map(([label, key, data, color]) => (
                    <div className="m-sens" key={key}><small>{label}</small><b>{xyz(s?.sensors[key]?.v)}</b><Spark data={data} color={color} /></div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="m-bot">
            {analytics(190)}
            <div className="m-card"><div className="m-card-head"><h3 className="m-title"><Ico n="bell" />Recent Activity</h3></div>{events(5)}</div>
            <div className="m-card">
              <div className="m-card-head"><h3 className="m-title"><Ico n="bolt" />Quick Actions</h3></div>
              <div className="m-actions">
                <button onClick={() => dashLink.reconnect()}><Ico n="refresh" />Reconnect</button>
                <button onClick={exportSession} disabled={!s}><Ico n="download" />Export Data</button>
                <button onClick={() => { H.clear(); setZoom(1); }}><Ico n="undo" />Reset View</button>
                <button onClick={fs}><Ico n="expand" />Fullscreen</button>
              </div>
            </div>
          </div>
        </>)}

        {view === "map" && <><div className="m-mid single">{mapCard}</div><MapView s={s} /></>}
        {view === "cam" && <CameraView s={s} url={d.frameUrl} live={phoneOk} />}
        {view === "sensors" && <SensorView s={s} live={phoneOk} states={d.states} age={age} />}
        {view === "stats" && (<>
          {analytics(300)}
          <div className="m-kpis">
            <div className="m-card"><small>Speed now</small><b>{curSpeed.toFixed(2)} m/s</b></div>
            <div className="m-card"><small>Peak in window</small><b>{peak.toFixed(2)} m/s</b></div>
            <div className="m-card"><small>Average while moving</small><b>{avg.toFixed(2)} m/s</b></div>
            <div className="m-card"><small>Total distance</small><b>{fmtLen(dist * 1000, st.units)}</b></div>
            <div className="m-card"><small>Active time</small><b>{mins2(activeS)}</b></div>
            <div className="m-card"><small>Samples in window</small><b>{winPts.length.toLocaleString()}</b></div>
          </div>
          <div className="m-card"><div className="m-card-head"><h3 className="m-title"><Ico n="bell" />Recent Activity</h3></div>{events(12)}</div>
        </>)}
        {view === "area" && <AreaView s={s} />}
      </div>

      <SettingsPanel open={setOpen} onClose={() => setSetOpen(false)} />
      {big && <div className="m-modal" onClick={() => setBig(false)}><div onClick={(e) => e.stopPropagation()}><RemoteVideo url={d.frameUrl} state={s} live={phoneOk} /><button onClick={() => setBig(false)}>Close</button></div></div>}
    </div>
  );
}
