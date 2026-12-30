import Floor3D from "../components/Floor3D";
import { FloorMapView } from "../components/FloorMap2D";
import RemoteVideo from "../components/RemoteVideo";
import Metric from "../components/Metric";
import MovePanel, { cm } from "../components/MovePanel";
import AccelPanel from "../components/AccelPanel";
import AreaMap from "../components/AreaMap";
import { deltaInfo } from "../tracking/derive";
import { perimeter, polyArea, roomFrame, sides, toRoom } from "../tracking/area";
import type { RemoteState } from "../sync/protocol";

const f0 = (v: number) => v.toFixed(0);
const vec = (v?: (number | null)[]) => (v ? v.map((x) => (x === null ? "–" : x.toFixed(2))).join("  ") : "–");
const c1 = (mm: number) => (mm / 10).toFixed(1);
const Empty = () => <p className="note">No phone data yet. Open the app on the phone and pick a tracking method.</p>;

/** Detail pages of the monitor. Each one is opened from the sidebar; the overview page has the same data in summary form. */
export function CameraView({ s, url, live }: { s: RemoteState | null; url: string | null; live: boolean }) {
  return (
    <div className="m-card">
      <h3 className="m-title">Phone camera</h3>
      <RemoteVideo url={url} state={s} live={live} />
      <p className="note">Live frames are JPEG, 480 px wide, about 6 per second. The grid is drawn from the phone's own calibration.</p>
      <table><tbody>
        <tr><td>Camera calibration</td><td>{s ? (s.calib.phase === "locked" ? "locked" : s.calib.phase === "off" ? "not calibrated" : s.calib.phase) : "–"}</td></tr>
        <tr><td>Camera status</td><td>{s?.cameraStatus ?? "–"}</td></tr>
        <tr><td>Camera height (Z, approx.)</td><td>{s?.camZ != null ? `${f0(s.camZ)} mm` : "–"}</td></tr>
        <tr><td>Camera heading (image up)</td><td>{s?.cam?.fix ? `${Math.round(s.cam.fix.heading) % 360}° clockwise from +Y` : "–"}</td></tr>
        <tr><td>Camera tilt from straight down</td><td>{s?.cam?.fix ? `${s.cam.fix.tiltDeg.toFixed(1)}°` : "–"}</td></tr>
        <tr><td>Camera pose X / Y</td><td>{s?.cam?.fix ? `${f0(s.cam.fix.x)} / ${f0(s.cam.fix.y)} mm (${s.cam.fix.source})` : "–"}</td></tr>
        <tr><td>Markers in view</td><td>{s?.cam ? (s.cam.markers.length ? s.cam.markers.map((m) => `ID ${m.id}${m.known ? "" : " (not registered)"}`).join(", ") : "none") : "–"}</td></tr>
        <tr><td>Optical-flow travel since fix</td><td>{s?.cam ? `${f0(s.cam.flowPathMm)} mm, ${s.flowFeatures} features, ${s.cam.fps.toFixed(1)} fps` : "–"}</td></tr>
      </tbody></table>
    </div>
  );
}

export function MapView({ s }: { s: RemoteState | null }) {
  return (
    <div className="m-grid2">
      <div className="m-card"><h3 className="m-title">Floor in 3D</h3>{s ? <Floor3D t={s.view} area={s.area} onPick={() => {}} /> : <Empty />}</div>
      <div className="m-card"><h3 className="m-title">Floor tiles (top view)</h3>
        {s ? <FloorMapView data={{ H: s.calib.H, calibH: s.calib.calibH, lost: s.lost, probe: null, procW: s.calib.procW, procH: s.calib.procH, pos: s.pos, zone: s.zone, trail: s.view.trail, start: s.start, area: s.area }} /> : <Empty />}
      </div>
    </div>
  );
}

