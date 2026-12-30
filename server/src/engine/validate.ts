import { z } from "zod";
import type { SensorMsg } from "@shared";

const base = { v: z.literal(1).optional(), dev: z.string().min(1).max(64), ts: z.number().optional(), seq: z.number().optional(), crane: z.string().optional() };
const num = z.number().finite();

export const sensorSchema = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("encoder"), gantry: num, trolley: num, hoist: num }),
  z.object({ ...base, type: z.literal("imu"), ax: num, ay: num, az: num, gx: num, gy: num, gz: num }),
  z.object({ ...base, type: z.literal("uwb"), entity: z.enum(["crane", "truck"]), id: z.string(), x: num, y: num, z: num.optional(), quality: num.optional() }),
  z.object({ ...base, type: z.literal("hoist"), z: num, loadKg: num.optional() }),
  z.object({ ...base, type: z.literal("spreader"), locked: z.boolean(), landed: z.boolean(), sizeFt: z.union([z.literal(20), z.literal(40)]).optional() }),
  z.object({ ...base, type: z.literal("rfid"), reader: z.string(), location: z.enum(["gate-in", "gate-out", "spreader"]), tag: z.string().min(4).max(64), rssi: num.optional(), truckId: z.string().optional() }),
  z.object({ ...base, type: z.literal("heartbeat"), fw: z.string().optional(), battery: num.optional(), rssi: num.optional() }),
]);

export function parseSensor(x: unknown): { ok: true; msg: SensorMsg } | { ok: false; error: string } {
  const r = sensorSchema.safeParse(x);
  if (r.success) return { ok: true, msg: r.data as SensorMsg };
  return { ok: false, error: r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ") };
}
