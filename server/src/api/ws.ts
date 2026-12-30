import type { Server as HttpServer, IncomingMessage } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import type { Runtime } from "../runtime";
import { simStatus } from "./http";
import type { Container } from "@shared";

/**
 * /ws     browser clients: snapshot on connect, then deltas (container changes, events, jobs, alerts, 10 Hz poses, 1 Hz KPIs)
 * /ingest devices: JSON messages (one object or an array per frame), same format as POST /api/ingest
 */
export function attachWs(server: HttpServer, rt: Runtime): { close(): void } {
  const eng = rt.engine;
  const ui = new WebSocketServer({ noServer: true });
  const dev = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req: IncomingMessage, socket, head) => {
    const url = (req.url ?? "").split("?")[0];
    if (url === "/ws") ui.handleUpgrade(req, socket, head, (ws) => ui.emit("connection", ws, req));
    else if (url === "/ingest") dev.handleUpgrade(req, socket, head, (ws) => dev.emit("connection", ws, req));
    else if (url !== "/imu-ws") socket.destroy(); // /imu-ws belongs to the indoor tracker relay
  });

  const send = (ws: WebSocket, o: unknown) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o)); };
  const broadcast = (o: unknown) => { if (!ui.clients.size) return; const s = JSON.stringify(o); for (const c of ui.clients) if (c.readyState === c.OPEN) c.send(s); };

  const snapshot = () => ({
    t: "snapshot", now: eng.clock.now(), mode: rt.mode,
    containers: [...eng.inv.containers.values()].filter((c) => c.status !== "departed" || eng.clock.now() - c.updatedAt < 86400_000 * 2),
    jobs: eng.jobList(100), alerts: eng.alerts.slice(-60), events: eng.recent(80),
    cranes: eng.craneStates(), trucks: eng.truckStates(), kpi: eng.kpis(), devices: eng.deviceList(), sim: simStatus(rt),
  });

  ui.on("connection", (ws) => { send(ws, snapshot()); });

  // batch container changes so a burst of events is one frame
  const dirty = new Map<string, Container>();
  const evBuf: unknown[] = [];
  eng.on("container", (c: Container) => { dirty.set(c.id, c); });
  eng.on("event", (e) => { evBuf.push(e); });
  eng.on("job", (j) => broadcast({ t: "job", job: j }));
  eng.on("alert", (a) => broadcast({ t: "alert", alert: a }));

  const flush = setInterval(() => {
    if (dirty.size) { broadcast({ t: "containers", items: [...dirty.values()] }); dirty.clear(); }
    if (evBuf.length) { broadcast({ t: "events", items: evBuf.splice(0) }); }
  }, 100);
  const poses = setInterval(() => {
    broadcast({
      t: "poses", now: eng.clock.now(),
      cranes: eng.craneStates(),
      trucks: eng.truckStates().map((x) => ({ id: x.id, pos: x.pos, heading: x.heading, speed: x.speed, carrying: x.carrying })),
    });
  }, 100);
  const slow = setInterval(() => broadcast({ t: "status", now: eng.clock.now(), kpi: eng.kpis(), devices: eng.deviceList(), sim: simStatus(rt) }), 1000);

  dev.on("connection", (ws) => {
    ws.on("message", (data) => {
      let j: unknown;
      try { j = JSON.parse(data.toString()); } catch { return send(ws, { ok: false, error: "invalid JSON" }); }
      const arr = Array.isArray(j) ? j : [j];
      let rejected = 0; let last = "";
      for (const m of arr) { const r = eng.ingest(m, "ws"); if (!r.ok) { rejected++; last = r.error ?? ""; } }
      if (rejected) send(ws, { ok: false, rejected, error: last });
    });
  });

  return { close() { clearInterval(flush); clearInterval(poses); clearInterval(slow); ui.close(); dev.close(); } };
}
