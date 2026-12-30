import { ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { tracker } from "../tracking/tracker";
import { useTracker } from "../tracking/useTracker";
import { useDisplay } from "../tracking/fusion";
import { areaStore, polyArea, roomFrame, sides, toRoom } from "../tracking/area";
import { readCornerAcc } from "../tracking/cornerAcc";
import { Way, WAYS, currentPos, handAcc, loadWay, startWay } from "../tracking/session";
import AreaMap from "../components/AreaMap";
import Ico from "../components/Ico";
import { phoneLink } from "../sync/phoneLink";
import type { Pt } from "../tracking/grid";
import { settings, useSettings } from "../settings";

const cm = (mm: number) => (mm / 10).toFixed(1);
const sgn = (mm: number) => (mm >= 0 ? "+" : "−") + cm(Math.abs(mm));
const FLOOR_PTS = [{ x: 0, y: 0 }, { x: 1200, y: 1200 }];

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="a-scrim" onClick={onClose}>
      <section className="a-sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header><h2>{title}</h2><button className="a-x" onClick={onClose} aria-label="Close"><Ico n="x" /></button></header>
        <div className="a-sheet-body">{children}</div>
      </section>
    </div>
  );
}

/** Two guided pushes that fix "the dot moves the wrong way". */
function FixDirection() {
  const t = useTracker(), [stage, setStage] = useState(0), [msg, setMsg] = useState(""), ls = t.lastStroke, [seen, setSeen] = useState(0), fresh = !!ls && ls.id !== seen, on = t.status === "tracking";
  const go = () => { setSeen(ls?.id ?? 0); if (stage === 0) { if (tracker.learnForward()) setStage(1); } else if (tracker.learnRight()) setStage(2); setMsg(tracker.getSnapshot().msg); };
  return (
    <div className="a-card">
      {!on ? <p>Start tracking in <b>Motion sensors</b> mode first.</p> : stage === 2 ? <p className="a-ok">Done. Directions are fixed and remembered on this phone.</p> : (
        <>
          <p>{stage === 0 ? "Lay the phone flat. Push it straight forward (the way its top edge points) about 25 cm, then let it rest." : "Now push it straight to the right about 25 cm, then let it rest."}</p>
          <button className="a-btn ghost" disabled={!fresh} onClick={go}>{fresh ? (stage === 0 ? "That was forward ✓" : "That was right ✓") : "Waiting for your push…"}</button>
        </>
      )}
      {msg && <p className="a-tip">{msg}</p>}
      {t.axis.level !== "none" && <button className="a-link" onClick={() => { tracker.resetAxes(); setStage(0); setMsg(""); }}>Undo the fix</button>}
    </div>
  );
}

