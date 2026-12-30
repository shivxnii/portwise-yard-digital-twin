/** Domain types shared by the backend, the simulator and the 3D front end. Units: metres, seconds, milliseconds since epoch for timestamps. */

export type SizeFt = 20 | 40;
export type Category = "import" | "export" | "empty" | "reefer";
export type BoxType = "GP" | "HC" | "RF"; // general purpose, high cube, reefer

export interface Vec3 { x: number; y: number; z: number }
export interface Vec2 { x: number; y: number }

/** A stacking position. `bay` is the ISO 6346 bay label: odd (01,03,...) for 20 ft boxes, even (02,04,...) for 40 ft boxes that straddle two 20 ft bays. */
export interface SlotAddr { block: string; bay: number; row: number; tier: number }

export type Location =
  | { kind: "expected" }
  | { kind: "gate" }
  | { kind: "truck"; truckId: string }
  | { kind: "slot"; block: string; bay: number; row: number; tier: number }
  | { kind: "crane"; craneId: string }
  | { kind: "ground"; x: number; y: number } // set down outside any slot (needs operator review)
  | { kind: "out" };

export type ContainerStatus = "expected" | "at_gate" | "on_truck" | "in_yard" | "on_crane" | "departed";

export interface Container {
  id: string; // ISO 6346, no spaces
  tag: string; // RFID EPC (hex)
  sizeFt: SizeFt;
  type: BoxType;
  category: Category;
  line: string; // owner / shipping line code
  weightKg: number;
  cargo: string;
  status: ContainerStatus;
  location: Location;
  /** Slot the planner suggested for the next placement (if any). */
  planned?: SlotAddr | null;
  arrivedAt?: number;
  plannedOutAt?: number;
  updatedAt: number;
}

export type EventType =
  | "registered" | "gate_in" | "assigned" | "picked" | "placed" | "gate_out" | "alert" | "corrected";

export interface ContainerEvent {
  id: number;
  ts: number;
  type: EventType;
  containerId: string;
  /** Present on events that carry a full container record (registered). */
  container?: Container;
  from?: Location;
  to?: Location;
  craneId?: string;
  jobId?: string;
  truckId?: string;
  readerId?: string;
  /** Position evidence (yard metres) and placement confidence 0..1. */
  pos?: Vec3;
  confidence?: number;
  severity?: "info" | "warn" | "critical";
  note?: string;
}

export type JobType = "gate_in" | "gate_out" | "relocate" | "rehandle";
export type JobStatus = "queued" | "active" | "done" | "failed" | "cancelled";
export interface Job {
  id: string;
  type: JobType;
  containerId: string;
  craneId: string;
  from: Location;
  to: Location; // slot, truck or out
  status: JobStatus;
  createdAt: number;
  startedAt?: number;
  doneAt?: number;
  note?: string;
  /** Rehandle jobs belong to the retrieval that needed the box moved. */
  parentJobId?: string;
  /** Jobs that must be finished first (e.g. boxes stacked on top have to be moved before retrieval). */
  dependsOn?: string[];
  truckId?: string;
  /** Where the sensors actually saw it placed, when that differs from `to`. */
  actual?: Location;
}

export type CranePhase = "offline" | "idle" | "travelling" | "lowering" | "locked" | "lifting" | "transporting" | "landing" | "releasing";
export type SensorHealth = "ok" | "degraded" | "offline";

export interface CraneState {
  id: string;
  blockId: string;
  /** Spreader position in yard metres: x/y = centre of the spreader, z = underside of the spreader (= top face of the box it holds). */
  pos: Vec3;
  gantryX: number;
  trolleyY: number;
  hoistZ: number;
  velocity: Vec3;
  /** Rope swing angle in radians about the two horizontal axes (from the spreader IMU). */
  swingX: number;
  swingY: number;
  locked: boolean;
  landed: boolean;
  phase: CranePhase;
  carrying: string | null;
  jobId: string | null;
  health: SensorHealth;
  lastMsgAt: number;
  uwbQuality: number;
}