export function SensorView({ s, live, states, age }: { s: RemoteState | null; live: boolean; states: number; age: number | null }) {
  const del = s ? deltaInfo(s.start, s.pos, s.view.trail) : null;
  return (
    <div className="m-grid2">
      <div className="m-card">
        <h3 className="m-title">Position and readings</h3>
        <MovePanel s={s} />
        <div className="metrics"><Metric label="Floor X" value={s?.pos?.x ?? null} /><Metric label="Floor Y" value={s?.pos?.y ?? null} /></div>
        <table><tbody>
          <tr><td>Starting X / Y</td><td>{s ? `${f0(s.start.x)} / ${f0(s.start.y)} mm ${s.refSet ? "" : "(reference not set)"}` : "–"}</td></tr>
          <tr><td>Delta X / Y</td><td>{del ? `${del.dx >= 0 ? "+" : ""}${cm(del.dx)} / ${del.dy >= 0 ? "+" : ""}${cm(del.dy)} cm` : "–"}</td></tr>
          <tr><td>Direction / distance</td><td>{del ? `${del.dir}; ${cm(del.straight)} cm from start, path ${cm(del.path)} cm` : "–"}</td></tr>
          <tr><td>Current zone</td><td><b>{s?.zone ? `${s.zone.id} (Zone ${s.zone.zone})` : s?.outside ? "outside the floor" : "–"}</b></td></tr>
          <tr><td>Heading</td><td>{s?.heading == null ? "–" : `${Math.round(s.heading) % 360}° (0° = +Y, clockwise)`}</td></tr>
          <tr><td>Mode / source</td><td>{s ? `${s.modeLabel}: ${s.source}` : "–"}</td></tr>
          <tr><td>Tracking status</td><td className={s?.lost ? "bad" : ""}>{s ? (s.lost ? "TRACKING LOST: position held" : s.paused ? "paused" : s.trackStatus) : "–"}</td></tr>
          <tr><td>Uncertainty</td><td>{s?.sigma != null ? `±${f0(s.sigma)} mm (model estimate)` : "not calculated"}</td></tr>
          <tr><td>Accelerometer</td><td>{vec(s?.sensors.acc?.v)} {s?.sensors.acc?.unit}</td></tr>
          <tr><td>Gyroscope</td><td>{vec(s?.sensors.gyro?.v)} {s?.sensors.gyro?.unit}</td></tr>
          <tr><td>Orientation α β γ</td><td>{vec(s?.sensors.ori?.v)}</td></tr>
          <tr><td>Compass</td><td>{vec(s?.sensors.cmp?.v)}</td></tr>
        </tbody></table>
        {s?.msg && <p className="note">{s.msg}</p>}
        <p className="note">Updates received: {states}. Last state {age === null ? "never" : `${(age / 1000).toFixed(1)} s ago`}.</p>
      </div>
      <AccelPanel s={s} live={live} />
    </div>
  );
}

export function AreaView({ s }: { s: RemoteState | null }) {
  const a = s?.area;
  if (!s || !a || !a.corners.length) return <div className="m-card"><h3 className="m-title">Area and measurements</h3><p className="note">No corners marked yet. On the phone: Settings → Area corners.</p></div>;
  const f = roomFrame(a.corners, a.origin), hr = f && s.pos ? toRoom(f, s.pos) : null, sd = sides(a.corners, a.origin), n2 = (v: number | null) => (v === null ? "–" : v.toFixed(2));
  return (
    <div className="m-card">
      <h3 className="m-title">Area and measurements</h3>
      <AreaMap area={a} pos={s.pos} heading={s.heading} />
      {a.corners.length === 4 && sd && <p className="val">Area <b>{(polyArea(a.corners) / 1e6).toFixed(3)} m²</b>, perimeter {c1(perimeter(a.corners))} cm, sides {c1(sd.w)} × {c1(sd.d)} cm{a.closed ? `, corners tidied (drift gap ${c1(a.closed.gapMm)} cm)` : ""}</p>}
      {hr && <p className="val">Phone: {c1(hr.u)} cm along the orange line, {c1(hr.v)} cm away from it</p>}
      <table><thead><tr><td>Corner</td><td>X / Y (cm)</td><td>Acceleration x / y / z (m/s²)</td></tr></thead><tbody>
        {a.corners.map((c, i) => <tr key={c.id}><td>C{c.id}{i === a.origin ? " (orange line starts here)" : ""}</td><td>{c1(c.x)} / {c1(c.y)}</td><td>{c.acc.source === "placed by hand" ? "placed by hand" : `${n2(c.acc.x)} / ${n2(c.acc.y)} / ${n2(c.acc.z)}`}</td></tr>)}
      </tbody></table>
      {a.marks.length > 0 && <table><thead><tr><td>Spot</td><td>Along (cm)</td><td>Away (cm)</td><td>From corner (cm)</td><td>In area</td></tr></thead><tbody>
        {a.marks.map((m) => <tr key={m.id}><td>M{m.id}</td><td>{c1(m.u)}</td><td>{c1(m.v)}</td><td>{c1(m.dist)}</td><td>{m.inside ? "yes" : "no"}</td></tr>)}
      </tbody></table>}
    </div>
  );
}