export default function Simple({ advanced }: { advanced: (start: "diag" | "cam") => ReactNode }) {
  const t = useTracker(), d = useDisplay(), a = useSyncExternalStore(areaStore.subscribe, areaStore.getSnapshot), link = useSyncExternalStore(phoneLink.subscribe, phoneLink.getSnapshot), st = useSettings();
  const [way, setWay] = useState<Way>(loadWay), [busy, setBusy] = useState(false), [note, setNote] = useState(""), [other, setOther] = useState(false);
  const [sheet, setSheet] = useState<null | "more" | "tools">(null), [toolsTab, setToolsTab] = useState<"diag" | "cam">("diag");
  const [hand, setHand] = useState(false), [toast, setToast] = useState(""), [sure, setSure] = useState(false), tt = useRef(0);
  const on = t.status === "tracking" || t.status === "paused", n = a.corners.length, done = n === 4;
  const here = on ? currentPos() : null, f = roomFrame(a.corners, a.origin), r = f && here ? toRoom(f, here) : null, sd = sides(a.corners, a.origin);
  const dx = d.pos ? d.pos.x - t.start.x : 0, dy = d.pos ? d.pos.y - t.start.y : 0;
  const say = (s: string) => { setToast(s); window.clearTimeout(tt.current); tt.current = window.setTimeout(() => setToast(""), 2600); };

  const begin = async (w: Way) => { setWay(w); setBusy(true); setSheet(null); await startWay(w, setNote); setBusy(false); };
  useEffect(() => { if (done) setHand(false); }, [done]);

  /** One place for every way of adding a point: the phone's own position, or a tap on the map. */
  const add = (p: Pt, byHand: boolean) => {
    if (n < 4) {
      if (a.corners.some((c) => Math.hypot(c.x - p.x, c.y - p.y) < 50)) return say("Same place as another corner. Walk to the next corner first.");
      if (n === 3 && polyArea([...a.corners, { ...p }]) < 40000) return say("These 4 corners are almost in a straight line. Use a corner that is away from the others.");
      areaStore.addCorner(p, byHand ? handAcc() : readCornerAcc());
      const c = areaStore.getSnapshot().corners; if (c.length === 4) say(`Room saved: ${(polyArea(c) / 1e6).toFixed(2)} m²`); else say(`Corner ${c.length} saved`);
    } else { const m = areaStore.mark(p); say(m ? `Spot M${m.id} saved` : "Could not save the spot. The corners must be in different places."); }
  };
  const markHere = () => { const p = currentPos(); if (!p) return say("No position yet. Start tracking first."); add(p, false); };
  const tapMap = (p: Pt) => { if (hand) add(p, true); else if (way === "orient" && on) { tracker.placeAt(p); say("Dot placed"); } };
  const mapTappable = hand || (way === "orient" && on);
  const synced = link.status === "open" && link.dashboards > 0, nm = a.marks.length;
  const status = way === "orient" ? { c: "on", t: "Direction only" } : t.moving ? { c: "move", t: "Moving" } : { c: "on", t: "Still" };
  const next = n < 4 ? `Mark corner ${n + 1} here` : `Save spot M${nm + 1} here`;

  /* ---------- not started: one clear action ---------- */
  if (!on) {
    return (
      <div className="p-app"><div className="p-col">
        <header className="p-top"><div className="p-brand"><span className="p-logo"><Ico n="pin" /></span><b>Indoor Tracker</b></div></header>
        <main className="p-main">
          <section className="p-hero">
            <h1>Track this phone <em>indoors</em></h1>
            <p>Walk around a room with the phone. See where you are on a map, save the 4 corners, then measure any spot.</p>
          </section>
          <ol className="p-how">
            <li><b>1</b><span>Put the phone flat and keep it still for 2 seconds.</span></li>
            <li><b>2</b><span>Walk to each corner of the room and tap <em>Mark corner</em>.</span></li>
            <li><b>3</b><span>Walk to any spot and tap <em>Save spot</em>.</span></li>
          </ol>
          {busy && <div className="p-card p-wait"><div className="p-spin" /><div><b>Keep the phone still…</b><small>{note || "Getting ready (2 seconds)"}</small></div></div>}
          {!busy && note && <p className="a-tip">{note}</p>}
          <button className="p-more-link" onClick={() => setOther(!other)} aria-expanded={other}>{other ? "Hide other ways" : "Other ways to track"}</button>
          {other && (
            <div className="p-others">
              <button disabled={busy} onClick={() => void begin("camera")}><span className="a-way-ico"><Ico n="camera" /></span><span><b>Use the camera too</b><small>Camera and floor tiles help correct drift.</small></span></button>
              <button disabled={busy} onClick={() => void begin("orient")}><span className="a-way-ico"><Ico n="orient" /></span><span><b>Direction only</b><small>The dot does not move by itself. You tap the map to place it.</small></span></button>
            </div>
          )}
        </main>
        <footer className="p-dock"><button className="a-btn" disabled={busy} onClick={() => void begin("motion")}>{busy ? "Starting…" : "Start tracking"}</button><p className="p-dock-note">Works with the motion sensors only. No camera needed.</p></footer>
      </div></div>
    );
  }

  /* ---------- tracking: one step at a time ---------- */
  const stepNow = n < 4 ? 1 : 2;
  return (
    <div className="p-app"><div className="p-col">
      <header className="p-top">
        <div className="p-brand"><span className="p-logo"><Ico n="pin" /></span><b>Indoor Tracker</b></div>
        <span className={"p-pill" + (synced ? " on" : "")} title="Laptop dashboard"><i />{synced ? "Laptop synced" : "No laptop"}</span>
      </header>

      <main className="p-main">
        <ol className="p-steps" aria-label="Progress">
          <li className="done"><i>✓</i>Start</li>
          <li className={stepNow === 1 ? "now" : "done"}><i>{n === 4 ? "✓" : "1"}</i>Corners {n}/4</li>
          <li className={stepNow === 2 ? "now" : ""}><i>2</i>Spots {nm}</li>
        </ol>

        <section className="p-guide">
          <h2>{n < 4 ? `Mark corner ${n + 1} of 4` : `Save spot M${nm + 1}`}</h2>
          <p>{n < 4 ? (n === 0 ? "Walk to a corner of the room, then tap the big button." : "Walk to the next corner and tap the button.") : (sd ? "Walk to the spot and tap the button. Distances come from the orange line." : "Walk to the spot and tap the button.")}</p>
        </section>

        <section className="p-map">
          <div className="p-map-top">
            <span className={"a-status " + status.c}><i />{status.t}</span>
            {d.heading !== null && <span className="a-hdg" title="Direction the phone points"><svg viewBox="0 0 24 24" width="18" height="18" style={{ transform: `rotate(${d.heading}deg)` }}><path d="M12 2l6 18-6-4-6 4z" fill="currentColor" /></svg>{Math.round(d.heading) % 360}°</span>}
          </div>
          <div className="a-canvas-wrap">
            <AreaMap area={a} pos={here ?? d.pos} heading={d.heading} include={FLOOR_PTS} onTap={mapTappable ? tapMap : undefined} />
            {mapTappable && <div className="a-banner"><Ico n="pin" />{hand ? (n < 4 ? `Tap the map to place corner ${n + 1}` : `Tap the map to place spot M${nm + 1}`) : "Direction only: the dot stays where you tap"}{hand ? <button onClick={() => setHand(false)}>Done</button> : <button disabled={busy} onClick={() => void begin("motion")}>Follow my movement</button>}</div>}
          </div>
        </section>

        <section className="p-read">
          {r ? (<><div><small>Along the line</small><b>{cm(r.u)}<u>cm</u></b></div><div><small>Away from the line</small><b>{cm(r.v)}<u>cm</u></b></div></>)
            : (<><div><small>Moved sideways</small><b>{sgn(dx)}<u>cm</u></b></div><div><small>Moved forward</small><b>{sgn(dy)}<u>cm</u></b></div></>)}
        </section>

        {(sd || nm > 0) && (
          <section className="p-card p-results">
            {sd && <p className="a-area"><b>{(polyArea(a.corners) / 1e6).toFixed(2)} m²</b><span>room size {cm(sd.w)} × {cm(sd.d)} cm</span></p>}
            {nm > 0 && (
              <ul className="a-points">
                {a.marks.map((m) => (
                  <li key={m.id}><b>M{m.id}</b><span><strong>{cm(m.u)}</strong> cm along · <strong>{cm(m.v)}</strong> cm away</span><em className={m.inside ? "in" : "out"}>{m.inside ? "inside" : "outside"}</em></li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>

      {toast && <div className="a-toast" role="status">{toast}</div>}

      <footer className="p-dock">
        <button className="a-btn" onClick={markHere}>{next}</button>
        <div className="p-dock-row">
          <button className={"a-chip" + (hand ? " on" : "")} onClick={() => setHand(!hand)} aria-pressed={hand}><Ico n="hand" />Tap map</button>
          <button className="a-chip" disabled={!n && !nm} onClick={() => (nm ? areaStore.undoMark() : areaStore.undoCorner())}><Ico n="undo" />Undo</button>
          <button className="a-chip" onClick={() => setSheet("more")}><Ico n="gear" />More</button>
        </div>
      </footer>

      {sheet === "more" && (
        <Sheet title="More" onClose={() => setSheet(null)}>
          {done && (
            <>
              <h3>Measuring line</h3>
              <div className="a-card">
                <div className="a-chips" role="radiogroup" aria-label="Measuring starts at corner"><small>Measuring starts at corner</small>{a.corners.map((c, i) => <button key={c.id} role="radio" aria-checked={a.origin === i} className={a.origin === i ? "on" : ""} onClick={() => areaStore.setOrigin(i)}>{c.id}</button>)}</div>
                {!a.closed ? <button className="a-link" onClick={() => { const p = currentPos(); if (p) { const g = areaStore.closeLoop(p); if (g !== null) say(`Corners tidied (drift ${cm(g)} cm)`); } }}>Phone back on corner 1? Tap here to tidy the corners</button> : <p className="a-ok">Corners tidied (drift was {cm(a.closed.gapMm)} cm)</p>}
              </div>
            </>
          )}

          <h3>Tracking method</h3>
          <div className="a-ways small">
            {WAYS.map((w) => (
              <button key={w.id} className={"a-way" + (w.id === way ? " pick" : "")} disabled={busy} onClick={() => void begin(w.id)}>
                <span className="a-way-ico"><Ico n={w.icon} /></span><span><b>{w.title}</b><small>{w.sub}</small></span>
              </button>
            ))}
          </div>
          {way === "camera" && <button className="a-btn ghost" onClick={() => { setToolsTab("cam"); setSheet("tools"); }}>Open camera set-up (floor corners)</button>}
          <p className="a-note">Changing the method restarts tracking. Your corners and spots stay.</p>

          <h3>Look</h3>
          <div className="s-seg" role="radiogroup" aria-label="Theme">
            {(["dark", "light", "auto"] as const).map((v) => <button key={v} role="radio" aria-checked={st.theme === v} className={st.theme === v ? "on" : ""} onClick={() => settings.set({ theme: v })}>{v === "dark" ? "Dark" : v === "light" ? "Light" : "Auto"}</button>)}
          </div>

          <h3>Help</h3>
          <details className="p-details"><summary>The dot moves the wrong way</summary><FixDirection /></details>
          <div className="a-row stack">
            <button className="a-btn ghost" onClick={() => { setToolsTab("diag"); setSheet("tools"); }}>Check movement and sensors</button>
            <button className="a-link danger" onClick={() => { if (sure) { areaStore.clear(); setSure(false); setSheet(null); } else setSure(true); }}>{sure ? "Tap again to clear all corners and spots" : "Clear corners and spots"}</button>
          </div>
        </Sheet>
      )}

      {sheet === "tools" && <Sheet title={toolsTab === "cam" ? "Camera set-up" : "Movement and sensors"} onClose={() => setSheet("more")}>{advanced(toolsTab)}</Sheet>}
    </div></div>
  );
}
