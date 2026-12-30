import { describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { createRelay, type Role } from "../src/imu/relay";

async function listen(relay: ReturnType<typeof createRelay>, roles: Role[]) {
  const server = http.createServer();
  relay.attach(server, () => roles);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/imu-ws` };
}
const open = (url: string) => new Promise<WebSocket>((res, rej) => { const ws = new WebSocket(url); ws.once("open", () => res(ws)); ws.once("error", rej); });
const next = (ws: WebSocket, t: string) => new Promise<any>((res) => ws.on("message", (d) => { const m = JSON.parse(d.toString()); if (m.t === t) res(m); }));

describe("indoor tracker relay", () => {
  it("carries a phone's state from the phone port to the dashboard port", async () => {
    const relay = createRelay();
    const phonePort = await listen(relay, ["phone"]), yardPort = await listen(relay, ["dash"]);
    const phone = await open(phonePort.url), dash = await open(yardPort.url);
    phone.send(JSON.stringify({ t: "hello", role: "phone", sid: "abc", info: {} }));
    const list = next(dash, "phones");
    await new Promise((r) => setTimeout(r, 100));
    dash.send(JSON.stringify({ t: "hello", role: "dash" }));
    expect((await list).list[0].sid).toBe("abc");
    const state = next(dash, "state");
    dash.send(JSON.stringify({ t: "select", sid: "abc" }));
    await new Promise((r) => setTimeout(r, 100));
    phone.send(JSON.stringify({ t: "state", x: 7 }));
    expect(await state).toMatchObject({ x: 7, sid: "abc" });
    for (const ws of [phone, dash]) ws.close();
    for (const s of [phonePort, yardPort]) s.server.close();
  });

  it("does not let a phone-port connection watch as a dashboard", async () => {
    const { server, url } = await listen(createRelay(), ["phone"]);
    const ws = await open(url);
    const closed = new Promise<number>((r) => ws.once("close", r));
    ws.send(JSON.stringify({ t: "hello", role: "dash" }));
    expect(await closed).toBe(1008);
    server.close();
  });
});
