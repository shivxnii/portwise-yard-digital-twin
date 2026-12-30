import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import express, { type Express } from "express";
import selfsigned from "selfsigned";
import { z } from "zod";
import { PHONE_PAGE } from "./page";
import { PhoneStore } from "./store";
import { serveTracker } from "../imu/static";
import type { createRelay } from "../imu/relay";

const Body = z.object({
  key: z.string(),
  id: z.string().min(1).max(40),
  name: z.string().min(1).max(30),
  fix: z.object({
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    accuracy: z.number().min(0),
    speed: z.number().nullable(),
    ts: z.number(),
  }),
});

/** Everything the phone can reach: the indoor tracker, the GPS sharing page and its two posts. The yard API is not exposed here. */
export function buildPhoneApp(store: PhoneStore, key: string): Express {
  const app = express();
  app.use(express.json({ limit: "4kb" }));
  serveTracker(app);
  app.get("/", (_, res) => res.type("html").send(PHONE_PAGE));
  app.post("/location", (req, res) => {
    const b = Body.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: "bad location" });
    if (b.data.key !== key) return res.status(403).json({ error: "wrong key" });
    store.update(b.data.id, b.data.name, b.data.fix);
    res.json({ ok: true });
  });
  app.post("/stop", (req, res) => {
    if (req.body?.key !== key) return res.status(403).json({ error: "wrong key" });
    store.stop(String(req.body.id));
    res.json({ ok: true });
  });
  return app;
}

/** This computer's addresses on the local network, the likely Wi-Fi ones first. */
export function lanAddresses(): string[] {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
    (list ?? []).filter((a) => a.family === "IPv4" && !a.internal).map((a) => ({ name, ip: a.address })));
  const virtual = /virtual|vmware|vbox|docker|veth|br-|wsl|vethernet|tun|tap/i;
  return all.sort((a, b) => Number(virtual.test(a.name)) - Number(virtual.test(b.name))).map((a) => a.ip);
}

/** Phones only give their location to https pages, so make a certificate for this computer (reused while its address is unchanged). */
function certificate(dir: string, ips: string[]): { key: string; cert: string } {
  const file = path.join(dir, "phone-cert.json");
  try {
    const c = JSON.parse(fs.readFileSync(file, "utf8"));
    if (ips.every((ip) => c.ips.includes(ip)) && c.until > Date.now()) return c;
  } catch { /* first run */ }
  const pems = selfsigned.generate([{ name: "commonName", value: "portwise-phone" }], {
    days: 365, keySize: 2048, algorithm: "sha256",
    extensions: [{ name: "subjectAltName", altNames: [{ type: 2, value: "localhost" }, ...ips.map((ip) => ({ type: 7, ip }))] }],
  });
  const c = { key: pems.private, cert: pems.cert, ips, until: Date.now() + 360 * 86400_000 };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(c), { mode: 0o600 });
  return c;
}

export function startPhoneServer(store: PhoneStore, key: string, dir: string, port: number, relay: ReturnType<typeof createRelay>): https.Server {
  const server = https.createServer(certificate(dir, lanAddresses()), buildPhoneApp(store, key));
  // Over the network a socket needs the pairing key, and may only send as a phone, never watch.
  relay.attach(server, (req) => (new URL(req.url ?? "/", "https://x").searchParams.get("k") === key ? ["phone"] : []));
  server.on("error", (e) => console.warn(`[phone] could not listen on ${port}: ${e.message}`));
  server.listen(port, () => console.log(`[phone] sharing page ready on https port ${port}; open Phone in the app for the link`));
  return server;
}
