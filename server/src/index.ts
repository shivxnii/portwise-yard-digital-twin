import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import { createRuntime } from "./runtime";
import { buildApi } from "./api/http";
import { attachWs } from "./api/ws";
import { PhoneStore, pairingKey } from "./phone/store";
import { startPhoneServer } from "./phone/server";
import { phoneApi, isLocal } from "./phone/api";
import { createRelay } from "./imu/relay";
import { serveTracker } from "./imu/static";

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 8787);
const rt = createRuntime();
const phones = new PhoneStore();
const phonePort = Number(process.env.PHONE_PORT ?? 8443);
const dataDir = path.resolve(here, "../data");
const phoneKey = pairingKey(dataDir);
// Mounted ahead of the yard API so these routes never get its open CORS headers.
const app = express();
app.use("/api/phones", phoneApi(phones, phoneKey, phonePort));
app.use(buildApi(rt));
serveTracker(app);

// Serve the built web app too when it exists (production-style run: `npm run build && npm start`).
const dist = path.resolve(here, "../../web-portwise/dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

const server = http.createServer(app);
attachWs(server, rt);
const relay = createRelay((m) => console.log("[tracker]", m));
relay.attach(server, (req) => (isLocal(req) ? ["dash", "phone"] : []));
rt.start();
startPhoneServer(phones, phoneKey, dataDir, phonePort, relay);
server.listen(port, () => {
  const e = rt.engine;
  console.log(`[yard] mode=${rt.mode} port=${port} containers=${e.inv.containers.size} events=${e.inv.lastEventId} sim x${rt.sim.controls.speed}`);
  console.log(`[yard] REST http://localhost:${port}/api/health   WS ws://localhost:${port}/ws (UI)  ws://localhost:${port}/ingest (devices)`);
});
const quit = () => { rt.stop(); server.close(); process.exit(0); };
process.on("SIGINT", quit); process.on("SIGTERM", quit);
