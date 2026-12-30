import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express } from "express";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../tracker/dist");

/** Serve the built indoor tracker at /tracker/ (built by `npm run build:tracker`). */
export function serveTracker(app: Express): void {
  if (fs.existsSync(dist)) app.use("/tracker", express.static(dist));
  else app.use("/tracker", (_, res) => res.status(503).send("The indoor tracker is not built yet. Run: npm run build:tracker"));
}
