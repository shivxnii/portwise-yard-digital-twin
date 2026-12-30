import { WebSocketServer, WebSocket } from "ws";
import type { IncomingMessage, Server } from "node:http";

/*
 * Live link between the indoor tracker on a phone and the dashboard on the computer (path /imu-ws).
 *  - A phone registers with {t:"hello", role:"phone", sid, info}; it then sends JSON state messages and binary JPEG camera frames.
 *  - A dashboard registers with {t:"hello", role:"dash"} and subscribes to exactly ONE phone session with {t:"select", sid}.
 * One relay serves both the https port (phones) and the yard port (dashboard); each attach says who may connect and as what.
 * Nothing is stored on disk.
 */
export const RELAY_PATH = "/imu-ws";
export type Role = "phone" | "dash";
interface Phone { ws: WebSocket; sid: string; info: Record<string, unknown>; seen: number; since: number; last: string | null }
const MAX_BUFFERED = 1_500_000; // bytes: a slow dashboard drops frames instead of building up lag

export function createRelay(log: (m: string) => void = () => {}) {
  const phones = new Map<string, Phone>(), dashes = new Map<WebSocket, { sid: string | null }>(), role = new WeakMap<WebSocket, { r: Role; sid?: string }>();
  const send = (ws: WebSocket, m: unknown) => { if (ws.readyState === WebSocket.OPEN) ws.send(typeof m === "string" ? m : JSON.stringify(m)); };
  const phoneList = () => [...phones.values()].map((p) => ({ sid: p.sid, info: p.info, seen: p.seen, since: p.since }));
  const tellDashes = () => { const m = { t: "phones", list: phoneList() }; dashes.forEach((_, ws) => send(ws, m)); };
  const tellPhones = () => { const n = dashes.size; phones.forEach((p) => send(p.ws, { t: "ack", dashboards: n })); };

  function serve(ws: WebSocket, req: IncomingMessage, roles: Role[]) {
    let alive = true; ws.on("pong", () => { alive = true; });
    const beat = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; try { ws.ping(); } catch { /* closed */ } }, 15000);

    ws.on("message", (data, isBinary) => {
      const me = role.get(ws);
      if (isBinary) { // camera frame from a phone: forward to dashboards watching this phone only
        if (me?.r !== "phone") return;
        dashes.forEach((d, dws) => { if (d.sid === me.sid && dws.readyState === WebSocket.OPEN && dws.bufferedAmount < MAX_BUFFERED) dws.send(data, { binary: true }); });
        const p = phones.get(me.sid!); if (p) p.seen = Date.now();
        return;
      }
      let m: any; try { m = JSON.parse(data.toString()); } catch { return; }
      if (!m || typeof m !== "object") return;
      if (m.t === "hello" && !roles.includes(m.role)) { ws.close(1008, "not allowed"); return; }
      if (m.t === "hello" && m.role === "phone" && typeof m.sid === "string") {
        const old = phones.get(m.sid); if (old && old.ws !== ws) old.ws.terminate();
        phones.set(m.sid, { ws, sid: m.sid, info: m.info ?? {}, seen: Date.now(), since: Date.now(), last: null });
        role.set(ws, { r: "phone", sid: m.sid });
        log(`phone ${m.sid.slice(0, 8)} connected from ${req.socket.remoteAddress}`);
        tellDashes(); tellPhones();
      } else if (m.t === "hello" && m.role === "dash") {
        dashes.set(ws, { sid: null }); role.set(ws, { r: "dash" });
        send(ws, { t: "phones", list: phoneList() }); tellPhones();
      } else if (m.t === "select" && me?.r === "dash") {
        const d = dashes.get(ws)!; d.sid = typeof m.sid === "string" ? m.sid : null;
        const p = d.sid ? phones.get(d.sid) : null; if (p?.last) send(ws, p.last);
      } else if (m.t === "state" && me?.r === "phone") {
        const p = phones.get(me.sid!); if (!p) return;
        m.sid = me.sid; // the server, not the client, decides which session a message belongs to
        p.last = JSON.stringify(m); p.seen = Date.now();
        dashes.forEach((d, dws) => { if (d.sid === me.sid) send(dws, p.last); });
      }
    });

    ws.on("close", () => {
      clearInterval(beat); const me = role.get(ws);
      if (me?.r === "phone" && phones.get(me.sid!)?.ws === ws) { phones.delete(me.sid!); log(`phone ${me.sid!.slice(0, 8)} disconnected`); tellDashes(); dashes.forEach((d, dws) => { if (d.sid === me.sid) send(dws, { t: "gone", sid: me.sid }); }); }
      if (me?.r === "dash") { dashes.delete(ws); tellPhones(); }
    });
    ws.on("error", () => { /* handled by close */ });
  }

  return {
    /** Accept tracker sockets on `server`. `allow` returns the roles this request may take (empty = refused). */
    attach(server: Server, allow: (req: IncomingMessage) => Role[]) {
      const wss = new WebSocketServer({ noServer: true, maxPayload: 3 * 1024 * 1024 });
      server.on("upgrade", (req, socket, head) => {
        if ((req.url ?? "").split("?")[0] !== RELAY_PATH) return;
        const roles = allow(req);
        if (!roles.length) { socket.destroy(); return; }
        wss.handleUpgrade(req, socket, head, (ws) => serve(ws, req, roles));
      });
    },
  };
}
