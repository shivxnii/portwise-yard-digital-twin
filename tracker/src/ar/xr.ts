import { tracker } from "../tracking/tracker";
import { modeStore } from "../tracking/mode";
import { camera } from "../camera/cameraManager";
import { ArFloorMapper } from "./pose";

/*
 * ARCore position tracking through WebXR (Chrome on Android).
 *
 * ARCore is Google's production visual-inertial odometry: it fuses the rear camera and the gyroscope/accelerometer and returns the phone's
 * 6-DoF pose in metres. This is the in-browser counterpart of OpenVINS / VINS-Fusion / ORB-SLAM3, which are native C++/ROS programs that
 * need a calibrated camera-IMU rig and cannot run inside a phone web page.
 *
 * Needs: Chrome on an ARCore-supported Android phone ("Google Play Services for AR" installed), HTTPS, and a tap to start.
 * Camera and IMU timestamps, calibration and drift handling are all done inside ARCore; this file only reads the pose.
 */
export type ArStatus = "unsupported" | "checking" | "ready" | "starting" | "running" | "error";
export interface ArState { status: ArStatus; msg: string; lost: boolean; frames: number; fps: number; emulated: boolean; lastPoseAt: number }

const SEND_MS = 50;      // push to the tracker/UI at 20 Hz; poses arrive at the camera rate (30-60 Hz)
const LOST_AFTER_MS = 700;

class ArStore {
  private st: ArState = { status: "checking", msg: "Checking WebXR support…", lost: false, frames: 0, fps: 0, emulated: false, lastPoseAt: 0 };
  private ls = new Set<() => void>();
  private session: any = null; private refSpace: any = null; private mapper = new ArFloorMapper();
  private overlay: HTMLDivElement | null = null; private mini: HTMLCanvasElement | null = null; private txt: HTMLDivElement | null = null;
  private lastSend = 0; private fpsT = 0; private fpsN = 0; private lastMapped: { x: number; y: number } | null = null; private lostTimer = 0;
  private lastRaw: { pos: { x: number; y: number; z: number }; q: { x: number; y: number; z: number; w: number } } | null = null;
  constructor() { void this.check(); }
  subscribe = (l: () => void) => { this.ls.add(l); return () => { this.ls.delete(l); }; };
  getSnapshot = () => this.st;
  private set(p: Partial<ArState>) { this.st = { ...this.st, ...p }; this.ls.forEach((l) => l()); }

  async check() {
    const xr = (typeof navigator !== "undefined" ? (navigator as any).xr : undefined);
    if (typeof window !== "undefined" && !window.isSecureContext) { this.set({ status: "unsupported", msg: "WebXR needs HTTPS. Open the https:// address." }); return; }
    if (!xr) { this.set({ status: "unsupported", msg: "This browser has no WebXR. Use Chrome on an Android phone that supports ARCore." }); return; }
    try {
      const ok = await xr.isSessionSupported("immersive-ar");
      this.set(ok ? { status: "ready", msg: "ARCore tracking is available on this phone." } : { status: "unsupported", msg: "WebXR is present but immersive-ar is not supported. Install or update “Google Play Services for AR” and use Chrome." });
    } catch (e: any) { this.set({ status: "unsupported", msg: "WebXR check failed: " + (e?.message || e) }); }
  }

