/**
 * Wire format for everything that talks to the yard: ESP32 crane nodes, gate RFID readers, truck tags,
 * and the built-in simulator (which produces exactly the same messages). One JSON object per reading.
 * `ts` is optional (ms since epoch); without it the server stamps arrival time.
 *
 * Crane messages carry `crane` (e.g. "RTG-A"); a device registered in server config may omit it.
 */
export interface BaseMsg { v?: 1; dev: string; ts?: number; seq?: number; crane?: string }

/** Cumulative incremental-encoder counts. Calibration (m per tick) lives in server/config/cranes.json. */
export interface EncoderMsg extends BaseMsg { type: "encoder"; gantry: number; trolley: number; hoist: number }
/** Spreader-mounted IMU. Accelerations m/s^2 in the yard-aligned frame (X east, Y north, Z up) incl. gravity on az; gyro rad/s. */
export interface ImuMsg extends BaseMsg { type: "imu"; ax: number; ay: number; az: number; gx: number; gy: number; gz: number }
/** UWB position of a tag. entity=crane: tag on the spreader. entity=truck: tag on the tractor. */
export interface UwbMsg extends BaseMsg { type: "uwb"; entity: "crane" | "truck"; id: string; x: number; y: number; z?: number; quality?: number }
/** Absolute hoist measurement (laser / draw-wire): spreader underside height above ground, plus load cell. */
export interface HoistMsg extends BaseMsg { type: "hoist"; z: number; loadKg?: number }
/** Twist-lock + landing-pad switches on the spreader. */
export interface SpreaderMsg extends BaseMsg { type: "spreader"; locked: boolean; landed: boolean; sizeFt?: 20 | 40 }
export interface RfidMsg extends BaseMsg { type: "rfid"; reader: string; location: "gate-in" | "gate-out" | "spreader"; tag: string; rssi?: number; truckId?: string }
export interface HeartbeatMsg extends BaseMsg { type: "heartbeat"; fw?: string; battery?: number; rssi?: number }

export type SensorMsg = EncoderMsg | ImuMsg | UwbMsg | HoistMsg | SpreaderMsg | RfidMsg | HeartbeatMsg;

export const G = 9.80665;
