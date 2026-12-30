import { describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import express from "express";
import { PhoneStore } from "../src/phone/store";
import { buildPhoneApp } from "../src/phone/server";
import { phoneApi } from "../src/phone/api";

const fix = (lat: number, accuracy = 8) => ({ lat, lon: 75.8, accuracy, speed: null, ts: 1 });

describe("phone tracking", () => {
  it("adds to the path only on real movement with a usable fix", () => {
    const s = new PhoneStore();
    s.update("a", "p", fix(26.9));
    s.update("a", "p", fix(26.900001)); // ~0.1 m of GPS wobble
    s.update("a", "p", fix(26.901, 500)); // too vague
    s.update("a", "p", fix(26.9005)); // ~55 m
    expect(s.list()[0].trail).toHaveLength(2);
  });

  it("needs the pairing key, and shows positions only to this computer", async () => {
    const store = new PhoneStore();
    const app = express();
    app.use("/api/phones", phoneApi(store, "secret", 8443));
    app.use(buildPhoneApp(store, "secret"));
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const send = (key: string) => fetch(`${base}/location`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, id: "a", name: "p", fix: fix(26.9) }) });
    expect((await send("wrong")).status).toBe(403);
    expect((await send("secret")).status).toBe(200);
    expect(((await (await fetch(`${base}/api/phones`)).json()) as { phones: unknown[] }).phones).toHaveLength(1);
    expect((await fetch(`${base}/api/phones`, { headers: { "x-forwarded-for": "192.168.1.9" } })).status).toBe(403);
    expect((await fetch(`${base}/api/phones`, { method: "DELETE" })).status).toBe(403);
    server.close();
  });
});
