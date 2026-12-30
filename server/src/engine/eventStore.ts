import fs from "node:fs";
import path from "node:path";
import type { ContainerEvent } from "@shared";

/** Append-only JSON-lines log. Everything the yard knows can be rebuilt by replaying this file. */
export class EventStore {
  private fd: number | null = null;
  constructor(public readonly file: string | null) {
    if (file) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      this.fd = fs.openSync(file, "a");
    }
  }
  static load(file: string): ContainerEvent[] {
    if (!fs.existsSync(file)) return [];
    const out: ContainerEvent[] = [];
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line)); } catch { /* ignore a torn last line after a crash */ }
    }
    return out;
  }
  append(e: ContainerEvent): void { if (this.fd !== null) fs.writeSync(this.fd, JSON.stringify(e) + "\n"); }
  /** Finish a log written under a temporary name: close, rename to its final name, keep appending there. */
  moveTo(file: string): void {
    if (this.fd === null || !this.file) return;
    fs.closeSync(this.fd);
    fs.renameSync(this.file, file);
    (this as { file: string | null }).file = file;
    this.fd = fs.openSync(file, "a");
  }
  close(): void { if (this.fd !== null) { fs.closeSync(this.fd); this.fd = null; } }
}
