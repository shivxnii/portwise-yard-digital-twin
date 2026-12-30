import type { IncomingMessage } from "node:http";
import { Router } from "express";
import QRCode from "qrcode";
import { lanAddresses } from "./server";
import type { PhoneStore } from "./store";

const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;

/** Positions, camera frames and the pairing link are private: only a browser on this computer may read them. */
export function isLocal(req: IncomingMessage): boolean {
  const from = [req.socket.remoteAddress ?? "", ...String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean)];
  const local = (url: string) => { try { return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname); } catch { return false; } };
  const origin = req.headers.origin; // set by browsers, so another website open on this computer is refused too
  return from.every((a) => LOOPBACK.test(a)) && local(`http://${req.headers.host}`) && (!origin || local(origin));
}

export function phoneApi(store: PhoneStore, key: string, port: number): Router {
  const r = Router();
  r.use((req, res, next) => { if (isLocal(req)) next(); else res.status(403).json({ error: "Open this page on the computer that runs the server (http://localhost:8080)." }); });
  r.get("/", (_, res) => res.json({ now: Date.now(), phones: store.list() }));
  r.get("/link", async (_, res) => {
    const bases = process.env.PHONE_PUBLIC_URL ? [process.env.PHONE_PUBLIC_URL.replace(/\/$/, "")] : lanAddresses().map((ip) => `https://${ip}:${port}`);
    const links = await Promise.all(bases.map(async (b) => { const url = `${b}/?key=${key}`; const trackerUrl = `${b}/tracker/?k=${key}#phone`;
      const qr = (u: string) => QRCode.toDataURL(u, { margin: 1, width: 240 });
      return { url, qr: await qr(url), trackerUrl, trackerQr: await qr(trackerUrl) }; }));
    res.json({ links });
  });
  // A header other sites cannot set without permission, so a random web page cannot wipe the paths.
  r.delete("/", (req, res) => { if (req.headers["x-yard-ui"] !== "1") return res.status(403).json({ error: "forbidden" }); store.clear(); res.json({ ok: true }); });
  return r;
}