  /** Must be called directly from a tap. */
  async start() {
    if (this.st.status === "starting" || this.st.status === "running") return;
    const xr = (navigator as any).xr;
    if (!xr) { await this.check(); return; }
    this.set({ status: "starting", msg: "Starting ARCore…", lost: false, frames: 0, fps: 0 });
    try {
      if (camera.getSnapshot().status !== "idle") camera.stop(); // the page's own camera preview and ARCore cannot share the rear camera
      modeStore.set("ar");
      this.buildOverlay();
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl", { xrCompatible: true, alpha: true }) as WebGLRenderingContext | null;
      if (!gl) throw new Error("WebGL is not available.");
      const session = await xr.requestSession("immersive-ar", { requiredFeatures: ["local"], optionalFeatures: ["dom-overlay"], domOverlay: { root: this.overlay } });
      this.session = session;
      session.addEventListener("end", () => this.onEnd());
      await session.updateRenderState({ baseLayer: new (window as any).XRWebGLLayer(session, gl, { alpha: true }) });
      this.refSpace = await session.requestReferenceSpace("local");
      this.mapper = new ArFloorMapper(); this.lastMapped = null; this.lastRaw = null;
      this.lostTimer = window.setInterval(() => this.watchLost(), 250);
      this.set({ status: "running", msg: "ARCore is running. Hold the phone 30–60 cm above a textured surface and move slowly.", lost: false });
      session.requestAnimationFrame((t: number, f: any) => this.onFrame(t, f, gl));
    } catch (e: any) {
      this.hideOverlay(); this.session = null;
      this.set({ status: "error", msg: "Could not start ARCore: " + (e?.name ? e.name + ": " : "") + (e?.message || e) });
    }
  }
  stop() { try { this.session?.end(); } catch { /* ignore */ } }
  /** Make the phone's current place the floor start point (default X 600, Y 600 mm), facing the declared start heading. */
  zero() {
    if (!this.lastRaw) return;
    const t = tracker.getSnapshot();
    this.mapper.zero(this.lastRaw.pos, this.lastRaw.q, t.start, t.startHeading);
    tracker.arReset();
    this.lastMapped = null;
  }
  private onEnd() {
    window.clearInterval(this.lostTimer); this.hideOverlay(); this.session = null; this.refSpace = null;
    tracker.arStop();
    this.set({ status: "ready", msg: "AR session ended. The last position is kept on the map.", lost: false, fps: 0 });
  }
  private watchLost() {
    if (this.st.status !== "running") return;
    const lost = performance.now() - this.st.lastPoseAt > LOST_AFTER_MS;
    if (lost !== this.st.lost) this.set({ lost, msg: lost ? "ARCore lost tracking (too close to the floor, too dark, blurred or featureless). The last position is held. Lift the phone and point it at a textured area." : "ARCore tracking recovered." });
  }

