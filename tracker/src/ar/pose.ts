import type { Pt } from "../tracking/grid";

/*
 * WebXR pose -> floor map.
 *
 * WebXR "local" reference space: metres, Y up, the origin is where the session started, -Z is the direction the phone faced at that moment.
 * The floor map is: X to the right, Y up the map, heading in degrees CLOCKWISE from +Y (same convention as the rest of the app).
 * "Zero" stores the XR position and heading at the reference spot; every later pose is mapped to
 *     floor = start + Rot(startHeading - xrHeadingAtZero) * (xrPlanarPosition - xrPlanarPositionAtZero).
 */
export interface V3 { x: number; y: number; z: number }
export interface Quat { x: number; y: number; z: number; w: number }
export interface FloorPose { pos: Pt; heading: number; z: number }

const wrap360 = (d: number) => ((d % 360) + 360) % 360;
const RAD = Math.PI / 180;

/** Rotate vector v by unit quaternion q. */
export function rotate(q: Quat, v: V3): V3 {
  const ix = q.w * v.x + q.y * v.z - q.z * v.y, iy = q.w * v.y + q.z * v.x - q.x * v.z, iz = q.w * v.z + q.x * v.y - q.y * v.x, iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  return { x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y, y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z, z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x };
}

/**
 * Compass-style heading of the phone in the XR frame (0 = XR -Z, clockwise seen from above).
 * Phone flat (screen up): the direction of its top edge. Phone upright: the direction the camera looks. The two agree while the phone is
 * tipped up from flat to upright, so the heading does not jump.
 */
export function headingOf(q: Quat): number {
  const top = rotate(q, { x: 0, y: 1, z: 0 }), fwd = rotate(q, { x: 0, y: 0, z: -1 });
  const h = Math.hypot(top.x, top.z) >= Math.hypot(fwd.x, fwd.z) ? top : fwd;
  return wrap360(Math.atan2(h.x, -h.z) / RAD);
}

export class ArFloorMapper {
  private p0 = { x: 0, y: 0 }; private off = 0; private start: Pt = { x: 600, y: 600 }; private ready = false;
  get zeroed() { return this.ready; }
  /** Make the phone's current XR pose the floor point `start`, facing `startHeading` (degrees clockwise from +Y). */
  zero(pos: V3, q: Quat, start: Pt, startHeading: number) {
    this.p0 = { x: pos.x, y: -pos.z }; this.off = startHeading - headingOf(q); this.start = { ...start }; this.ready = true;
  }
  map(pos: V3, q: Quat): FloorPose {
    const dx = (pos.x - this.p0.x) * 1000, dy = (-pos.z - this.p0.y) * 1000, f = this.off * RAD, c = Math.cos(f), s = Math.sin(f);
    return { pos: { x: this.start.x + dx * c + dy * s, y: this.start.y - dx * s + dy * c }, heading: wrap360(headingOf(q) + this.off), z: pos.y * 1000 };
  }
}