export interface TruckState {
  id: string;
  pos: Vec2;
  heading: number; // radians, 0 = +x
  speed: number;
  carrying: string | null;
  lastSeenAt: number;
}

export interface Alert { id: number; ts: number; severity: "info" | "warn" | "critical"; code: string; message: string; containerId?: string; craneId?: string }

export interface DeviceStatus {
  id: string;
  kind: "crane-node" | "gate-reader" | "truck-tag";
  craneId?: string;
  mode: "simulated" | "hardware";
  lastSeenAt: number;
  msgRate: number; // messages/s over the last window
  health: SensorHealth;
  firmware?: string;
  lastError?: string;
}

export type SensorKind = "encoder" | "imu" | "uwb" | "hoist" | "spreader" | "heartbeat" | "rfid";

/** One physical sensor (or one gate reader) as seen by the server, for the sensor status checks. */
export interface SensorReading {
  key: string;
  kind: SensorKind;
  /** ESP32 / reader id that sent the data, null if nothing has ever arrived. */
  dev: string | null;
  craneId?: string;
  /** false until the first message ever arrives. */
  seen: boolean;
  /** Time of the last message (for rfid: the last scan), 0 if none. */
  lastAt: number;
  /** Age of the last sign of life in ms (for gate readers the heartbeat, for others the last reading). */
  ageMs: number;
  /** Messages per second over the last few samples (0 for rfid). */
  ratePerS: number;
  /** Total messages received (rfid: total scans). */
  total: number;
  health: SensorHealth;
  note?: string;
  /** Last reading, without routing fields. */
  last?: Record<string, unknown>;
}

/** How the sensors of one crane agree with each other, for checking calibration and mapping. Numbers are null until the sensor has reported. */
export interface MappingCrane {
  craneId: string;
  /** Last raw encoder counts as sent by the ESP32. */
  raw: { gantry: number; trolley: number; hoist: number } | null;
  /** Position from encoder counts and the current calibration alone (metres, yard frame; z = spreader underside height). */
  encoder: { x: number; y: number; z: number } | null;
  /** UWB position (lightly smoothed) and signal quality 0..1. */
  uwb: { x: number; y: number; quality: number } | null;
  /** Hoist sensor height, if one is reporting. */
  hoistZ: number | null;
  /** What the filter had to add to the encoder position to agree with UWB: a large value means the calibration is off. */
  bias: { x: number; y: number; z: number };
  /** Final position used for the 3D twin. */
  fused: { x: number; y: number; z: number };
  /** Distance between the raw UWB position and the fused one (m). */
  uwbGap: number | null;
  /** Slot cell the spreader is above right now, and how far off its centre (m). */
  slot: { addr: string; dx: number; dy: number } | null;
  ageMs: { encoder: number | null; uwb: number | null; hoist: number | null };
  uwbStats: { accepted: number; rejected: number; resync: number };
  calibration: { gantry: { mPerTick: number; zeroX: number }; trolley: { mPerTick: number; zeroY: number }; hoist: { mPerTick: number; ropeZero: number }; trolleyZ: number };
  /** good: encoders and UWB agree within 0.3 m; check: up to 1 m; bad: more; unknown: not enough data. */
  quality: "good" | "check" | "bad" | "unknown";
}

export interface SensorReport { now: number; sensors: SensorReading[] }

export interface Kpis {
  containersInYard: number;
  teuInYard: number;
  utilization: number; // 0..1 of slot cells
  movesLastHour: number;
  gateInToday: number;
  gateOutToday: number;
  activeJobs: number;
  queuedJobs: number;
  avgPlacementConfidence: number;
  openAlerts: number;
  blocks: Array<{ id: string; fill: number; teu: number; capacityTeu: number; category: Category }>;
}
