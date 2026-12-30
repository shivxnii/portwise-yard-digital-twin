import type { SensorKind, SensorReading } from "@shared";

export interface SensorGroup {
  kind: SensorKind;
  title: string;
  /** What it tells the system. */
  measures: string;
  /** What it is on the crane / gate. */
  hardware: string;
  accent: "blue" | "red" | "yellow";
}

/** The sensor types of the hardware plan, in the order they are shown. */
export const SENSOR_GROUPS: SensorGroup[] = [
  { kind: "rfid", title: "Gate tag readers (RFID)", measures: "Identifies each container as it enters and leaves the yard", hardware: "UHF reader + antenna at the in and out lanes", accent: "red" },
  { kind: "heartbeat", title: "Crane controller boards (ESP32)", measures: "Controller on each crane: alive, firmware, signal", hardware: "One ESP32 per RTG crane", accent: "blue" },
  { kind: "encoder", title: "Movement counters (encoders)", measures: "How far the gantry, trolley and hoist have moved", hardware: "Incremental encoders on the drives", accent: "yellow" },
  { kind: "uwb", title: "Position radio (UWB)", measures: "Absolute position of the spreader in the yard", hardware: "UWB tag on the spreader, anchors on the fence", accent: "blue" },
  { kind: "imu", title: "Swing sensor (IMU)", measures: "Swing of the load and landing impacts", hardware: "Accelerometer + gyro on the spreader", accent: "red" },
  { kind: "hoist", title: "Height and weight sensors", measures: "Spreader height above ground and the weight it carries", hardware: "Laser or draw-wire sensor + load cell", accent: "yellow" },
  { kind: "spreader", title: "Container grip switches", measures: "Locked on a container, or landed on the ground", hardware: "Twist-lock and landing switches on the spreader", accent: "blue" },
];

const n = (v: unknown, d = 1): string => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(d) : "–");

/** One short line describing the latest reading. */
export function summarise(s: SensorReading): string {
  const l = s.last;
  if (!s.seen || !l) return "";
  switch (s.kind) {
    case "encoder": return `gantry ${n(l.gantry, 0)} · trolley ${n(l.trolley, 0)} · hoist ${n(l.hoist, 0)} counts`;
    case "imu": return `acceleration z ${n(l.az, 2)} m/s² · swing x ${n(l.ax, 2)}, y ${n(l.ay, 2)}`;
    case "uwb": return `x ${n(l.x)} m · y ${n(l.y)} m${typeof l.quality === "number" ? ` · signal ${Math.round(l.quality * 100)}%` : ""}`;
    case "hoist": return `height ${n(l.z, 2)} m${typeof l.loadKg === "number" ? ` · load ${Math.round(l.loadKg).toLocaleString()} kg` : ""}`;
    case "spreader": return `${l.locked ? "locked" : "unlocked"} · ${l.landed ? "landed" : "in the air"}`;
    case "heartbeat": return `firmware ${String(l.fw ?? "–")}${typeof l.rssi === "number" ? ` · Wi-Fi ${l.rssi} dBm` : ""}`;
    case "rfid": return s.total ? `${s.total} scans · last tag ${String(l.tag ?? "").slice(0, 10)}…` : "no scans yet";
  }
}

export function unitLabel(s: SensorReading): string {
  if (s.craneId) return s.craneId;
  return s.dev ?? s.key.split(":")[0];
}
