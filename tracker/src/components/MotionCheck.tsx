import { useEffect, useState } from "react";
import { tracker } from "../tracking/tracker";
import { manager } from "../sensors/sensorManager";

type D = ReturnType<typeof tracker.debug>;
const f = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "–");

/** Live view of what the movement engine receives, with a plain verdict and a report to copy. */
export default function MotionCheck() {
  const [d, setD] = useState<D>(() => tracker.debug()), [peak, setPeak] = useState(0), [copied, setCopied] = useState(false);
  useEffect(() => { const id = window.setInterval(() => { const x = tracker.debug(); setD(x); setPeak((p) => Math.max(x.push, p * 0.97)); }, 200); return () => window.clearInterval(id); }, []);
  const on = d.status === "tracking" || d.status === "paused", bar = (v: number, max: number) => Math.min(100, (v / max) * 100) + "%";
  const views = manager.getSnapshot().views, src = (k: string) => views.find((v) => v.key === k);
  const verdict = !on ? "Start tracking first, then push the phone."
    : d.status === "paused" ? "Orientation mode: movement is not measured. Tap the map to place yourself."
    : d.ignoring ? "Ignoring movement for a moment: the phone is turning extremely fast."
    : d.stroke ? "Heard it. The phone is moving and the dot follows."
    : peak > d.pushNeeded ? "The phone felt a push above the limit, so the dot should move."
    : "Push the phone about 20 cm. The blue bar must pass the white line. If it never does, the phone's motion sensor is too weak or switched off for this browser.";
  const report = () => {
    const txt = JSON.stringify({ when: new Date().toISOString(), ua: navigator.userAgent, check: d, sensors: Object.fromEntries(views.map((v) => [v.key, { src: v.src, kind: v.kind, unit: v.unit, hz: v.hz, status: v.status }])) }, null, 1);
    void navigator.clipboard?.writeText(txt).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2500); }, () => window.prompt("Copy this report:", txt));
  };
  return (
    <div className="a-card">
      <p><b>Movement check.</b> {verdict}</p>
      <div className="a-meter" aria-label="Push strength"><i style={{ width: bar(d.push, d.pushNeeded * 3) }} /><u style={{ left: bar(d.pushNeeded, d.pushNeeded * 3) }} /></div>
      <small className="a-note">Push strength {f(d.push)} m/s² (needs {f(d.pushNeeded)}). Highest in the last seconds: {f(peak)}.</small>
      <table><tbody>
        <tr><td>Accelerometer</td><td>{src("acc")?.src || "none"} · {d.accKind}</td></tr>
        <tr><td>Gyroscope</td><td>{d.gyroLive ? `${f(d.gyro, 0)} °/s` : "not delivering"}{d.gyroBad ? " · does not match the orientation sensor, ignored" : ""}</td></tr>
        <tr><td>Turning (orientation)</td><td>{f(d.oriRate, 0)} °/s</td></tr>
        <tr><td>Phone tilt (β, γ)</td><td>{f(d.tilt[0], 0)}°, {f(d.tilt[1], 0)}°</td></tr>
        <tr><td>Speed now</td><td>{f(d.speed / 10, 1)} cm/s</td></tr>
        <tr><td>Last push</td><td>{d.last ? `${f(d.last.cm, 1)} cm, peak ${f(d.last.peak)} m/s²` : "none yet"}</td></tr>
      </tbody></table>
      <button className="a-btn ghost" onClick={report}>{copied ? "Report copied ✓" : "Copy report"}</button>
    </div>
  );
}
