import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { createRuntime } from "../src/runtime";
import { buildApi } from "../src/api/http";
import { attachWs } from "../src/api/ws";

let server: http.Server, base = "", port = 0, rt: ReturnType<typeof createRuntime>, ws: { close(): void };
beforeAll(async () => {
  rt = createRuntime({ dataFile: null, seedCount: 300 });
  server = http.createServer(buildApi(rt)); ws = attachWs(server, rt);
  await new Promise<void>((r) => server.listen(0, r));
  port = (server.address() as AddressInfo).port; base = `http://127.0.0.1:${port}`;
});
afterAll(() => { ws.close(); server.close(); });
const j = async (path: string, init?: RequestInit) => { const r = await fetch(base + path, { ...init, headers: { "content-type": "application/json" } }); return { status: r.status, body: await r.json() as any }; };

describe("REST", () => {
  it("search by id, tag and partial id returns the exact location", async () => {
    const c = [...rt.engine.inv.containers.values()].find((x) => x.location.kind === "slot")!;
    for (const q of [c.id, c.tag, c.id.slice(0, 8).toLowerCase()]) {
      const r = await j(`/api/containers/search?q=${q}`);
      expect(r.body.results.some((x: any) => x.id === c.id && x.location.kind === "slot")).toBe(true);
    }
    const d = await j(`/api/containers/${c.id}`); expect(d.body.container.id).toBe(c.id);
    const h = await j(`/api/containers/${c.id}/history`);
    expect(h.body.events.map((e: any) => e.type)).toEqual(["registered", "gate_in", "assigned", "picked", "placed"]);
    expect((await j("/api/containers/NOPE1234567")).status).toBe(404);
  });
  it("validates pre-advice with the ISO 6346 check digit", async () => {
    expect((await j("/api/containers", { method: "POST", body: JSON.stringify({ id: "CSQU3054384" }) })).status).toBe(400);
    const ok = await j("/api/containers", { method: "POST", body: JSON.stringify({ id: "CSQU3054383", tag: "ABCDEF0123456789ABCDEF01", sizeFt: 40, category: "export" }) });
    expect(ok.status).toBe(200);
    expect((await j("/api/containers", { method: "POST", body: JSON.stringify({ id: "CSQU3054383" }) })).status).toBe(409);
  });
  it("gate scan assigns a slot and queues a crane job", async () => {
    const r = await j("/api/gate/scan", { method: "POST", body: JSON.stringify({ tag: "ABCDEF0123456789ABCDEF01", location: "gate-in" }) });
    expect(r.status).toBe(200);
    expect(r.body.slot).toMatch(/^[C-D]-\d\d-\d\d-\d$/); // export -> blocks C/D
    const again = await j("/api/gate/scan", { method: "POST", body: JSON.stringify({ tag: "ABCDEF0123456789ABCDEF01" }) });
    expect(again.status).toBe(409);
    const unknown = await j("/api/gate/scan", { method: "POST", body: JSON.stringify({ tag: "00000000FFFFFFFF" }) });
    expect(unknown.status).toBe(409);
    expect(rt.engine.alerts.some((a) => a.code === "UNKNOWN_TAG")).toBe(true);
  });
  it("ingest validates and reports per-message errors", async () => {
    const r = await j("/api/ingest", { method: "POST", body: JSON.stringify([
      { type: "heartbeat", dev: "esp32-x", crane: "RTG-A", fw: "1.0" },
      { type: "encoder", dev: "esp32-x", crane: "RTG-A", gantry: "oops", trolley: 1, hoist: 2 },
      { type: "nope", dev: "x" },
    ]) });
    expect(r.body.accepted).toBe(1); expect(r.body.rejected).toBe(2);
    const d = await j("/api/devices");
    expect(d.body.devices.some((x: any) => x.id === "esp32-x" && x.mode === "hardware")).toBe(true);
  });
  it("job API: relocate, retrieve, cancel", async () => {
    const c = [...rt.engine.inv.containers.values()].find((x) => x.location.kind === "slot" && rt.engine.inv.blockersOf(x).length === 0 && x.category === "import")!;
    const r = await j("/api/jobs", { method: "POST", body: JSON.stringify({ type: "relocate", containerId: c.id }) });
    expect(r.status).toBe(200);
    const again = await j("/api/jobs", { method: "POST", body: JSON.stringify({ type: "gate_out", containerId: c.id }) });
    expect(again.status).toBe(409);
    const id = r.body.jobs.at(-1).id;
    expect((await j(`/api/jobs/${id}/cancel`, { method: "POST" })).body.ok).toBe(true);
    expect((await j("/api/jobs?status=cancelled")).body.jobs.length).toBeGreaterThan(0);
  });
});

describe("WebSocket", () => {
  it("UI socket gets a snapshot then poses; device socket ingests sensor frames", async () => {
    const msgs: any[] = [];
    const ui = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ui.on("message", (d) => msgs.push(JSON.parse(d.toString())));
    await new Promise((r) => ui.on("open", r));
    const dev = new WebSocket(`ws://127.0.0.1:${port}/ingest`);
    await new Promise((r) => dev.on("open", r));
    dev.send(JSON.stringify([{ type: "heartbeat", dev: "esp32-ws", crane: "RTG-B" }, { type: "hoist", dev: "esp32-ws", crane: "RTG-B", z: 9.5 }]));
    await new Promise((r) => setTimeout(r, 450));
    expect(msgs[0].t).toBe("snapshot");
    expect(msgs[0].containers.length).toBeGreaterThan(250);
    expect(msgs.some((m) => m.t === "poses" && m.cranes.length === 6)).toBe(true);
    expect(rt.engine.devices.get("esp32-ws")?.mode).toBe("hardware");
    ui.close(); dev.close();
  });
});

describe("CSV export", () => {
  it("exports containers and movement history as CSV with a header and one row per record", async () => {
    const { createRuntime } = await import("../src/runtime");
    const { buildApi } = await import("../src/api/http");
    const rt = createRuntime({ mode: "live", dataFile: null, seedCount: 12 });
    const app = buildApi(rt);
    const server = app.listen(0);
    const port = (server.address() as { port: number }).port;
    try {
      const c = await (await fetch(`http://localhost:${port}/api/export/containers.csv`)).text();
      expect(c.split("\r\n")[0]).toContain("container_id,rfid_tag");
      expect(c.trim().split("\r\n").length).toBe(rt.engine.inv.containers.size + 1);
      const e = await fetch(`http://localhost:${port}/api/export/events.csv`);
      expect(e.headers.get("content-disposition")).toContain("movement-history.csv");
      expect((await e.text()).trim().split("\r\n").length).toBeGreaterThan(12);
    } finally { server.close(); rt.stop(); }
  });
});