  private onFrame(_t: number, frame: any, gl: WebGLRenderingContext) {
    const session = frame.session; if (!session || this.session !== session) return;
    session.requestAnimationFrame((t: number, f: any) => this.onFrame(t, f, gl));
    const layer = session.renderState.baseLayer;
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); // the camera image is composited behind this
    const pose = frame.getViewerPose(this.refSpace);
    const now = performance.now();
    this.fpsN++; if (now - this.fpsT > 1000) { this.set({ fps: Math.round((this.fpsN * 1000) / (now - this.fpsT)) }); this.fpsT = now; this.fpsN = 0; }
    if (!pose || pose.emulatedPosition) { if (this.st.emulated !== !!pose) this.set({ emulated: !!pose }); return; } // no 6-DoF fix this frame: keep the last position
    const p = pose.transform.position, o = pose.transform.orientation;
    this.lastRaw = { pos: { x: p.x, y: p.y, z: p.z }, q: { x: o.x, y: o.y, z: o.z, w: o.w } };
    if (!this.mapper.zeroed) { const t = tracker.getSnapshot(); this.mapper.zero(this.lastRaw.pos, this.lastRaw.q, t.start, t.startHeading); }
    const m = this.mapper.map(this.lastRaw.pos, this.lastRaw.q);
    this.lastMapped = m.pos;
    this.st = { ...this.st, lastPoseAt: now, frames: this.st.frames + 1 };
    if (now - this.lastSend >= SEND_MS) {
      this.lastSend = now;
      tracker.arUpdate({ pos: m.pos, heading: m.heading, z: m.z });
      if (this.st.lost || this.st.emulated) this.set({ lost: false, emulated: false, msg: "ARCore tracking recovered." }); else this.set({});
      this.drawOverlay();
    }
  }

  /* ---- the on-screen overlay shown while the camera view covers the page ---- */
  private buildOverlay() {
    if (this.overlay) { this.overlay.style.display = "flex"; return; }
    const root = document.createElement("div");
    root.style.cssText = "position:fixed;inset:0;display:flex;flex-direction:column;justify-content:space-between;padding:12px;font:15px system-ui,sans-serif;color:#fff;pointer-events:none";
    const txt = document.createElement("div"); txt.style.cssText = "background:rgba(0,0,0,.55);padding:8px 10px;border-radius:8px;white-space:pre-line;font-variant-numeric:tabular-nums";
    const mini = document.createElement("canvas"); mini.width = 240; mini.height = 240; mini.style.cssText = "width:150px;height:150px;align-self:flex-end;background:rgba(0,0,0,.45);border-radius:8px;border:1px solid rgba(255,255,255,.4);cursor:default";
    const bar = document.createElement("div"); bar.style.cssText = "display:flex;gap:10px;pointer-events:auto";
    const mk = (label: string, fn: () => void) => { const b = document.createElement("button"); b.textContent = label; b.style.cssText = "flex:1;padding:14px;font-size:16px;border-radius:8px;border:0;background:#0b6e8a;color:#fff"; b.addEventListener("beforexrselect", (e) => e.preventDefault()); b.addEventListener("click", fn); return b; };
    bar.append(mk("Zero here", () => this.zero()), mk("Stop AR", () => this.stop()));
    root.append(txt, mini, bar); document.body.appendChild(root);
    this.overlay = root; this.txt = txt; this.mini = mini;
  }
  private hideOverlay() { if (this.overlay) this.overlay.style.display = "none"; }
  private drawOverlay() {
    const t = tracker.getSnapshot(), p = t.pos; if (!this.txt || !this.mini) return;
    const dx = p ? p.x - t.start.x : 0, dy = p ? p.y - t.start.y : 0, c = (v: number) => (v >= 0 ? "+" : "") + (v / 10).toFixed(1);
    this.txt.textContent = `${this.st.lost ? "TRACKING LOST — holding last position" : "ARCore tracking"}\nΔX ${c(dx)} cm   ΔY ${c(dy)} cm   distance ${(Math.hypot(dx, dy) / 10).toFixed(1)} cm\nX ${p ? (p.x / 10).toFixed(1) : "–"} cm, Y ${p ? (p.y / 10).toFixed(1) : "–"} cm   heading ${t.heading === null ? "–" : Math.round(t.heading) + "°"}   ${this.st.fps} fps`;
    const g = this.mini.getContext("2d")!, W = this.mini.width, S = W / 1200;
    g.clearRect(0, 0, W, W); g.strokeStyle = "rgba(255,255,255,.35)"; g.lineWidth = 1; g.strokeRect(0.5, 0.5, W - 1, W - 1);
    g.beginPath(); g.moveTo(W / 2, 0); g.lineTo(W / 2, W); g.moveTo(0, W / 2); g.lineTo(W, W / 2); g.stroke();
    const X = (v: number) => Math.min(W, Math.max(0, v * S)), Y = (v: number) => W - Math.min(W, Math.max(0, v * S));
    g.strokeStyle = "#ffb454"; g.lineWidth = 2; g.beginPath(); t.trail.slice(-300).forEach((q, i) => (i ? g.lineTo(X(q.x), Y(q.y)) : g.moveTo(X(q.x), Y(q.y)))); g.stroke();
    g.strokeStyle = "#fff"; g.beginPath(); g.arc(X(t.start.x), Y(t.start.y), 6, 0, 7); g.stroke();
    if (p) { g.fillStyle = "#4fc1de"; g.beginPath(); g.arc(X(p.x), Y(p.y), 7, 0, 7); g.fill(); }
  }
}
export const arStore = new ArStore();
